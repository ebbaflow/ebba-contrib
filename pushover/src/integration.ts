import type {
  Attempt,
  Integration,
  IntegrationContext,
  IntegrationHookContext,
  IntegrationWebhookContext,
  WebhookRequest,
  WebhookResponse,
} from "../types/integration-env";

const MESSAGES_URL = "https://api.pushover.net/1/messages.json";

/** Cancels an emergency notification's retries. */
const cancelUrl = (receipt: string) =>
  `https://api.pushover.net/1/receipts/${encodeURIComponent(receipt)}/cancel.json`;

/** Seconds between an emergency push's resends until it is acknowledged. Pushover's minimum is 30. */
const EMERGENCY_RETRY_SECONDS = 60;

/** Pushover retries an emergency push for at most three hours. */
const EMERGENCY_MAX_EXPIRE_SECONDS = 10800;

/** The base context every surface carries, which is all the shared helpers need. */
type BaseContext = Pick<
  IntegrationContext,
  "channels" | "credentials" | "findings" | "log" | "signal" | "store" | "webhooks"
>;

/** Pushover's reply envelope. `status` is 1 on success and 0 on failure. */
type PushoverReply = {
  status?: number;
  errors?: string[];
  request?: string;
  receipt?: string;
  /** Set to "invalid" alongside the errors array when that key is rejected. */
  token?: string;
  user?: string;
};

/** The fields both actions accept, named as the manifest names them. */
type MessageParams = {
  message: string;
  device?: string;
  html?: boolean;
  monospace?: boolean;
  sound?: string;
  title?: string;
  url?: string;
  urlTitle?: string;
};

/** Pushover takes flags as 1/0, never as JSON booleans. */
type Payload = Record<string, string | number>;

/**
 * Returns true when the reply says the token or user key is invalid, which
 * stays true until the operator updates the install.
 *
 * Pushover marks the offending key explicitly (`"user":"invalid"`); the message
 * scan is the fallback for a rejection phrased only in the errors array.
 */
function isAuthFailure(reply: PushoverReply): boolean {
  if (reply.token === "invalid" || reply.user === "invalid") return true;
  return (reply.errors ?? []).some((e) =>
    /\b(token|user|identifier|application)\b/i.test(e),
  );
}

/**
 * The same verdict about the application token alone. A channel delivery
 * sends to the contact's own user key, so a rejected user there is a wrong
 * contact: the attempt fails, and the install's credentials are fine.
 */
function isTokenFailure(reply: PushoverReply): boolean {
  if (reply.token === "invalid") return true;
  return (reply.errors ?? []).some((e) => /\b(token|application)\b/i.test(e));
}

/** Turns the shared params into the wire payload, rejecting the one pairing
 * Pushover forbids. */
function messagePayload(params: MessageParams): Payload {
  if (params.html && params.monospace) {
    throw new Error("pushover: html and monospace cannot both be set");
  }

  const payload: Payload = { message: params.message };

  if (params.title !== undefined) payload.title = params.title;
  if (params.url !== undefined) payload.url = params.url;
  if (params.urlTitle !== undefined) payload.url_title = params.urlTitle;
  if (params.sound !== undefined) payload.sound = params.sound;
  if (params.device !== undefined) payload.device = params.device;
  if (params.html) payload.html = 1;
  if (params.monospace) payload.monospace = 1;

  return payload;
}

/**
 * Posts one message. `user` is the install's own key for an action and the
 * contact's key for a channel delivery; only the former makes a rejected user
 * key a fact about this install's credentials.
 */
async function sendPushoverRequest(
  ctx: BaseContext,
  payload: Payload,
  user: { key: string; install: boolean } = {
    key: ctx.credentials.userKey,
    install: true,
  },
): Promise<{ request: string; receipt?: string }> {
  const res = await fetch(MESSAGES_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      token: ctx.credentials.appKey,
      user: user.key,
      ...payload,
    }),
    signal: ctx.signal,
  });

  // A 5xx is a transient upstream failure. It says nothing about the
  // credentials, so it must neither raise nor clear the finding.
  if (res.status >= 500) {
    throw new Error(`pushover: upstream error (HTTP ${res.status})`);
  }

  let reply: PushoverReply;
  try {
    reply = (await res.json()) as PushoverReply;
  } catch {
    throw new Error(
      `pushover: unexpected non-JSON response (HTTP ${res.status})`,
    );
  }

  const detail = reply.errors?.length
    ? reply.errors.join("; ")
    : `HTTP ${res.status}`;

  // Only a JSON reply Pushover wrote settles the credentials; transient
  // failures have already thrown above. A channel delivery sends to a
  // contact's key, so it can raise the finding for a bad token but never
  // clear it, since the finding may be about the install's user key.
  const text = `Pushover rejected the credentials: ${detail}. Check the Application API Token and User Key on this integration's install page.`;
  if (user.install) {
    await ctx.findings.set("badCredentials", isAuthFailure(reply), { text });
  } else if (isTokenFailure(reply)) {
    await ctx.findings.set("badCredentials", true, { text });
  }

  if (!res.ok || reply.status !== 1) {
    throw new Error(`pushover: ${detail}`);
  }
  if (typeof reply.request !== "string") {
    throw new Error(
      "pushover: accepted the message but returned no request id",
    );
  }

  return { request: reply.request, receipt: reply.receipt };
}

/** What a receipt stands for: the attempt it carries and the answer an acknowledgement gives. */
type ReceiptEntry = { attemptId: string; option: string };

const receiptKey = (receipt: string) => `receipt:${receipt}`;
const attemptKey = (attemptId: string) => `attempt:${attemptId}`;

/** The title of a link-mode push's link, by the install's `language`. */
const LINK_TITLES: Record<string, string> = { en: "Answer", sv: "Svara" };

/** Seconds from now until the attempt's deadline, within what Pushover accepts. */
function expireSeconds(deadline: string | null): number {
  const until = deadline === null ? NaN : (Date.parse(deadline) - Date.now()) / 1000;
  if (!Number.isFinite(until)) return EMERGENCY_MAX_EXPIRE_SECONDS;
  return Math.min(EMERGENCY_MAX_EXPIRE_SECONDS, Math.max(30, Math.ceil(until)));
}

/**
 * Sends one attempt to the contact's own user key. A one-option question is
 * an acknowledgement: an emergency-priority push that Pushover resends every
 * minute until the person acknowledges it or the attempt's deadline passes,
 * with receiptCallback as the callback that reports the acknowledgement. A
 * question with several options arrives in link mode: an ordinary push whose
 * link is the question's answer page, where the person picks one. The answer
 * reaches Ebba from the page, never through this install. A notification is
 * an ordinary push, high priority when it is urgent.
 *
 * Reports `reached` once Pushover accepted the message: that is as far as a
 * push can be followed. Errors name no user key, because their text is the
 * attempt's reason on the run page.
 */
async function deliverPush(attempt: Attempt, ctx: IntegrationHookContext): Promise<void> {
  const key = attempt.address.trim();
  if (!key) throw new Error("pushover: the contact has no user key");
  const payload: Payload = { message: attempt.render.text };

  if (attempt.mode === "notify") {
    payload.priority = attempt.urgency === "urgent" ? 1 : 0;
    if (attempt.link !== null) payload.url = attempt.link;
    await sendPushoverRequest(ctx, payload, { key, install: false });
    await ctx.channels.report(attempt.id, { status: "reached" });
    return;
  }

  if (attempt.mode === "link") {
    if (attempt.link === null) {
      throw new Error("pushover: a link-mode question arrived without its page's link");
    }
    payload.priority = 0;
    payload.url = attempt.link;
    payload.url_title = LINK_TITLES[ctx.config.language] ?? LINK_TITLES.en;
    await sendPushoverRequest(ctx, payload, { key, install: false });
    await ctx.channels.report(attempt.id, { status: "reached" });
    return;
  }

  if (attempt.mode !== "acknowledge") {
    throw new Error(
      `pushover: a push can only be acknowledged or answered on its page, not by ${attempt.mode}`,
    );
  }
  const option = attempt.options[0];
  if (attempt.options.length !== 1 || option === undefined) {
    throw new Error(
      `pushover: an acknowledgement carries exactly one answer, and this question has ${attempt.options.length}`,
    );
  }
  const callback = ctx.webhooks.receiptCallback.url;
  if (callback === null) {
    throw new Error(
      "pushover: the receiptCallback webhook has no URL, so Ebba would never hear the acknowledgement — set Ebba's public URL",
    );
  }

  payload.priority = 2;
  payload.retry = EMERGENCY_RETRY_SECONDS;
  payload.expire = expireSeconds(attempt.deadline);
  payload.callback = callback;

  const { receipt } = await sendPushoverRequest(ctx, payload, { key, install: false });
  if (typeof receipt !== "string" || !receipt) {
    throw new Error("pushover: accepted the emergency message but returned no receipt");
  }
  const entry: ReceiptEntry = { attemptId: attempt.id, option: option.key };
  await ctx.store.set(receiptKey(receipt), entry);
  await ctx.store.set(attemptKey(attempt.id), receipt);
  await ctx.channels.report(attempt.id, { status: "reached" });
}

/**
 * Stops an emergency push's retries once its question closed elsewhere. An
 * ordinary push cannot be taken back, and a receipt Pushover no longer knows
 * (expired, or already acknowledged) is nothing to do.
 */
async function withdrawPush(attempt: Attempt, ctx: IntegrationHookContext): Promise<void> {
  const receipt = await ctx.store.get<string>(attemptKey(attempt.id));
  if (!receipt) return;

  const res = await fetch(cancelUrl(receipt), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: ctx.credentials.appKey }),
    signal: ctx.signal,
  });
  if (res.status >= 500) {
    throw new Error(`pushover: could not cancel the emergency retries — upstream error (HTTP ${res.status})`);
  }
  if (!res.ok) {
    ctx.log("pushover: the emergency push had nothing left to cancel", { status: res.status });
  }
  await ctx.store.delete(attemptKey(attempt.id));
  await ctx.store.delete(receiptKey(receipt));
}

/**
 * Pushover's callback for an acknowledged emergency push: a form POST with
 * `receipt` and `acknowledged=1`. Pushover does not sign it. The receipt, 30
 * random characters only this install was given, is what makes it genuine,
 * so one this install never stored is answered and ignored.
 */
async function receiptCallback(
  req: WebhookRequest,
  ctx: IntegrationWebhookContext,
): Promise<WebhookResponse> {
  if (req.method !== "POST") return { status: 405 };
  const params = req.form ?? Object.fromEntries(new URLSearchParams(req.body ?? ""));
  const receipt = params["receipt"] ?? "";
  if (!receipt) return { status: 400 };

  const entry = await ctx.store.get<ReceiptEntry>(receiptKey(receipt));
  if (!entry) {
    ctx.log("receiptCallback: no attempt for this receipt — ignored");
    return { status: 200 };
  }
  if (params["acknowledged"] !== "1") return { status: 200 };

  await ctx.channels.report(entry.attemptId, { status: "answered", option: entry.option });
  await ctx.store.delete(receiptKey(receipt));
  await ctx.store.delete(attemptKey(entry.attemptId));
  return { status: 200 };
}

export default {
  actions: {
    sendNotification: async (params, ctx) => {
      const payload = messagePayload(params);
      if (params.priority !== undefined) payload.priority = params.priority;

      const { request } = await sendPushoverRequest(ctx, payload);
      return { request };
    },

    sendEmergencyNotification: async (params, ctx) => {
      // The manifest bounds these too. Checking here as well means a host
      // that skips params validation still fails before calling Pushover.
      if (params.retry < 30) {
        throw new Error("pushover: retry must be at least 30 seconds");
      }
      if (params.expire > 10800) {
        throw new Error("pushover: expire must be at most 10800 seconds");
      }
      if (params.expire < params.retry) {
        throw new Error(
          "pushover: expire must be at least as long as retry, or the notification is never resent",
        );
      }

      const payload = messagePayload(params);
      payload.priority = 2;
      payload.retry = params.retry;
      payload.expire = params.expire;

      const { request, receipt } = await sendPushoverRequest(ctx, payload);
      return { request, receipt };
    },
  },
  webhooks: {
    receiptCallback,
  },
  channels: {
    push: {
      deliver: deliverPush,
      withdraw: withdrawPush,
    },
  },
} satisfies Integration;
