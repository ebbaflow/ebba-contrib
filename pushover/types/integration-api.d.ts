// integration-api.d.ts
// DO NOT EDIT — provided by the Ebba integration SDK.
// Ebba wrote this file; you may use, copy, modify and distribute it without restriction.

export interface Log {
  (message: string, data?: unknown): void;
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, data?: unknown): void;
}

export type FindingSeverity = 'info' | 'warn' | 'error';

/**
 * Standing facts this integration asserts about itself — bad credentials, a
 * revoked token, a provider that stopped answering.
 *
 * The name must be one the manifest's `findings` declares.
 *
 * ```json
 * // manifest.json
 * ...
 *   "findings": {
 *     "badCredentials": {
 *       "title": "API credentials rejected",
 *       "description": "The service rejected the API Token. Re-issue them at example.com and update this install; notifications are not being delivered until then.",
 *       "keywords": ["auth", "token", "credentials", "rejected"],
 *       "severity": "error"
 *     }
 *   }
 * ```
 */
export interface IntegrationFindingsAPI<Findings> {
  /**
   * Open or refresh an instance. Re-opening an open finding refreshes it
   * instead of duplicating it. `severity` defaults to the declared default.
   *
   * `opened` is true only when this call was the closed→open transition — gate
   * any one-per-episode side effect on it.
   */
  open(
    slug: keyof Findings,
    opts?: {
      /** One instance per account/device/slot. Omit for a singleton finding. */
      key?: string;
      severity?: FindingSeverity;
      /** Human message for the board: what is wrong and where. */
      text?: string;
      /** Structured context. Put values here, never stringified into text. */
      data?: unknown;
    }
  ): Promise<{ opened: boolean; cleared: boolean }>;

  /** Clear a finding. No-op if nothing is open; reports whether an instance was cleared. */
  clear(
    slug: keyof Findings,
    opts?: { key?: string }
  ): Promise<{ opened: boolean; cleared: boolean }>;

  /**
   * Assert or retract a finding depending on `standing`.
   *
   * ```ts
   * await ctx.findings.set('badCredentials', res.status === 401, {
   *   text: 'The API rejected the token. Re-issue it and update this install.',
   * });
   * ```
   */
  set(
    slug: keyof Findings,
    standing: boolean,
    opts?: {
      key?: string;
      severity?: FindingSeverity;
      text?: string;
      data?: unknown;
    }
  ): Promise<{ opened: boolean; cleared: boolean }>;
}

/**
 * Publishes this integration's declared states.
 *
 * Names are local — the host scopes them to `<install>:<name>`. A batch
 * commits together and recomputes once, so a layer stack binding two of them
 * never observes the intermediate combination. Publishing a value that has
 * not changed is a no-op and emits no `state.changed` event.
 *
 * ```ts
 * await ctx.states.publish({ workday: today.workday, 'day-kind': today.kind });
 * ```
 */
export interface IntegrationStatesAPI<States> {
  publish(values: Partial<States>): Promise<void>;
}

/** An instant on the wire: a `Date`, or an RFC 3339 string passed through. */
export type SeriesTime = string | Date;

/** One half-open interval `[from, to)` of a series, holding `value`. */
export interface SeriesInterval<V> {
  from: SeriesTime;
  to: SeriesTime;
  value: V;
}

/** The half-open range `[from, to)` a publish replaces. */
export interface SeriesSpan {
  from: SeriesTime;
  to: SeriesTime;
}

/**
 * One series' part of a publish: its intervals, in order and non-overlapping,
 * and optionally the span they replace.
 */
export interface SeriesData<V> {
  intervals: Array<SeriesInterval<V>>;
  /**
   * What this publish replaces. Everything inside it is replaced, everything
   * outside kept, and an interval straddling an edge is cut there. Omitted, it
   * is `intervals[0].from` → the last interval's `to` — or `intervals[0].from`
   * onward for a forecast series, so a shorter model run removes the old
   * tail. An empty `intervals` with a span clears the span.
   */
  span?: SeriesSpan;
}

export interface SeriesPublishOptions {
  /**
   * When the source produced the data — a forecast's model run, a price
   * list's publication. Required when the publish carries any forecast
   * series; otherwise it defaults to when Ebba received it.
   */
  issuedAt?: SeriesTime;
}

/**
 * Publishes this integration's declared series — values over time, each a
 * step function of non-overlapping intervals.
 *
 * Names are local — the host scopes them to `<install>:<name>`. A batch is
 * validated whole and written together. An integration whose fetch failed
 * should publish nothing rather than republish a cached copy: the series then
 * honestly stops covering the time ahead.
 *
 * ```ts
 * await ctx.series.publish(
 *   { price: { intervals: hours.map((h) => ({ from: h.start, to: h.end, value: h.price })) } },
 *   { issuedAt: list.publishedAt }
 * );
 * ```
 */
export interface IntegrationSeriesAPI<Series> {
  publish(
    values: { [K in keyof Series]?: SeriesData<Series[K]> },
    options?: SeriesPublishOptions
  ): Promise<void>;
}

/**
 * This install's own report of what it is doing, shown to an operator on the
 * integration's page. Replace-on-write: one report per install, the last call
 * wins, and activating a new version clears it.
 *
 * ```ts
 * await ctx.status.set({
 *   summary: '2.4 °C, cloudy — 96 intervals to 2026-09-27',
 *   details: { 'grid point': '59.33, 18.07', intervals: 96 },
 * });
 * ```
 *
 * Not declared in the manifest — nothing reads it but a human. Four ways to
 * say something, and one question picks between them: **would a flow ever act
 * on it?**
 *
 * - Yes → a state (`ctx.states.publish`): a fact about the world, bindable.
 * - No, and something is wrong that needs fixing → a finding
 *   (`ctx.findings.set`): opened, refreshed, cleared.
 * - No, and nothing is wrong → status: what this integration is doing,
 *   replaced on every write, no history.
 *
 * Health is none of these: it is derived from findings and failures, never
 * written. A summary may restate a published state in prose; telemetry must
 * not become a state nothing binds.
 */
export interface IntegrationStatusAPI {
  set(report: {
    /** One line, at most 200 characters. */
    summary: string;
    /** Flat label/value pairs. A nested object or array is rejected. */
    details?: Record<string, string | number | boolean>;
  }): Promise<void>;
}

/**
 * One delivery to one contact: what a channel's `deliver` and `withdraw`
 * receive. Field names are snake_case because they are payload fields — the
 * same names on the wire.
 */
export interface Attempt {
  /**
   * Pass this to the provider as the message's reference, read it back in the
   * webhook the provider calls, and give it to `ctx.channels.report`.
   */
  id: string;
  /** A question to answer, or a notification to deliver. */
  kind: 'ask' | 'notify';
  /** The contact's address, of the kind the channel declares (a phone number, a user key). */
  address: string;
  /**
   * How the person answers through this delivery — one of the channel's
   * declared `answers` — or `notify` for a notification, which takes none.
   */
  mode: 'keypad' | 'buttons' | 'text' | 'acknowledge' | 'link' | 'notify';
  urgency: 'urgent' | 'normal' | 'low';
  /** The question or notification as the flow's author wrote it. */
  message: string;
  /**
   * The answers, in the order the author wrote them; `digit` is the 1-based
   * position a keypad reads out. Empty for a notification.
   */
  options: { key: string; label: string; digit: number }[];
  /**
   * The message with Ebba's phrases around it (e.g. "Press 1 for Yes or 2 for
   * No."), in the site language: `text` to show, `speech` to read aloud.
   * Send these rather than composing your own from `message` and `options`.
   */
  render: { text: string; speech: string };
  /**
   * For a question, the recipient's answer page (`<public_url>/q/<token>`)
   * whenever the site has a public URL; for a notification, its link when it
   * has one. Otherwise null. In `link` mode `render.text` already contains it.
   */
  link: string | null;
  /**
   * When Ebba moves on to the next contact or person (ISO 8601); null for a
   * notification. A provider-side timeout past it is wasted.
   */
  deadline: string | null;
}

/**
 * What a provider said about one delivery, for `ctx.channels.report`:
 *
 * - `reached` — the person has it (the call was answered, the push was
 *   accepted). Ebba waits for an answer until the attempt's deadline.
 * - `failed` — definitely not delivered (no answer, busy, rejected); Ebba
 *   tries the person's next contact at once. `reason` is shown on the run.
 * - `ended` — reached, then over without an answer (hung up). Ebba moves on
 *   without trying the person's other contacts.
 * - `answered` — with the key-press `digit` (1-based) or the answer's
 *   `option` key, exactly one of them.
 */
export type ChannelReport =
  | { status: 'reached' }
  | { status: 'failed'; reason?: string }
  | { status: 'ended' }
  | { status: 'answered'; digit: number }
  | { status: 'answered'; option: string };

/**
 * A written message a person sent on one of this install's text channels,
 * for `ctx.channels.reply`.
 */
export interface ChannelReply {
  /** The channel's key in this install's manifest, e.g. `'sms'`. */
  channel: string;
  /** The sender, as the provider gives it (a phone number, a user key). */
  address: string;
  /** The message as written. */
  text: string;
}

/**
 * What Ebba made of a written message:
 *
 * - `matched` — true when the message answered a question. When it is false
 *   the message was not an answer: handle it as your own inbound message
 *   (emit your event).
 * - `reply` — text to send back to the sender in the same exchange (the
 *   question's options again, after a reply Ebba could not match), or `null`
 *   for nothing.
 */
export interface ChannelReplyResult {
  matched: boolean;
  reply: string | null;
}

/**
 * `ctx.channels`: report on deliveries this install made, and hand Ebba the
 * written replies people send. Callable from every surface — typically the
 * webhook the provider calls back.
 */
export interface IntegrationChannelsAPI {
  /**
   * Report on the delivery `attemptId` (an `Attempt`'s `id`). Rejected for an
   * attempt this install was not given, a digit or option the question does
   * not have, or an install that declares no channels. A report for a
   * question that is already closed is accepted and ignored, so a provider's
   * retried callback is harmless.
   *
   * ```ts
   * await ctx.channels.report(ref, { status: 'answered', digit: 1 });
   * ```
   */
  report(attemptId: string, report: ChannelReport): Promise<void>;
  /**
   * Hand Ebba a written message a person sent on one of this install's
   * channels that takes text (`answers` includes `"text"`). It carries no
   * attempt id: Ebba finds the sender by the address of their contact on that
   * channel and the one question asking them there for a written reply. Call
   * it before doing anything else with an inbound message.
   *
   * A sender Ebba does not know, or who is not being asked anything, is
   * `{ matched: false, reply: null }`, not an error. Rejected only for an
   * install that declares no channels, or a channel that takes no text.
   *
   * ```ts
   * const { matched, reply } = await ctx.channels.reply({
   *   channel: 'sms',
   *   address: req.form.From,
   *   text: req.form.Body,
   * });
   * if (!matched) await ctx.events.smsReceived.emit({ from: req.form.From });
   * ```
   */
  reply(message: ChannelReply): Promise<ChannelReplyResult>;
}

/**
 * One declared channel's implementation. `deliver` returns once the provider
 * has accepted the message — not when the person answers; that arrives later
 * through `ctx.channels.report`. Throw when the provider refuses: the error's
 * message is the attempt's reason, and Ebba tries the next contact. Never
 * retried, since a retried delivery is a second phone call.
 *
 * `withdraw` takes back a delivery whose question closed — hang up a ringing
 * call, cancel an emergency push. Optional: without it, withdrawing does
 * nothing. Both report through `ctx` and return nothing.
 */
export interface ChannelHandlers<Ctx> {
  deliver(attempt: Attempt, ctx: Ctx): Promise<void>;
  withdraw?(attempt: Attempt, ctx: Ctx): Promise<void>;
}

export interface BaseIntegrationContext<
  Config,
  Credentials,
  Findings,
  States,
  Series,
  Webhooks,
> {
  /**
   * One property per non-credential config slot.
   */
  config: Config;

  /**
   * One property per `credential: true` slot. Kept apart from `config` so a
   * reviewer can see which values are secret and so logging `ctx.config` cannot
   * leak one.
   */
  credentials: Credentials;

  /**
   * This install's own webhook URLs, one per key of the manifest's `webhooks`:
   * `ctx.webhooks.inbound.url` is the URL a sender must call to reach the
   * `inbound` handler. On every surface — an action passes it to a provider as
   * a per-request callback URL, an `activated` hook registers it upstream.
   * Never declare a config slot asking the operator to paste it.
   */
  webhooks: Webhooks;

  /**
   * Leveled log. The bare call is `debug`.
   *
   * `debug` and `info` reach the server log only. `warn` and `error` are also
   * persisted where the operator sees them. A note that keeps recurring
   * wants `ctx.findings.set` instead.
   *
   * `data` is logged as-is. Never pass a credential, a token or a whole request
   * object that might carry one.
   */
  log: Log;

  /**
   * Aborts when the host is tearing this invocation down — a shutdown, or the
   * surface's timeout expiring. Pass it to `fetch` so a hung request fails with
   * your error rather than being killed mid-flight.
   */
  signal: AbortSignal;

  /**
   * Durable key/value store, scoped to this integration **install** — two
   * installs of the same integration never see each other's keys — and
   * persisted across invocations and restarts. It is for cursors, offsets and
   * cached short-lived tokens — not a database. `get` resolves `null` for an
   * absent key. A stored `null` is indistinguishable from absence. `value` must
   * be JSON-serialisable.
   */
  store: {
    get<T = unknown>(key: string): Promise<T | null>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
  };

  /**
   * Standing facts about this integration itself — bad credentials, an
   * unreachable upstream. Use these when the condition outlives the invocation
   * that found it.
   */
  findings: IntegrationFindingsAPI<Findings>;

  /**
   * This install's declared states — see [[IntegrationStatesAPI]]. On the base
   * context, not just the schedule/webhook ones, so an action's "refresh now"
   * can republish exactly like the schedule that normally does.
   */
  states: IntegrationStatesAPI<States>;

  /**
   * This install's declared series — see [[IntegrationSeriesAPI]]. On the
   * base context for the reason `states` is.
   */
  series: IntegrationSeriesAPI<Series>;

  /**
   * What this install is doing, for an operator — see [[IntegrationStatusAPI]].
   * On the base context, so an action's "refresh now" reports exactly like the
   * schedule that normally does.
   */
  status: IntegrationStatusAPI;

  /**
   * Report on this install's channel deliveries — see
   * [[IntegrationChannelsAPI]]. On the base context because the report
   * usually arrives in a webhook, long after `deliver` returned.
   */
  channels: IntegrationChannelsAPI;
}

/**
 * `ctx.events`: one handle per event the manifest declares, under its name.
 * An integration that declares none has no members.
 */
export interface IntegrationEmitter<Events> {
  events: { readonly [K in keyof Events]: EventHandle<Events[K]> };
}

/** A declared event. */
export interface EventHandle<Payload> {
  /**
   * Puts the event on the bus. The payload is validated host-side against the
   * event's schema.
   */
  emit(payload: Payload): Promise<void>;
}

/** One of this install's webhooks, as `ctx.webhooks.<key>` gives it. */
export interface WebhookEndpoint {
  /**
   * The full URL a sender reaches this webhook on, token included. Null when
   * no webhook is bound to the slot or the site has no public URL (Settings →
   * Public URL): degrade rather than fail — e.g. place the call without status
   * callbacks — and say why with `ctx.findings` or `ctx.status`. Rotating the
   * token changes it, so read it per invocation instead of caching it, and
   * re-register on each `activated` hook. Anyone holding it can call the
   * handler: never log it.
   */
  readonly url: string | null;
}

/** The typed view of an inbound HTTP request for a webhook handler. */
export interface WebhookRequest {
  method: string;
  headers: Record<string, string>;
  query: Record<string, string>;
  /** The exact request body as a string — verify signatures over this. */
  body: string;
  /** `body` parsed as JSON, or `null` when it is not JSON. */
  json: unknown;
  /**
   * The full URL the request was sent to — `ctx.webhooks.<key>.url`, then any
   * subpath and the query string. Verify a signature computed over the URL
   * against this.
   */
  url: string;
  /** What followed the token in the URL, with its leading "/"; "" when nothing did. */
  subpath: string;
  /** The body parsed as a form (first value per field) when content-type is application/x-www-form-urlencoded; null otherwise. */
  form: Record<string, string> | null;
}

/**
 * The handler's HTTP response control. Returning nothing sends 204.
 * Return a deliberate 4xx for junk from outside; never throw on it.
 */
export interface WebhookResponse {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
}

export interface BaseIntegrationWebhookContext<
  Config,
  Credentials,
  Findings,
  Events,
  States,
  Series,
  Webhooks,
>
  extends
    BaseIntegrationContext<
      Config,
      Credentials,
      Findings,
      States,
      Series,
      Webhooks
    >,
    IntegrationEmitter<Events> {}

export interface BaseIntegrationScheduleContext<
  Config,
  Credentials,
  Findings,
  Events,
  States,
  Series,
  Webhooks,
>
  extends
    BaseIntegrationContext<
      Config,
      Credentials,
      Findings,
      States,
      Series,
      Webhooks
    >,
    IntegrationEmitter<Events> {}

/**
 * The context a lifecycle hook handler gets — structurally identical to a
 * schedule's (same base context, same emit), named separately because a hook
 * is a distinct surface: it runs on activation/enable/config-change, never on
 * a recurrence. A channel's `deliver` and `withdraw` get it too.
 */
export interface BaseIntegrationHookContext<
  Config,
  Credentials,
  Findings,
  Events,
  States,
  Series,
  Webhooks,
>
  extends
    BaseIntegrationContext<
      Config,
      Credentials,
      Findings,
      States,
      Series,
      Webhooks
    >,
    IntegrationEmitter<Events> {}

/** The occurrence this invocation is for, and when it actually fired. */
export interface ScheduleEvent {
  /** ISO 8601. May be in the past after a coalesced catch-up. */
  scheduled_at: string;
  /** ISO 8601. */
  fired_at: string;
}

export interface BaseIntegrationListenerContext<
  Config,
  Credentials,
  Findings,
  Events,
  States,
  Series,
  Webhooks,
>
  extends
    BaseIntegrationContext<
      Config,
      Credentials,
      Findings,
      States,
      Series,
      Webhooks
    >,
    IntegrationEmitter<Events> {}

/** A long-lived event producer. Runs until `ctx.signal` aborts. */
export type BaseIntegrationListener<
  Config,
  Credentials,
  Findings,
  Events,
  States,
  Series,
  Webhooks,
> = (
  ctx: BaseIntegrationListenerContext<
    Config,
    Credentials,
    Findings,
    Events,
    States,
    Series,
    Webhooks
  >
) => Promise<void>;
