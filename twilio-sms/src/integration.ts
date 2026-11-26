import type {
  Attempt,
  Integration,
  IntegrationContext,
  IntegrationHookContext,
  IntegrationWebhookContext,
  WebhookRequest,
  WebhookResponse,
} from '../types/integration-env';
import { validateRequest } from 'twilio';

const MESSAGES_URL = (accountSid: string) =>
  `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;

/** E.164: a leading +, a non-zero country digit, at most 15 digits in all. */
const E164 = /^\+[1-9]\d{6,14}$/;

/** The base context every surface carries, which is all the shared helpers need. */
type BaseContext = Pick<IntegrationContext, 'credentials' | 'findings' | 'signal'>;

/** Twilio's error envelope on a non-2xx reply from the REST API. */
type TwilioErrorReply = {
  code?: number;
  message?: string;
};

/**
 * True when Twilio's HTTP status or error code says the credentials are at
 * fault: a wrong Account SID or Auth Token, or a suspended account.
 */
function isAuthFailure(status: number, code?: number): boolean {
  if (status === 401 || status === 403) return true;
  // Twilio error 20003 = Authentication failed, 20005 = Account suspended
  if (code === 20003 || code === 20005) return true;
  return false;
}

/** Twilio parses TwiML as XML, so every value written into it is escaped. */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** The last path segment of a webhook URL is its secret token — never log it. */
const redact = (url: string): string => url.replace(/\/webhooks\/[^/?#]+/, '/webhooks/…');

/**
 * Creates one message through Twilio's Messages resource and returns its sid
 * and first status. `what` prefixes every error, which for a channel delivery
 * becomes the attempt's reason on the run page — so no error names a number.
 */
async function createMessage(
  ctx: BaseContext,
  form: URLSearchParams,
  what: string
): Promise<{ sid: string; status: string }> {
  const { accountSid, authToken } = ctx.credentials;

  const res = await fetch(MESSAGES_URL(accountSid), {
    method: 'POST',
    headers: {
      authorization: `Basic ${btoa(`${accountSid}:${authToken}`)}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: form,
    signal: ctx.signal,
  });

  // A 5xx says nothing about the credentials, so it leaves the finding as it is.
  if (res.status >= 500) {
    throw new Error(`${what}: upstream error (HTTP ${res.status})`);
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new Error(`${what}: unexpected non-JSON response (HTTP ${res.status})`);
  }

  if (!res.ok) {
    const err = json as TwilioErrorReply;
    const authFail = isAuthFailure(res.status, err.code);
    await ctx.findings.set('badCredentials', authFail, {
      text: authFail
        ? `Twilio rejected the credentials (HTTP ${res.status}, code ${err.code ?? 'n/a'}). Re-issue the Auth Token in the Twilio Console and update this install.`
        : `Twilio API error sending SMS: ${err.message ?? `HTTP ${res.status}`}`,
    });
    throw new Error(`${what}: ${err.message ?? `HTTP ${res.status}`}`);
  }

  // Twilio accepted the credentials.
  await ctx.findings.set('badCredentials', false, {
    text: 'Credentials verified.',
  });

  const msg = json as { sid: string; status: string };
  return { sid: msg.sid, status: msg.status };
}

/**
 * Twilio signs the exact URL it was given. That is what Ebba reconstructs as
 * `req.url` — unless a proxy rewrites the host or scheme, so the webhook's
 * published URL is tried as well. Either way the HMAC needs the Auth Token, so
 * neither URL lets a stranger in.
 */
function isSignedByTwilio(
  req: WebhookRequest,
  ctx: IntegrationWebhookContext,
  params: Record<string, string>,
  published: string | null
): boolean {
  const signature = req.headers['x-twilio-signature'] ?? '';
  if (!signature) return false;
  const token = ctx.credentials.authToken;
  if (validateRequest(token, signature, req.url, params)) return true;
  if (published === null || published === req.url) return false;
  return validateRequest(token, signature, published, params);
}

async function sendSms(
  params: { to: string; body: string },
  ctx: IntegrationContext
): Promise<{ sid: string; status: string }> {
  const form = new URLSearchParams({
    From: ctx.config.fromNumber,
    To: params.to,
    Body: params.body,
  });
  return createMessage(ctx, form, 'twilio-sms sendSms');
}

/**
 * The store key mapping a channel message's sid to the attempt it carries.
 * Twilio's status callback carries the sid and nothing of ours, so this is
 * how messageStatus finds the attempt.
 */
const messageKey = (sid: string) => `message:${sid}`;

/**
 * Texts one attempt. Ebba's rendered text already says what the person should
 * do — "Reply 1 for Yes or 2 for No." in text mode, "Answer here: <url>" in
 * link mode — so it is sent as it is. Returns once Twilio accepted the
 * message; delivery, or its failure, arrives later through messageStatus, and
 * a reply through inboundSms, which hands it to Ebba.
 *
 * Errors name no phone number: their text is the attempt's reason on the run
 * page.
 */
async function deliverSms(attempt: Attempt, ctx: IntegrationHookContext): Promise<void> {
  if (attempt.mode !== 'text' && attempt.mode !== 'link' && attempt.mode !== 'notify') {
    throw new Error(
      `twilio-sms: a text can be answered by a reply or on the page, not by ${attempt.mode}`
    );
  }
  const to = attempt.address.trim();
  if (!E164.test(to)) {
    throw new Error(
      "twilio-sms: the contact's address is not an E.164 phone number — write it with a leading + and the country code"
    );
  }
  const fromNumber = ctx.config.fromNumber.trim();
  if (!E164.test(fromNumber)) {
    throw new Error(
      `twilio-sms: the install's from number '${fromNumber}' is not in E.164 format — set it to the Twilio number with a leading + and the country code`
    );
  }
  const text = attempt.render.text.trim();
  if (!text) throw new Error('twilio-sms: there is nothing to send');

  const callback = ctx.webhooks.messageStatus.url;
  if (callback === null && attempt.kind === 'ask') {
    // Without a public URL Ebba never hears whether the text arrived, and
    // Twilio has nowhere to post a reply either.
    throw new Error(
      "twilio-sms: the messageStatus webhook has no URL, so Ebba would never hear whether the text arrived — set Ebba's public URL"
    );
  }

  const form = new URLSearchParams({ From: fromNumber, To: to, Body: text });
  if (callback !== null) form.set('StatusCallback', callback);

  const { sid } = await createMessage(ctx, form, 'twilio-sms');
  if (callback === null) {
    // A notification with no callback to follow it: accepted is as far as it
    // can be traced.
    await ctx.channels.report(attempt.id, { status: 'reached' });
    return;
  }
  await ctx.store.set(messageKey(sid), attempt.id);
}

/**
 * Twilio's status callback for a text the sms channel sent: a signed form POST
 * with `MessageSid` and `MessageStatus`. `delivered` reaches the attempt;
 * `undelivered` and `failed` fail it, with the status as the reason. Every
 * other status (queued, sent, …) is a step on the way, and a sid this install
 * does not know — a sendSms message, or one already settled — is ignored.
 */
async function messageStatus(
  req: WebhookRequest,
  ctx: IntegrationWebhookContext
): Promise<WebhookResponse> {
  if (req.method !== 'POST') return { status: 405 };

  const params = Object.fromEntries(new URLSearchParams(req.body ?? ''));
  if (!isSignedByTwilio(req, ctx, params, ctx.webhooks.messageStatus.url)) {
    ctx.log.warn('messageStatus: invalid Twilio signature — request rejected', {
      url: redact(req.url),
    });
    return { status: 403 };
  }

  const sid = params['MessageSid'] ?? '';
  const status = params['MessageStatus'] ?? '';
  if (!sid || !status) return { status: 400 };

  if (status !== 'delivered' && status !== 'undelivered' && status !== 'failed') {
    return { status: 204 };
  }

  const attemptId = await ctx.store.get<string>(messageKey(sid));
  if (!attemptId) return { status: 204 };

  if (status === 'delivered') {
    await ctx.channels.report(attemptId, { status: 'reached' });
  } else {
    await ctx.channels.report(attemptId, { status: 'failed', reason: status });
  }
  await ctx.store.delete(messageKey(sid));
  return { status: 204 };
}

const TWIML_EMPTY = '<?xml version="1.0" encoding="UTF-8"?><Response/>';

const twimlMessage = (text: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(text)}</Message></Response>`;

async function inboundSms(
  req: WebhookRequest,
  ctx: IntegrationWebhookContext
): Promise<WebhookResponse> {
  if (req.method !== 'POST') {
    return { status: 405 };
  }

  // Check the signature before reading any field. Twilio signs the full
  // webhook URL, which req.url carries.
  const twilioSig = req.headers['x-twilio-signature'] ?? '';

  // Twilio signs the form params along with the URL, so validateRequest needs
  // them as a map.
  const params = Object.fromEntries(new URLSearchParams(req.body ?? ''));

  const isValid = validateRequest(
    ctx.credentials.authToken,
    twilioSig,
    req.url,
    params
  );

  if (!isValid) {
    // The last path segment is this install's webhook token — never log it.
    ctx.log.warn('inboundSms: invalid Twilio signature — request rejected', {
      url: req.url.replace(/\/[^/]+$/, '/…'),
      sig: twilioSig.slice(0, 16) + '…',
    });
    return { status: 403 };
  }

  // Malformed input gets a 400: a webhook handler answers, it does not throw.
  const from = params['From'];
  const to = params['To'];
  const body = params['Body'] ?? '';
  const messageSid = params['MessageSid'];
  const numMediaRaw = params['NumMedia'];

  if (!from || !to || !messageSid) {
    ctx.log.warn('inboundSms: missing required Twilio fields', { params: Object.keys(params) });
    return { status: 400 };
  }

  // Hand the text to Ebba before emitting: it may answer a question on the sms
  // channel. Emitting first would wake every flow listening for texts, which
  // would then act on a reply of "1" as if it were a command.
  const { matched, reply } = await ctx.channels.reply({
    channel: 'sms',
    address: from,
    text: body,
  });

  if (!matched) {
    const numMedia = Number(numMediaRaw ?? '0');
    await ctx.events.smsReceived.emit({
      from,
      to,
      body,
      messageSid,
      numMedia: isNaN(numMedia) ? 0 : numMedia,
    });
  }

  // Answer in-band when Ebba has something to say back to the sender (the
  // options again, after an unclear reply), otherwise with empty TwiML, so
  // Twilio does not retry.
  return {
    status: 200,
    headers: { 'content-type': 'text/xml; charset=utf-8' },
    body: reply === null ? TWIML_EMPTY : twimlMessage(reply),
  };
}

export default {
  actions: {
    sendSms,
  },
  webhooks: {
    inboundSms,
    messageStatus,
  },
  channels: {
    // No withdraw: a text cannot be unsent.
    sms: {
      deliver: deliverSms,
    },
  },
} satisfies Integration;
