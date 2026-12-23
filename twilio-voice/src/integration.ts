import type {
  Attempt,
  Integration,
  IntegrationContext,
  IntegrationHookContext,
  IntegrationWebhookContext,
  WebhookRequest,
  WebhookResponse,
} from "../types/integration-env";
import { validateRequest } from "twilio";

/** Twilio's REST root for the account-scoped resources used here. */
const API_ROOT = "https://api.twilio.com/2010-04-01";

/** Twilio documents its `Twiml` parameter as accepting at most 4000 characters. */
const TWIML_MAX_CHARS = 4000;

/** Pages of the account's numbers read at activation, 100 numbers each, before the scan stops short of the end. */
const MAX_NUMBER_PAGES = 5;

/** E.164: a leading + and a country code. Twilio rejects anything else, so it is refused here first with a clearer message. */
const E164 = /^\+[1-9]\d{6,14}$/;

const CALL_SID = /^CA[0-9a-f]{32}$/i;

/** How often the text is spoken when a call does not say. Once is easy to miss for a person who answers mid-sentence. */
const DEFAULT_REPEAT = 2;

/** Seconds of silence after each repetition in which an acknowledging key press is still taken. */
const ACK_WAIT_SECONDS = 5;

const TWIML_EMPTY = '<?xml version="1.0" encoding="UTF-8"?><Response/>';
const TWIML_HANGUP =
  '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';

/** The parts of Twilio's reply bodies this integration reads. */
type TwilioBody = {
  code?: number;
  message?: string;
  sid?: string;
  status?: string;
  duration?: string | null;
  answered_by?: string | null;
  to?: string;
  from?: string;
  incoming_phone_numbers?: TwilioNumber[];
  next_page_uri?: string | null;
};

type TwilioNumber = {
  phone_number?: string;
  capabilities?: { voice?: boolean };
};

type CallStatus =
  | "queued"
  | "initiated"
  | "ringing"
  | "in-progress"
  | "completed"
  | "busy"
  | "failed"
  | "no-answer"
  | "canceled";

type AnsweredBy = "human" | "machine" | "fax" | "unknown" | "notChecked";

type UnansweredReason = "no-answer" | "busy" | "failed" | "canceled";

const UNANSWERED: readonly string[] = [
  "no-answer",
  "busy",
  "failed",
  "canceled",
];

/** The base context every surface carries, which is all the shared helpers need. */
type BaseContext = Pick<
  IntegrationContext,
  | "channels"
  | "config"
  | "credentials"
  | "findings"
  | "log"
  | "signal"
  | "status"
  | "store"
  | "webhooks"
>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Twilio authenticates every REST call with HTTP Basic: Account SID as user, Auth Token as password. */
function authorization(ctx: BaseContext): string {
  const pair = `${ctx.credentials.accountSid}:${ctx.credentials.authToken}`;
  return `Basic ${Buffer.from(pair, "utf8").toString("base64")}`;
}

const accountUrl = (ctx: BaseContext): string =>
  `${API_ROOT}/Accounts/${encodeURIComponent(ctx.credentials.accountSid)}`;

/** Twilio parses the TwiML as XML, so every caller-supplied value is escaped into it. */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function readBody(res: Response): Promise<TwilioBody> {
  const raw = await res.text();
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as TwilioBody)
      : {};
  } catch {
    return {};
  }
}

/** Twilio's own message for a refusal, with its error code. */
function describeFailure(status: number, body: TwilioBody): string {
  const message =
    typeof body.message === "string" && body.message
      ? body.message
      : `HTTP ${status}`;
  return typeof body.code === "number"
    ? `${message} (Twilio error ${body.code})`
    : message;
}

/** Keeps a status line inside the summary's limit when a vendor message is embedded in it. */
function clamp(value: string, max = 150): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

const digitsOf = (value: string): string => value.replace(/\D/g, "");

/** The last path segment of a webhook URL is its secret token — never log it. */
const redact = (url: string): string =>
  url.replace(/\/webhooks\/[^/?#]+/, "/webhooks/…");

/**
 * Collapses Twilio's AMD verdicts (machine_start, machine_end_beep, …) into
 * what a flow branches on. An empty verdict means detection was not asked for,
 * or has not finished.
 */
function normalizeAnsweredBy(raw: string | null | undefined): AnsweredBy {
  if (!raw) return "notChecked";
  if (raw === "human" || raw === "fax" || raw === "unknown") return raw;
  if (raw.startsWith("machine")) return "machine";
  return "unknown";
}

// ---------------------------------------------------------------------------
// Findings from Twilio's answers
// ---------------------------------------------------------------------------

/** 20003 = authentication failed, 20005 = account suspended: both stop every call until a human acts. */
const AUTH_CODES = [20003, 20005];
/** 21210 = From not verified on the account, 21212 = invalid From number. */
const FROM_CODES = [21210, 21212];
/** 21215 = geo permissions block the destination, 21219 = trial account calling an unverified number. */
const DESTINATION_CODES = [21215, 21219];

/**
 * Reads one Twilio answer for what it proves about the install. 401/403 and an
 * auth error code are Twilio rejecting the credentials; any other Twilio error
 * code means it got past authentication, which proves they work. A 5xx or an
 * unparseable error body proves nothing and must not touch a finding.
 */
async function noteCredentials(
  ctx: BaseContext,
  status: number,
  body: TwilioBody,
): Promise<void> {
  const code = typeof body.code === "number" ? body.code : undefined;
  const rejected =
    status === 401 ||
    status === 403 ||
    (code !== undefined && AUTH_CODES.includes(code));
  if (!rejected && status >= 400 && code === undefined) return;

  if (!rejected) {
    await ctx.findings.set("badCredentials", false);
    return;
  }
  await ctx.findings.set("badCredentials", true, {
    text: `Twilio rejected the Account SID or Auth Token: ${describeFailure(status, body)}. Update the credentials on this install's page.`,
    data: { status, code },
  });
}

// ---------------------------------------------------------------------------
// The call events URL
// ---------------------------------------------------------------------------

/**
 * This install's callEvents URL, as Ebba hands it over, and the finding that
 * says when it cannot: null means Ebba has no public URL or no webhook is
 * bound. The same verdict from the hook and from every call.
 */
async function callEventsUrl(ctx: BaseContext): Promise<URL | null> {
  const raw = ctx.webhooks.callEvents.url;
  await ctx.findings.set("callEventsUnavailable", raw === null, {
    text:
      raw === null
        ? "The callEvents webhook has no URL, so calls go out without call events and acknowledgePrompt is refused. Set Ebba's public URL under Settings → Public URL."
        : undefined,
  });
  return raw === null ? null : new URL(raw);
}

/**
 * The per-call context rides in the callback URL's query: Twilio signs the
 * exact URL it posts to, so it comes back authenticated and no state has to be
 * kept between placing the call and hearing about it.
 *
 * A call placed through the call channel has `options` set: its reference is
 * the Ebba attempt id (`ch=1` says so, which a callAndSay reference cannot
 * fake — the query is signed) and `n` is how many answers its keypad takes.
 */
type CallMeta = {
  reference: string;
  ackRequested: boolean;
  detectVoicemail: boolean;
  options?: number;
};

function eventUrl(
  base: URL,
  kind: "status" | "ack" | "amd",
  meta: CallMeta,
): string {
  const url = new URL(base.href);
  url.searchParams.set("kind", kind);
  if (meta.reference) url.searchParams.set("ref", meta.reference);
  if (meta.ackRequested) url.searchParams.set("ack", "1");
  if (meta.detectVoicemail) url.searchParams.set("amd", "1");
  if (meta.options !== undefined) {
    url.searchParams.set("ch", "1");
    url.searchParams.set("n", String(meta.options));
  }
  return url.href;
}

// ---------------------------------------------------------------------------
// TwiML
// ---------------------------------------------------------------------------

/**
 * What Twilio executes the moment the call is answered: a beat for the phone
 * to reach an ear, then the text `repeat` times. With a gather each repetition
 * is a <Gather> — a key press during it posts to its `url` and that answer
 * replaces the rest of the document; silence falls through to the next one.
 * callAndSay's acknowledgement adds a `prompt` after the text; the call
 * channel has none, because Ebba's rendered speech already says which key is
 * which. Inline, so speaking never depends on Ebba being reachable.
 */
function buildTwiml(opts: {
  text: string;
  voice: string;
  language: string;
  repeat: number;
  gather?: { url: string; prompt?: string };
}): string {
  const say = (value: string) =>
    `<Say voice="${escapeXml(opts.voice)}" language="${escapeXml(opts.language)}">${escapeXml(value)}</Say>`;

  const parts = ['<Pause length="1"/>'];
  for (let i = 0; i < opts.repeat; i++) {
    if (opts.gather) {
      const prompt =
        opts.gather.prompt === undefined
          ? ""
          : `<Pause length="1"/>${say(opts.gather.prompt)}`;
      parts.push(
        `<Gather input="dtmf" numDigits="1" timeout="${ACK_WAIT_SECONDS}" method="POST" action="${escapeXml(opts.gather.url)}">` +
          `${say(opts.text)}${prompt}</Gather>`,
      );
    } else {
      if (i > 0) parts.push('<Pause length="2"/>');
      parts.push(say(opts.text));
    }
  }
  return `<Response>${parts.join("")}</Response>`;
}

// ---------------------------------------------------------------------------
// Activation
// ---------------------------------------------------------------------------

/**
 * The account's numbers, following Twilio's paging. `complete` records whether
 * the end of the list was reached: only then does a number's absence mean
 * anything.
 */
async function scanNumbers(
  ctx: BaseContext,
  headers: Record<string, string>,
): Promise<{
  numbers: TwilioNumber[];
  complete: boolean;
  error: string | null;
}> {
  const numbers: TwilioNumber[] = [];
  let url: string | null =
    `${accountUrl(ctx)}/IncomingPhoneNumbers.json?PageSize=100`;

  for (let page = 0; page < MAX_NUMBER_PAGES && url; page++) {
    const res = await fetch(url, { headers, signal: ctx.signal });
    const body = await readBody(res);
    if (!res.ok) {
      return {
        numbers,
        complete: false,
        error: describeFailure(res.status, body),
      };
    }
    numbers.push(...(body.incoming_phone_numbers ?? []));
    const next = body.next_page_uri;
    url =
      typeof next === "string" && next.length > 0
        ? next.startsWith("http")
          ? next
          : `https://api.twilio.com${next}`
        : null;
  }

  return { numbers, complete: url === null, error: null };
}

/**
 * Runs on every activation and config change, and only reads: the account,
 * then its numbers. It confirms the credentials work and that the from number
 * is a voice-capable number on the account, and checks that call events have a
 * URL, so a misconfiguration shows up on the install's page instead of as a
 * call that never rings or events that never fire.
 */
async function reportVoiceReadiness(ctx: BaseContext): Promise<void> {
  const fromNumber = ctx.config.fromNumber.trim();
  const headers = { authorization: authorization(ctx) };
  const voice = `${ctx.config.voice} (${ctx.config.language})`;

  const callback = await callEventsUrl(ctx);
  const events = callback ? "on" : "off";
  const details = (extra: Record<string, string | boolean> = {}) => ({
    "from number": fromNumber,
    ...extra,
    "call events": events,
    voice,
  });

  const res = await fetch(`${accountUrl(ctx)}.json`, {
    headers,
    signal: ctx.signal,
  });
  const account = await readBody(res);

  if (!res.ok) {
    // A 4xx here is about the credentials: the account resource answers for
    // this install's own account and nothing else. A 5xx is Twilio's own
    // trouble and says nothing about the install, so it only reaches the log.
    if (res.status < 500) {
      const detail = clamp(describeFailure(res.status, account));
      await ctx.findings.set("badCredentials", true, {
        text: `Twilio did not accept the Account SID or Auth Token: ${detail}. Update the credentials on this install's page.`,
        data: { status: res.status },
      });
      await ctx.status.set({
        summary: `Cannot read the Twilio account — ${detail}`,
      });
    } else {
      ctx.log.warn(
        "twilio-voice: the Twilio account could not be read at activation",
        {
          status: res.status,
        },
      );
    }
    return;
  }

  await ctx.findings.set("badCredentials", false);

  const accountStatus =
    typeof account.status === "string" ? account.status : "unknown";
  const scan = await scanNumbers(ctx, headers);

  if (scan.error) {
    ctx.log.warn(
      "twilio-voice: could not list the account's phone numbers at activation",
      {
        error: scan.error,
      },
    );
    await ctx.status.set({
      summary: `Credentials work, but the account's numbers could not be listed — ${clamp(scan.error, 90)}`,
      details: details({ "account status": accountStatus }),
    });
    return;
  }

  const match = scan.numbers.find(
    (number) => digitsOf(number.phone_number ?? "") === digitsOf(fromNumber),
  );
  const voiceCapable = match?.capabilities?.voice === true;

  if (!match && !scan.complete) {
    // The scan stopped before the end of the list, so the number's absence
    // proves nothing: say so and leave the finding as it stands.
    ctx.log.warn(
      "twilio-voice: stopped paging the account's numbers before finding the from number",
      {
        listed: scan.numbers.length,
      },
    );
    await ctx.status.set({
      summary: `Could not confirm that ${fromNumber} is a number on this Twilio account.`,
      details: details({ "account status": accountStatus }),
    });
    return;
  }

  await ctx.findings.set("fromNumberNotVoiceCapable", !match || !voiceCapable, {
    text: match
      ? `${fromNumber} has voice disabled on this Twilio account, so calls placed from it are rejected. Point this install at the account's voice-capable number.`
      : `${fromNumber} is not a phone number on this Twilio account, so calls placed from it are rejected. Point this install at the account's voice-capable number.`,
  });

  if (!match) {
    await ctx.status.set({
      summary: `${fromNumber} is not a number on this Twilio account — no call will go out from it.`,
      details: details({ "account status": accountStatus }),
    });
    return;
  }

  if (!voiceCapable) {
    await ctx.status.set({
      summary: `${fromNumber} cannot place voice calls on this account — calls from it will be rejected.`,
      details: details({
        "voice capable": false,
        "account status": accountStatus,
      }),
    });
    return;
  }

  const summary = callback
    ? `Ready to call from ${fromNumber}, spoken by ${voice}, with call events.`
    : `Ready to call from ${fromNumber}, spoken by ${voice} — no call events: Ebba has no public URL.`;
  await ctx.status.set({
    summary,
    details: details({
      "voice capable": true,
      "account status": accountStatus,
    }),
  });
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * Posts one call to Twilio and reads the answer for what it proves about the
 * install. `what` names the call in an error ("the call to +1500…" for an
 * action, "the call" for the channel, whose errors become an attempt's reason
 * on the run page and must not carry the number).
 */
async function createCall(
  ctx: BaseContext,
  form: URLSearchParams,
  to: string,
  what: string,
): Promise<{ sid: string; status: string }> {
  const fromNumber = ctx.config.fromNumber.trim();
  const res = await fetch(`${accountUrl(ctx)}/Calls.json`, {
    method: "POST",
    headers: {
      authorization: authorization(ctx),
      "content-type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
    signal: ctx.signal,
  });

  // A 5xx is transient trouble on Twilio's side. It says nothing about the
  // install, so it leaves every finding as it is.
  if (res.status >= 500) {
    throw new Error(
      `twilio-voice: could not place ${what} — upstream error (HTTP ${res.status})`,
    );
  }

  const body = await readBody(res);
  await noteCredentials(ctx, res.status, body);

  if (!res.ok) {
    const code = typeof body.code === "number" ? body.code : undefined;
    if (code !== undefined && FROM_CODES.includes(code)) {
      await ctx.findings.set("fromNumberNotVoiceCapable", true, {
        text: `Twilio will not place calls from ${fromNumber}: ${describeFailure(res.status, body)}. Point this install at the account's voice-capable number.`,
      });
    }
    if (code !== undefined && DESTINATION_CODES.includes(code)) {
      await ctx.findings.set("destinationNotPermitted", true, {
        key: to,
        text: `Twilio will not call ${to}: ${describeFailure(res.status, body)}. Enable the destination country under Voice Geographic Permissions, or verify the number on a trial account.`,
      });
    }
    throw new Error(
      `twilio-voice: could not place ${what} — ${describeFailure(res.status, body)}`,
    );
  }

  if (typeof body.sid !== "string" || !CALL_SID.test(body.sid)) {
    throw new Error(
      `twilio-voice: Twilio accepted ${what} but its reply carried no call SID (HTTP ${res.status}).`,
    );
  }

  // The call was accepted: the from number and this destination both work.
  await ctx.findings.set("fromNumberNotVoiceCapable", false);
  await ctx.findings.set("destinationNotPermitted", false, { key: to });

  return { sid: body.sid, status: String(body.status ?? "queued") };
}

async function callAndSay(
  params: {
    to: string;
    text: string;
    repeat?: number;
    acknowledgePrompt?: string;
    detectVoicemail?: boolean;
    ringTimeoutSeconds?: number;
    reference?: string;
    voice?: string;
    language?: string;
  },
  ctx: IntegrationContext,
): Promise<{ sid: string; status: string; eventsEnabled: boolean }> {
  const to = params.to.trim();
  if (!E164.test(to)) {
    throw new Error(
      `twilio-voice: '${to}' is not an E.164 phone number — write it with a leading + and the country code, e.g. +46701234567.`,
    );
  }

  const fromNumber = ctx.config.fromNumber.trim();
  if (!E164.test(fromNumber)) {
    throw new Error(
      `twilio-voice: the install's from number '${fromNumber}' is not in E.164 format — set it to the Twilio number with a leading + and the country code.`,
    );
  }

  const text = params.text.trim();
  if (!text) throw new Error("twilio-voice: there is no text to say.");

  const ackPrompt = params.acknowledgePrompt?.trim() || undefined;
  const callback = await callEventsUrl(ctx);
  if (ackPrompt && !callback) {
    throw new Error(
      "twilio-voice: acknowledgePrompt needs call events, and the callEvents webhook has no URL — set Ebba's public URL, or call without acknowledgePrompt.",
    );
  }
  if (!callback) {
    // Delivering the message matters more than reporting on it: the call goes
    // out, the finding is standing and the flow sees eventsEnabled: false.
    ctx.log.warn(
      "twilio-voice: placing the call without events — the callEvents webhook has no URL",
    );
  }

  const meta: CallMeta = {
    reference: params.reference?.trim() ?? "",
    ackRequested: ackPrompt !== undefined,
    detectVoicemail: params.detectVoicemail === true,
  };
  const repeat = params.repeat ?? DEFAULT_REPEAT;
  const voice = params.voice?.trim() || ctx.config.voice;
  const language = params.language?.trim() || ctx.config.language;
  const twiml = buildTwiml({
    text,
    voice,
    language,
    repeat,
    gather:
      ackPrompt && callback
        ? { prompt: ackPrompt, url: eventUrl(callback, "ack", meta) }
        : undefined,
  });
  if (twiml.length > TWIML_MAX_CHARS) {
    throw new Error(
      `twilio-voice: ${text.length} characters of text spoken ${repeat} time(s) needs ${twiml.length} characters of TwiML and Twilio allows ${TWIML_MAX_CHARS} — shorten the text or lower repeat.`,
    );
  }

  const form = new URLSearchParams({ To: to, From: fromNumber, Twiml: twiml });
  if (callback) {
    form.set("StatusCallback", eventUrl(callback, "status", meta));
    form.set("StatusCallbackMethod", "POST");
    form.append("StatusCallbackEvent", "answered");
    form.append("StatusCallbackEvent", "completed");
  }
  if (meta.detectVoicemail) {
    // Synchronous detection that waits for the greeting's beep, so a voicemail
    // records the whole text instead of talking over the greeting.
    form.set("MachineDetection", "DetectMessageEnd");
  }
  if (params.ringTimeoutSeconds !== undefined) {
    form.set("Timeout", String(params.ringTimeoutSeconds));
  }

  const created = await createCall(ctx, form, to, `the call to ${to}`);

  return {
    sid: created.sid,
    status: created.status,
    eventsEnabled: callback !== null,
  };
}

async function getCallStatus(
  params: { callSid: string },
  ctx: IntegrationContext,
): Promise<{
  sid: string;
  status: CallStatus;
  durationSeconds: number;
  answeredBy: AnsweredBy;
  to: string;
  from: string;
}> {
  const callSid = params.callSid.trim();
  if (!CALL_SID.test(callSid)) {
    throw new Error(
      `twilio-voice: '${params.callSid}' is not a Twilio call SID — it looks like CA followed by 32 hex characters.`,
    );
  }

  const res = await fetch(`${accountUrl(ctx)}/Calls/${callSid}.json`, {
    headers: { authorization: authorization(ctx) },
    signal: ctx.signal,
  });
  if (res.status >= 500) {
    throw new Error(
      `twilio-voice: could not look up call ${callSid} — upstream error (HTTP ${res.status})`,
    );
  }
  const body = await readBody(res);
  await noteCredentials(ctx, res.status, body);

  if (!res.ok) {
    throw new Error(
      `twilio-voice: could not look up call ${callSid} — ${describeFailure(res.status, body)}`,
    );
  }

  const duration = Number(body.duration ?? 0);
  return {
    sid: String(body.sid ?? callSid),
    status: String(body.status ?? "") as CallStatus,
    durationSeconds: Number.isFinite(duration) ? duration : 0,
    answeredBy: normalizeAnsweredBy(body.answered_by),
    to: String(body.to ?? ""),
    from: String(body.from ?? ""),
  };
}

// ---------------------------------------------------------------------------
// The call channel
// ---------------------------------------------------------------------------

/** The store key mapping a channel attempt to the call that carries it, for withdraw. */
const callKey = (attemptId: string) => `call:${attemptId}`;

/** The store key holding a channel call's TwiML, replayed after a key that is not an answer. */
const twimlKey = (attemptId: string) => `twiml:${attemptId}`;

/** Twilio's answering-machine verdicts that mean nobody is listening. */
const isMachine = (answeredBy: string) =>
  answeredBy.startsWith("machine") || answeredBy === "fax";

/**
 * The install's ring timeout and repeat. Config slots are plain numbers, so
 * the ranges the manifest describes are checked here, before anything is dialed.
 */
function channelCallSettings(ctx: BaseContext): {
  ringTimeout: number;
  repeat: number;
} {
  const { ringTimeout, repeat } = ctx.config;
  if (!Number.isInteger(ringTimeout) || ringTimeout < 5 || ringTimeout > 600) {
    throw new Error(
      `twilio-voice: ringTimeout is ${ringTimeout}, and it must be a whole number of seconds from 5 to 600 — fix it on this install's page.`,
    );
  }
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 5) {
    throw new Error(
      `twilio-voice: repeat is ${repeat}, and it must be a whole number from 1 to 5 — fix it on this install's page.`,
    );
  }
  return { ringTimeout, repeat };
}

/**
 * Places the call for one attempt. A question is spoken inside a
 * <Gather numDigits="1">: Ebba's rendered speech already says which key is
 * which ("Press 1 for …"), and the key press posts back to callEvents. A
 * notification, or a Send test, is spoken without one. Asynchronous
 * answering-machine detection runs on a question so a voicemail fails over to
 * the person's next contact instead of holding the attempt to its deadline.
 *
 * Returns once Twilio accepted the call; everything after arrives as
 * ctx.channels.report from callEvents. Errors name no phone number: their
 * text is the attempt's reason on the run page.
 */
async function deliverCall(
  attempt: Attempt,
  ctx: IntegrationHookContext,
): Promise<void> {
  const to = attempt.address.trim();
  if (!E164.test(to)) {
    throw new Error(
      "twilio-voice: the contact's address is not an E.164 phone number — write it with a leading + and the country code.",
    );
  }
  const fromNumber = ctx.config.fromNumber.trim();
  if (!E164.test(fromNumber)) {
    throw new Error(
      `twilio-voice: the install's from number '${fromNumber}' is not in E.164 format — set it to the Twilio number with a leading + and the country code.`,
    );
  }
  const { ringTimeout, repeat } = channelCallSettings(ctx);

  const asking = attempt.mode !== "notify";
  if (asking && attempt.mode !== "keypad") {
    throw new Error(
      `twilio-voice: a call can only be answered on the keypad, not by ${attempt.mode}.`,
    );
  }
  const text = attempt.render.speech.trim();
  if (!text) throw new Error("twilio-voice: there is nothing to say.");

  const callback = await callEventsUrl(ctx);
  if (!callback) {
    // Without call events Ebba never hears that the call was answered,
    // missed or pressed, so the attempt could only sit out its deadline.
    throw new Error(
      "twilio-voice: the callEvents webhook has no URL, so Ebba would never hear how the call went — set Ebba's public URL.",
    );
  }

  const meta: CallMeta = {
    reference: attempt.id,
    ackRequested: asking,
    detectVoicemail: asking,
    options: attempt.options.length,
  };
  const twimlDoc = buildTwiml({
    text,
    voice: ctx.config.voice,
    language: ctx.config.language,
    repeat,
    gather: asking ? { url: eventUrl(callback, "ack", meta) } : undefined,
  });
  if (twimlDoc.length > TWIML_MAX_CHARS) {
    throw new Error(
      `twilio-voice: the message spoken ${repeat} time(s) needs ${twimlDoc.length} characters of TwiML and Twilio allows ${TWIML_MAX_CHARS} — shorten it or lower repeat on this install.`,
    );
  }

  const form = new URLSearchParams({
    To: to,
    From: fromNumber,
    Twiml: twimlDoc,
  });
  form.set("StatusCallback", eventUrl(callback, "status", meta));
  form.set("StatusCallbackMethod", "POST");
  form.append("StatusCallbackEvent", "answered");
  form.append("StatusCallbackEvent", "completed");
  form.set("Timeout", String(ringTimeout));
  if (asking) {
    form.set("MachineDetection", "Enable");
    form.set("AsyncAmd", "true");
    form.set("AsyncAmdStatusCallback", eventUrl(callback, "amd", meta));
    form.set("AsyncAmdStatusCallbackMethod", "POST");
  }

  const { sid } = await createCall(ctx, form, to, "the call");
  await ctx.store.set(callKey(attempt.id), sid);
  if (asking) await ctx.store.set(twimlKey(attempt.id), twimlDoc);
}

/** Changes a live call's status; false when Twilio refused because the call had already moved on. */
async function updateCall(
  ctx: BaseContext,
  callSid: string,
  status: "canceled" | "completed",
): Promise<boolean> {
  const res = await fetch(`${accountUrl(ctx)}/Calls/${callSid}.json`, {
    method: "POST",
    headers: {
      authorization: authorization(ctx),
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ Status: status }).toString(),
    signal: ctx.signal,
  });
  if (res.status >= 500) {
    throw new Error(
      `twilio-voice: could not end the call — upstream error (HTTP ${res.status})`,
    );
  }
  if (res.ok) return true;
  const body = await readBody(res);
  await noteCredentials(ctx, res.status, body);
  return false;
}

/**
 * Hangs up the call for an attempt whose question closed: a queued or ringing
 * call is canceled, one in progress is completed. A call that is already over
 * — or one this install never placed — is nothing to do, not an error.
 */
async function withdrawCall(
  attempt: Attempt,
  ctx: IntegrationHookContext,
): Promise<void> {
  const callSid = await ctx.store.get<string>(callKey(attempt.id));
  if (!callSid) return;

  const res = await fetch(`${accountUrl(ctx)}/Calls/${callSid}.json`, {
    headers: { authorization: authorization(ctx) },
    signal: ctx.signal,
  });
  if (res.status >= 500) {
    throw new Error(
      `twilio-voice: could not look up the call to withdraw — upstream error (HTTP ${res.status})`,
    );
  }
  const body = await readBody(res);
  if (!res.ok) {
    await noteCredentials(ctx, res.status, body);
    if (res.status === 404) return;
    throw new Error(
      `twilio-voice: could not look up the call to withdraw — ${describeFailure(res.status, body)}`,
    );
  }

  const status = String(body.status ?? "");
  if (status === "queued" || status === "initiated" || status === "ringing") {
    // Answered between the lookup and the cancel: hang up instead.
    if (!(await updateCall(ctx, callSid, "canceled")))
      await updateCall(ctx, callSid, "completed");
  } else if (status === "in-progress") {
    await updateCall(ctx, callSid, "completed");
  }
}

// ---------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------

/** The store key remembering an acknowledgement until the call's completed callback reads it. */
const ackKey = (callSid: string) => `ack:${callSid}`;

/**
 * Twilio signs the exact URL it was given. That is the callEvents URL plus our
 * query, which is also what Ebba reconstructs as `req.url` — unless a proxy
 * rewrites the host or scheme, so the webhook's public URL is tried as well.
 * Either way the HMAC needs the Auth Token, so neither URL lets a stranger in.
 */
function isSignedByTwilio(
  req: WebhookRequest,
  ctx: IntegrationWebhookContext,
  params: Record<string, string>,
): boolean {
  const signature = req.headers["x-twilio-signature"] ?? "";
  if (!signature) return false;
  const token = ctx.credentials.authToken;
  if (validateRequest(token, signature, req.url, params)) return true;

  const base = ctx.webhooks.callEvents.url;
  if (base === null) return false;
  let published: string;
  try {
    const url = new URL(base);
    published = `${url.origin}${url.pathname}${new URL(req.url).search}`;
  } catch {
    return false;
  }
  return (
    published !== req.url &&
    validateRequest(token, signature, published, params)
  );
}

/** The call's answering-machine verdict, which Twilio keeps on the call resource rather than in the status callback. */
async function fetchAnsweredBy(
  ctx: IntegrationWebhookContext,
  callSid: string,
): Promise<AnsweredBy> {
  try {
    const res = await fetch(`${accountUrl(ctx)}/Calls/${callSid}.json`, {
      headers: { authorization: authorization(ctx) },
      signal: ctx.signal,
    });
    const body = await readBody(res);
    if (!res.ok) {
      ctx.log.warn("callEvents: could not read who answered the call", {
        callSid,
        error: describeFailure(res.status, body),
      });
      return "unknown";
    }
    // Asked for and still empty means detection reached no verdict.
    const answeredBy = normalizeAnsweredBy(body.answered_by);
    return answeredBy === "notChecked" ? "unknown" : answeredBy;
  } catch (err) {
    ctx.log.warn("callEvents: could not read who answered the call", {
      callSid,
      error: String(err),
    });
    return "unknown";
  }
}

const twiml = (body: string): WebhookResponse => ({
  status: 200,
  headers: { "content-type": "text/xml; charset=utf-8" },
  body,
});

/** Drops what deliver kept about an attempt's call, once the call is over. */
async function forgetCall(
  ctx: IntegrationWebhookContext,
  attemptId: string,
): Promise<void> {
  await ctx.store.delete(callKey(attemptId));
  await ctx.store.delete(twimlKey(attemptId));
}

/**
 * A key pressed on a channel call. A digit that is one of the answers is the
 * answer: it is reported, acknowledged as callAndSay's would be, and the call
 * hangs up. Any other key (0, *, #, or 3 when there are two answers) starts the
 * message again, so a mistyped key does not end the call.
 */
async function answerOnKeypad(
  ctx: IntegrationWebhookContext,
  call: { callSid: string; to: string; from: string; reference: string },
  attemptId: string,
  digit: string,
  options: number,
): Promise<WebhookResponse> {
  const pressed = /^[1-9]$/.test(digit) ? Number(digit) : 0;
  if (pressed >= 1 && pressed <= options) {
    await ctx.channels.report(attemptId, {
      status: "answered",
      digit: pressed,
    });
    await ctx.store.set(ackKey(call.callSid), true);
    await ctx.events.callAcknowledged.emit({ ...call, digit });
    return twiml(TWIML_HANGUP);
  }
  const again = await ctx.store.get<string>(twimlKey(attemptId));
  return twiml(again ?? TWIML_HANGUP);
}

async function callEvents(
  req: WebhookRequest,
  ctx: IntegrationWebhookContext,
): Promise<WebhookResponse> {
  if (req.method !== "POST") {
    return { status: 405 };
  }

  const params =
    req.form ?? Object.fromEntries(new URLSearchParams(req.body ?? ""));

  // Check Twilio's signature before trusting anything in the request, the
  // query included: that is where the call's reference travels.
  if (!isSignedByTwilio(req, ctx, params)) {
    // A stranger can produce this too, so it is a log line, not a finding.
    ctx.log.warn("callEvents: invalid Twilio signature — request rejected", {
      url: redact(req.url),
    });
    return { status: 403 };
  }

  const callSid = params["CallSid"];
  if (!callSid) {
    ctx.log.warn("callEvents: missing required Twilio fields", {
      params: Object.keys(params),
    });
    return { status: 400 };
  }
  // A call placed through the call channel: its reference is the attempt id.
  const attemptId = req.query["ch"] === "1" ? (req.query["ref"] ?? "") : "";

  // Asynchronous answering-machine detection, asked for on channel questions
  // only: a voicemail cannot press a key, so the person's next contact is
  // tried rather than leaving the attempt to run out its deadline. Twilio's
  // AMD callback carries only AccountSid, CallSid, AnsweredBy and
  // MachineDetectionDuration — no To or From — so it is handled before those
  // are required.
  if (req.query["kind"] === "amd") {
    if (!attemptId) return { status: 400 };
    const answeredBy = params["AnsweredBy"] ?? "";
    if (isMachine(answeredBy)) {
      await ctx.channels.report(attemptId, {
        status: "failed",
        reason: "voicemail",
      });
      if (!(await updateCall(ctx, callSid, "completed"))) {
        ctx.log("callEvents: the voicemail call had already ended", {
          callSid,
        });
      }
    }
    return twiml(TWIML_EMPTY);
  }

  const to = params["To"];
  const from = params["From"];
  if (!to || !from) {
    ctx.log.warn("callEvents: missing required Twilio fields", {
      params: Object.keys(params),
    });
    return { status: 400 };
  }

  const call = {
    callSid,
    to,
    from,
    reference: req.query["ref"] ?? "",
  };
  const ackRequested = req.query["ack"] === "1";

  // The key press, posted by the <Gather>. The answer replaces the rest of the
  // call's TwiML, so hanging up ends the repetitions.
  if (req.query["kind"] === "ack") {
    const digit = (params["Digits"] ?? "").slice(0, 1);
    if (attemptId)
      return answerOnKeypad(
        ctx,
        call,
        attemptId,
        digit,
        Number(req.query["n"] ?? 0),
      );
    if (digit) {
      await ctx.store.set(ackKey(callSid), true);
      await ctx.events.callAcknowledged.emit({ ...call, digit });
    }
    return twiml(TWIML_HANGUP);
  }

  if (req.query["kind"] !== "status") {
    ctx.log.warn("callEvents: unknown callback kind", {
      kind: req.query["kind"] ?? "",
    });
    return { status: 400 };
  }

  // Call progress. Only answered and completed were asked for, and completed
  // arrives with the terminal status, whichever it was.
  const status = params["CallStatus"] ?? "";

  if (status === "in-progress") {
    await ctx.events.callAnswered.emit(call);
    if (attemptId) await ctx.channels.report(attemptId, { status: "reached" });
  } else if (status === "completed") {
    const acknowledged =
      (await ctx.store.get<boolean>(ackKey(callSid))) === true;
    // Answered, then over without a key press: the person was reached, so
    // Ebba moves on without trying their other contacts.
    if (attemptId && !acknowledged)
      await ctx.channels.report(attemptId, { status: "ended" });
    const answeredBy =
      req.query["amd"] === "1"
        ? await fetchAnsweredBy(ctx, callSid)
        : "notChecked";
    const duration = Number(params["CallDuration"] ?? 0);
    await ctx.events.callCompleted.emit({
      ...call,
      durationSeconds: Number.isFinite(duration) ? duration : 0,
      answeredBy,
      acknowledgementRequested: ackRequested,
      acknowledged,
    });
    await ctx.store.delete(ackKey(callSid));
    if (attemptId) await forgetCall(ctx, attemptId);
  } else if (UNANSWERED.includes(status)) {
    if (attemptId) {
      await ctx.channels.report(attemptId, {
        status: "failed",
        reason: status,
      });
      await forgetCall(ctx, attemptId);
    }
    await ctx.events.callUnanswered.emit({
      ...call,
      reason: status as UnansweredReason,
    });
  } else {
    ctx.log("callEvents: ignoring call status", { callSid, status });
  }

  return twiml(TWIML_EMPTY);
}

// ---------------------------------------------------------------------------
// Integration export
// ---------------------------------------------------------------------------

export default {
  actions: {
    callAndSay,
    getCallStatus,
  },
  webhooks: {
    callEvents,
  },
  hooks: {
    activated: reportVoiceReadiness,
  },
  channels: {
    call: {
      deliver: deliverCall,
      withdraw: withdrawCall,
    },
  },
} satisfies Integration;
