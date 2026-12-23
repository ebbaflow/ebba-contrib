import { beforeEach, describe, expect, it } from "vitest";
import { harness } from "@ebbaflow/testkit";
import { getExpectedTwilioSignature } from "twilio";

import manifest from "../manifest.json";
import integration from "../src/integration";

const h = harness({ manifest, integration });

const ACCOUNT_SID = "AC" + "a".repeat(32);
const AUTH_TOKEN = "b".repeat(32);
const FROM_NUMBER = "+15005550006";
const TO_NUMBER = "+46701234567";
const CALL_SID = "CA" + "1".repeat(32);
const ACCOUNT_URL = `https://api.twilio.com/2010-04-01/Accounts/${ACCOUNT_SID}`;
const CALLS_URL = `${ACCOUNT_URL}/Calls.json`;
const CALL_URL = `${ACCOUNT_URL}/Calls/${CALL_SID}.json`;
const NUMBERS_URL = /\/IncomingPhoneNumbers\.json/;
const CALLBACK_URL = "https://ebba.example/webhooks/7kQ2mXv9pL4rT8wZ3nB6yC";

// Mocked routes, the store, findings, emitted events and logs otherwise outlive
// a single `it`, and a test would fail because of state an earlier test left.
beforeEach(() => {
  h.reset();
  h.credentials({ accountSid: ACCOUNT_SID, authToken: AUTH_TOKEN });
  // config() merges, so a test that changed a defaulted slot is undone here.
  h.config({
    fromNumber: FROM_NUMBER,
    language: "en-US",
    voice: "Polly.Joanna-Neural",
    ringTimeout: 30,
    repeat: 2,
  });
  h.webhookUrls({ callEvents: CALLBACK_URL });
});

/** The form-decoded body of the nth request a handler made, repeated keys kept. */
function sent(n = 0): URLSearchParams {
  return new URLSearchParams(String(h.http.requests[n].body));
}

/** The slugs (and keys) still standing — a retracted instance stays in h.findings(). */
function standing(): string[] {
  return h
    .findings()
    .filter((f) => f.standing)
    .map((f) => (f.key ? `${f.slug}:${f.key}` : f.slug));
}

const created = (overrides: Record<string, unknown> = {}) => ({
  sid: CALL_SID,
  status: "queued",
  ...overrides,
});

/** Places a call through the action with a canned 201 and returns the Twilio form it sent. */
async function placeCall(
  params: Record<string, unknown> = {},
): Promise<URLSearchParams> {
  h.http.post(CALLS_URL, { status: 201, json: created() });
  await h.action("callAndSay", {
    to: TO_NUMBER,
    text: "The freezer is warm.",
    ...params,
  });
  return sent();
}

/** A realistic Twilio callback form body, overridable per test. */
function callbackParams(
  overrides: Record<string, string> = {},
): Record<string, string> {
  return {
    AccountSid: ACCOUNT_SID,
    CallSid: CALL_SID,
    From: FROM_NUMBER,
    To: TO_NUMBER,
    Direction: "outbound-api",
    ...overrides,
  };
}

/** Exactly what Twilio posts to an AsyncAmdStatusCallback: no To, From or Direction. */
function amdParams(answeredBy: string): Record<string, string> {
  return {
    AccountSid: ACCOUNT_SID,
    CallSid: CALL_SID,
    AnsweredBy: answeredBy,
    MachineDetectionDuration: "2970",
  };
}

/**
 * Posts to callEvents the way Twilio would: to `url`, form-encoded, signed over
 * `signedUrl` (the same URL unless a test says otherwise). The query comes
 * from the URL, as the host derives it.
 */
function deliver(
  url: string,
  params: Record<string, string>,
  opts: { signedUrl?: string; signature?: string | null } = {},
) {
  const signature =
    opts.signature === undefined
      ? getExpectedTwilioSignature(AUTH_TOKEN, opts.signedUrl ?? url, params)
      : opts.signature;
  return h.webhook("callEvents", {
    method: "POST",
    url,
    query: Object.fromEntries(new URL(url).searchParams),
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...(signature === null ? {} : { "x-twilio-signature": signature }),
    },
    body: new URLSearchParams(params).toString(),
  });
}

describe("twilio-voice", () => {
  it("conforms to its manifest", () => {
    expect(h.conformance()).toEqual([]);
  });

  describe("callAndSay", () => {
    it("posts the call with inline TwiML, the from number and status callbacks", async () => {
      h.http.post(CALLS_URL, { status: 201, json: created() });

      expect(
        await h.action("callAndSay", {
          to: TO_NUMBER,
          text: "The freezer is warm.",
          reference: "freezer",
        }),
      ).toEqual({ sid: CALL_SID, status: "queued", eventsEnabled: true });

      const form = sent();
      expect(form.get("To")).toBe(TO_NUMBER);
      expect(form.get("From")).toBe(FROM_NUMBER);
      expect(form.get("StatusCallback")).toBe(
        `${CALLBACK_URL}?kind=status&ref=freezer`,
      );
      expect(form.get("StatusCallbackMethod")).toBe("POST");
      expect(form.getAll("StatusCallbackEvent")).toEqual([
        "answered",
        "completed",
      ]);
      expect(form.has("MachineDetection")).toBe(false);
      expect(form.has("Timeout")).toBe(false);

      // Spoken twice by default, with a beat before and between.
      const say =
        '<Say voice="Polly.Joanna-Neural" language="en-US">The freezer is warm.</Say>';
      expect(form.get("Twiml")).toBe(
        `<Response><Pause length="1"/>${say}<Pause length="2"/>${say}</Response>`,
      );

      expect(h.http.requests[0].headers).toMatchObject({
        authorization: `Basic ${btoa(`${ACCOUNT_SID}:${AUTH_TOKEN}`)}`,
        "content-type": "application/x-www-form-urlencoded",
      });
      expect(standing()).toEqual([]);
    });

    it("form-encodes the leading + of both numbers", async () => {
      await placeCall();
      const raw = String(h.http.requests[0].body);
      expect(raw).toContain("To=%2B46701234567");
      expect(raw).toContain("From=%2B15005550006");
    });

    it("honours repeat, voice, language, ring timeout and voicemail detection", async () => {
      const form = await placeCall({
        repeat: 1,
        voice: "Polly.Elin-Neural",
        language: "sv-SE",
        ringTimeoutSeconds: 25,
        detectVoicemail: true,
      });

      expect(form.get("Twiml")).toBe(
        '<Response><Pause length="1"/><Say voice="Polly.Elin-Neural" language="sv-SE">The freezer is warm.</Say></Response>',
      );
      expect(form.get("Timeout")).toBe("25");
      expect(form.get("MachineDetection")).toBe("DetectMessageEnd");
      expect(form.get("StatusCallback")).toBe(
        `${CALLBACK_URL}?kind=status&amd=1`,
      );
    });

    it("asks for acknowledgement with a Gather that posts back to the webhook", async () => {
      const form = await placeCall({
        acknowledgePrompt: "Press any key.",
        repeat: 2,
        reference: "r&d",
      });

      const ackUrl = `${CALLBACK_URL}?kind=ack&amp;ref=r%26d&amp;ack=1`;
      const say = (t: string) =>
        `<Say voice="Polly.Joanna-Neural" language="en-US">${t}</Say>`;
      const gather =
        `<Gather input="dtmf" numDigits="1" timeout="5" method="POST" action="${ackUrl}">` +
        `${say("The freezer is warm.")}<Pause length="1"/>${say("Press any key.")}</Gather>`;
      expect(form.get("Twiml")).toBe(
        `<Response><Pause length="1"/>${gather}${gather}</Response>`,
      );
      expect(form.get("StatusCallback")).toBe(
        `${CALLBACK_URL}?kind=status&ref=r%26d&ack=1`,
      );
    });

    it("escapes the text and voice into the TwiML", async () => {
      const form = await placeCall({
        text: 'Temp <5> & "rising"',
        voice: 'a"b',
        repeat: 1,
      });
      expect(form.get("Twiml")).toContain(
        '<Say voice="a&quot;b" language="en-US">Temp &lt;5&gt; &amp; &quot;rising&quot;</Say>',
      );
    });

    it("still places the call when the callEvents webhook has no URL, and raises the finding", async () => {
      h.webhookUrls({ callEvents: null });
      h.http.post(CALLS_URL, { status: 201, json: created() });

      expect(
        await h.action("callAndSay", { to: TO_NUMBER, text: "hi" }),
      ).toEqual({
        sid: CALL_SID,
        status: "queued",
        eventsEnabled: false,
      });
      expect(sent().has("StatusCallback")).toBe(false);
      expect(standing()).toEqual(["callEventsUnavailable"]);
    });

    it("refuses acknowledgePrompt when the callEvents webhook has no URL, before calling Twilio", async () => {
      h.webhookUrls({ callEvents: null });
      await expect(
        h.action("callAndSay", {
          to: TO_NUMBER,
          text: "hi",
          acknowledgePrompt: "Press a key.",
        }),
      ).rejects.toThrow(/acknowledgePrompt needs call events/);
      expect(h.http.requests).toEqual([]);
    });

    it("rejects a non-E.164 number before calling Twilio", async () => {
      await expect(
        h.action("callAndSay", { to: "0701234567", text: "hi" }),
      ).rejects.toThrow(/not an E.164 phone number/);
      expect(h.http.requests).toEqual([]);
    });

    it("rejects a from number that is not E.164 before calling Twilio", async () => {
      h.config({ fromNumber: "0766860000" });
      await expect(
        h.action("callAndSay", { to: TO_NUMBER, text: "hi" }),
      ).rejects.toThrow(/from number '0766860000' is not in E.164/);
      expect(h.http.requests).toEqual([]);
    });

    it("refuses text whose TwiML would exceed Twilio’s 4000 characters", async () => {
      await expect(
        h.action("callAndSay", {
          to: TO_NUMBER,
          text: "x".repeat(1500),
          repeat: 3,
        }),
      ).rejects.toThrow(/shorten the text or lower repeat/);
      expect(h.http.requests).toEqual([]);
    });

    it("raises badCredentials on a 401 and retracts it after a successful call", async () => {
      h.http.post(CALLS_URL, {
        status: 401,
        json: { code: 20003, message: "Authenticate" },
      });
      await expect(
        h.action("callAndSay", { to: TO_NUMBER, text: "hi" }),
      ).rejects.toThrow(/Authenticate \(Twilio error 20003\)/);
      expect(standing()).toEqual(["badCredentials"]);

      h.http.reset();
      await placeCall();
      expect(standing()).toEqual([]);
    });

    it("raises badCredentials on a suspended account", async () => {
      h.http.post(CALLS_URL, {
        status: 400,
        json: { code: 20005, message: "Account not active" },
      });
      await expect(
        h.action("callAndSay", { to: TO_NUMBER, text: "hi" }),
      ).rejects.toThrow();
      expect(standing()).toEqual(["badCredentials"]);
    });

    it("raises fromNumberNotVoiceCapable when Twilio refuses the from number", async () => {
      h.http.post(CALLS_URL, {
        status: 400,
        json: { code: 21210, message: "'From' is not verified" },
      });
      await expect(
        h.action("callAndSay", { to: TO_NUMBER, text: "hi" }),
      ).rejects.toThrow(/not verified/);
      expect(standing()).toEqual(["fromNumberNotVoiceCapable"]);

      h.http.reset();
      await placeCall();
      expect(standing()).toEqual([]);
    });

    it("raises destinationNotPermitted per number and clears it on the next call there", async () => {
      h.http.post(CALLS_URL, {
        status: 400,
        json: { code: 21215, message: "Geo permissions" },
      });
      await expect(
        h.action("callAndSay", { to: TO_NUMBER, text: "hi" }),
      ).rejects.toThrow(/Geo permissions/);
      expect(standing()).toEqual([`destinationNotPermitted:${TO_NUMBER}`]);

      // A call elsewhere proves nothing about that number.
      h.http.reset();
      await placeCall({ to: "+4520202020" });
      expect(standing()).toEqual([`destinationNotPermitted:${TO_NUMBER}`]);

      h.http.reset();
      await placeCall();
      expect(standing()).toEqual([]);
    });

    it("throws on another 4xx without raising a finding", async () => {
      h.http.post(CALLS_URL, {
        status: 400,
        json: { code: 21211, message: "Invalid 'To'" },
      });
      await expect(
        h.action("callAndSay", { to: TO_NUMBER, text: "hi" }),
      ).rejects.toThrow(/Invalid 'To'/);
      expect(standing()).toEqual([]);
    });

    it("leaves a standing finding alone on a 5xx", async () => {
      h.http.post(CALLS_URL, {
        status: 401,
        json: { code: 20003, message: "Authenticate" },
      });
      await expect(
        h.action("callAndSay", { to: TO_NUMBER, text: "hi" }),
      ).rejects.toThrow();

      h.http
        .reset()
        .post(CALLS_URL, { status: 503, body: "<html>down</html>" });
      await expect(
        h.action("callAndSay", { to: TO_NUMBER, text: "hi" }),
      ).rejects.toThrow(/upstream error \(HTTP 503\)/);
      expect(standing()).toEqual(["badCredentials"]);
    });

    it("throws when a 2xx carries no call SID", async () => {
      h.http.post(CALLS_URL, { status: 201, body: "" });
      await expect(
        h.action("callAndSay", { to: TO_NUMBER, text: "hi" }),
      ).rejects.toThrow(/no call SID/);
    });
  });

  describe("getCallStatus", () => {
    it("reads the call and normalises who answered", async () => {
      h.http.get(CALL_URL, {
        sid: CALL_SID,
        status: "completed",
        duration: "17",
        answered_by: "machine_end_beep",
        to: TO_NUMBER,
        from: FROM_NUMBER,
      });

      expect(await h.action("getCallStatus", { callSid: CALL_SID })).toEqual({
        sid: CALL_SID,
        status: "completed",
        durationSeconds: 17,
        answeredBy: "machine",
        to: TO_NUMBER,
        from: FROM_NUMBER,
      });
      expect(standing()).toEqual([]);
    });

    it("reports notChecked and 0 seconds for a ringing call without detection", async () => {
      h.http.get(CALL_URL, {
        sid: CALL_SID,
        status: "ringing",
        duration: null,
        answered_by: null,
        to: TO_NUMBER,
        from: FROM_NUMBER,
      });
      expect(
        await h.action("getCallStatus", { callSid: CALL_SID }),
      ).toMatchObject({
        status: "ringing",
        durationSeconds: 0,
        answeredBy: "notChecked",
      });
    });

    it("rejects something that is not a call SID", async () => {
      await expect(
        h.action("getCallStatus", { callSid: "SM" + "1".repeat(32) }),
      ).rejects.toThrow(/not a Twilio call SID/);
      expect(h.http.requests).toEqual([]);
    });

    it("throws with Twilio’s words on a 404", async () => {
      h.http.get(CALL_URL, {
        status: 404,
        json: { code: 20404, message: "Not found" },
      });
      await expect(
        h.action("getCallStatus", { callSid: CALL_SID }),
      ).rejects.toThrow(/Not found \(Twilio error 20404\)/);
    });
  });

  describe("callEvents", () => {
    const STATUS_URL = `${CALLBACK_URL}?kind=status&ref=freezer`;
    const call = {
      callSid: CALL_SID,
      to: TO_NUMBER,
      from: FROM_NUMBER,
      reference: "freezer",
    };

    it("emits callAnswered when the call is picked up", async () => {
      const res = await deliver(
        STATUS_URL,
        callbackParams({ CallStatus: "in-progress" }),
      );

      expect(res).toEqual({
        status: 200,
        headers: { "content-type": "text/xml; charset=utf-8" },
        body: '<?xml version="1.0" encoding="UTF-8"?><Response/>',
      });
      expect(h.emitted()).toEqual([{ event: "callAnswered", payload: call }]);
    });

    it.each(["no-answer", "busy", "failed", "canceled"])(
      "emits callUnanswered for %s",
      async (status) => {
        await deliver(
          STATUS_URL,
          callbackParams({ CallStatus: status, CallDuration: "0" }),
        );
        expect(h.emitted()).toEqual([
          { event: "callUnanswered", payload: { ...call, reason: status } },
        ]);
      },
    );

    it("emits callCompleted with the duration once an answered call ends", async () => {
      await deliver(
        STATUS_URL,
        callbackParams({ CallStatus: "completed", CallDuration: "23" }),
      );
      expect(h.emitted()).toEqual([
        {
          event: "callCompleted",
          payload: {
            ...call,
            durationSeconds: 23,
            answeredBy: "notChecked",
            acknowledgementRequested: false,
            acknowledged: false,
          },
        },
      ]);
      expect(h.http.requests).toEqual([]);
    });

    it("carries an empty reference when the call had none", async () => {
      await deliver(
        `${CALLBACK_URL}?kind=status`,
        callbackParams({ CallStatus: "in-progress" }),
      );
      expect(h.emitted()[0].payload).toMatchObject({ reference: "" });
    });

    it("ignores progress it did not ask for", async () => {
      const res = await deliver(
        STATUS_URL,
        callbackParams({ CallStatus: "ringing" }),
      );
      expect(res).toMatchObject({ status: 200 });
      expect(h.emitted()).toEqual([]);
    });

    it("records an acknowledgement, hangs up, and reports it on completion", async () => {
      const ackUrl = `${CALLBACK_URL}?kind=ack&ref=freezer&ack=1`;
      const res = await deliver(
        ackUrl,
        callbackParams({ CallStatus: "in-progress", Digits: "1" }),
      );

      expect(res).toEqual({
        status: 200,
        headers: { "content-type": "text/xml; charset=utf-8" },
        body: '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>',
      });
      expect(h.emitted()).toEqual([
        { event: "callAcknowledged", payload: { ...call, digit: "1" } },
      ]);

      await deliver(
        `${CALLBACK_URL}?kind=status&ref=freezer&ack=1`,
        callbackParams({ CallStatus: "completed", CallDuration: "14" }),
      );
      expect(h.emitted()[1]).toEqual({
        event: "callCompleted",
        payload: {
          ...call,
          durationSeconds: 14,
          answeredBy: "notChecked",
          acknowledgementRequested: true,
          acknowledged: true,
        },
      });
      // Nothing left behind once the call is over.
      expect([...h.store.keys()]).toEqual([]);
    });

    it("reports an unacknowledged call so a flow can escalate", async () => {
      await deliver(
        `${CALLBACK_URL}?kind=status&ack=1`,
        callbackParams({ CallStatus: "completed", CallDuration: "30" }),
      );
      expect(h.emitted()[0].payload).toMatchObject({
        acknowledgementRequested: true,
        acknowledged: false,
      });
    });

    it("reads who answered from the call when voicemail detection was on", async () => {
      h.http.get(CALL_URL, {
        sid: CALL_SID,
        status: "completed",
        answered_by: "machine_end_beep",
      });
      await deliver(
        `${CALLBACK_URL}?kind=status&amd=1`,
        callbackParams({ CallStatus: "completed", CallDuration: "40" }),
      );
      expect(h.emitted()[0].payload).toMatchObject({ answeredBy: "machine" });
    });

    it("still emits callCompleted, as unknown, when who answered cannot be read", async () => {
      h.http.get(CALL_URL, { status: 503, body: "down" });
      await deliver(
        `${CALLBACK_URL}?kind=status&amd=1`,
        callbackParams({ CallStatus: "completed", CallDuration: "40" }),
      );
      expect(h.emitted()[0].payload).toMatchObject({ answeredBy: "unknown" });
    });

    it("accepts a signature over the configured URL when a proxy changed the host", async () => {
      const seenByEbba = `http://internal:8080/webhooks/7kQ2mXv9pL4rT8wZ3nB6yC?kind=status&ref=freezer`;
      await deliver(seenByEbba, callbackParams({ CallStatus: "in-progress" }), {
        signedUrl: STATUS_URL,
      });
      expect(h.emitted()).toHaveLength(1);
    });

    it("rejects a missing signature with 403 and emits nothing", async () => {
      const res = await deliver(
        STATUS_URL,
        callbackParams({ CallStatus: "in-progress" }),
        {
          signature: null,
        },
      );
      expect(res).toEqual({ status: 403 });
      expect(h.emitted()).toEqual([]);
    });

    it("rejects a forged reference: the query is covered by the signature", async () => {
      const res = await deliver(
        `${CALLBACK_URL}?kind=status&ref=something-else`,
        callbackParams({ CallStatus: "in-progress" }),
        { signedUrl: STATUS_URL },
      );
      expect(res).toEqual({ status: 403 });
      expect(h.emitted()).toEqual([]);
    });

    it("rejects a signature made with another token", async () => {
      const params = callbackParams({ CallStatus: "in-progress" });
      const res = await deliver(STATUS_URL, params, {
        signature: getExpectedTwilioSignature(
          "c".repeat(32),
          STATUS_URL,
          params,
        ),
      });
      expect(res).toEqual({ status: 403 });
    });

    it("never logs the webhook token", async () => {
      await deliver(STATUS_URL, callbackParams({ CallStatus: "in-progress" }), {
        signature: "nope",
      });
      expect(JSON.stringify(h.logs())).not.toContain("7kQ2mXv9pL4rT8wZ3nB6yC");
    });

    it("returns 400 for a well-signed request missing CallSid", async () => {
      const params = callbackParams({ CallStatus: "in-progress" });
      delete params.CallSid;
      expect(await deliver(STATUS_URL, params)).toEqual({ status: 400 });
      expect(h.emitted()).toEqual([]);
    });

    it("returns 400 for an unknown kind", async () => {
      expect(
        await deliver(
          `${CALLBACK_URL}?kind=other`,
          callbackParams({ CallStatus: "in-progress" }),
        ),
      ).toEqual({ status: 400 });
    });

    it("rejects a non-POST request", async () => {
      expect(
        await h.webhook("callEvents", { method: "GET", url: STATUS_URL }),
      ).toEqual({ status: 405 });
    });
  });

  describe("the call channel", () => {
    const SPEECH = "Inbrottslarmet har gått. Tryck 1 för Bekräfta.";
    const question = {
      id: "att-1",
      message: "Inbrottslarmet har gått.",
      options: [{ key: "ack", label: "Bekräfta", digit: 1 }],
      render: { text: SPEECH, speech: SPEECH },
    };
    const CH = "ref=att-1&ack=1&amd=1&ch=1&n=1";

    /** Delivers a question through the channel with a canned 201 and returns the form Twilio got. */
    async function deliverQuestion(
      overrides: Record<string, unknown> = {},
    ): Promise<URLSearchParams> {
      h.http.post(CALLS_URL, { status: 201, json: created() });
      await h.deliver("call", { ...question, ...overrides });
      return sent();
    }

    it("places one call that speaks the rendered question in a keypad gather", async () => {
      h.config({
        fromNumber: FROM_NUMBER,
        language: "sv-SE",
        voice: "Polly.Elin-Neural",
      });
      const form = await deliverQuestion();

      expect(h.http.requests).toHaveLength(1);
      expect(form.get("To")).toBe("+46700000000");
      expect(form.get("From")).toBe(FROM_NUMBER);
      expect(form.get("Timeout")).toBe("30");
      expect(form.get("StatusCallback")).toBe(
        `${CALLBACK_URL}?kind=status&${CH}`,
      );
      expect(form.getAll("StatusCallbackEvent")).toEqual([
        "answered",
        "completed",
      ]);
      expect(form.get("MachineDetection")).toBe("Enable");
      expect(form.get("AsyncAmd")).toBe("true");
      expect(form.get("AsyncAmdStatusCallback")).toBe(
        `${CALLBACK_URL}?kind=amd&${CH}`,
      );

      const say = `<Say voice="Polly.Elin-Neural" language="sv-SE">${SPEECH}</Say>`;
      const gather =
        `<Gather input="dtmf" numDigits="1" timeout="5" method="POST" action="${CALLBACK_URL}?kind=ack&amp;${CH.replace(/&/g, "&amp;")}">` +
        `${say}</Gather>`;
      expect(form.get("Twiml")).toBe(
        `<Response><Pause length="1"/>${gather}${gather}</Response>`,
      );
      expect(h.reports()).toEqual([]);
    });

    it("takes ring timeout and repeat from the install", async () => {
      h.config({ fromNumber: FROM_NUMBER, ringTimeout: 45, repeat: 3 });
      const form = await deliverQuestion();
      expect(form.get("Timeout")).toBe("45");
      expect(form.get("Twiml")?.match(/<Gather /g)).toHaveLength(3);
    });

    it("refuses a ring timeout or repeat outside its range before dialling", async () => {
      h.config({ fromNumber: FROM_NUMBER, ringTimeout: 2 });
      await expect(h.deliver("call", question)).rejects.toThrow(
        /ringTimeout is 2/,
      );
      h.config({ ringTimeout: 30, repeat: 1.5 });
      await expect(h.deliver("call", question)).rejects.toThrow(
        /repeat is 1.5/,
      );
      expect(h.http.requests).toEqual([]);
    });

    it("speaks a notification, such as a Send test, without a gather or voicemail detection", async () => {
      h.http.post(CALLS_URL, { status: 201, json: created() });
      await h.deliver("call", {
        id: "test-0b6c",
        kind: "notify",
        mode: "notify",
        message: "This is a test message from Ebba.",
        options: [],
        render: {
          text: "This is a test message from Ebba.",
          speech: "This is a test message from Ebba.",
        },
        deadline: null,
      });

      const form = sent();
      const say =
        '<Say voice="Polly.Joanna-Neural" language="en-US">This is a test message from Ebba.</Say>';
      expect(form.get("Twiml")).toBe(
        `<Response><Pause length="1"/>${say}<Pause length="2"/>${say}</Response>`,
      );
      expect(form.get("StatusCallback")).toBe(
        `${CALLBACK_URL}?kind=status&ref=test-0b6c&ch=1&n=0`,
      );
      expect(form.has("MachineDetection")).toBe(false);
    });

    it("throws Twilio’s refusal, without the number, so it becomes the attempt’s reason", async () => {
      h.http.post(CALLS_URL, {
        status: 400,
        json: { code: 21215, message: "Geo permissions" },
      });
      const failure = h.deliver("call", question);
      await expect(failure).rejects.toThrow(
        "twilio-voice: could not place the call — Geo permissions (Twilio error 21215)",
      );
      await expect(failure).rejects.not.toThrow(/\+46/);
    });

    it("refuses an address that is not a phone number, without repeating it", async () => {
      const failure = h.deliver("call", { ...question, address: "0701234567" });
      await expect(failure).rejects.toThrow(
        /contact's address is not an E.164 phone number/,
      );
      await expect(failure).rejects.not.toThrow(/0701234567/);
      expect(h.http.requests).toEqual([]);
    });

    it("refuses to call when call events have no URL, since no answer could come back", async () => {
      h.webhookUrls({ callEvents: null });
      await expect(h.deliver("call", question)).rejects.toThrow(
        /callEvents webhook has no URL/,
      );
      expect(h.http.requests).toEqual([]);
      expect(standing()).toEqual(["callEventsUnavailable"]);
    });

    describe("reports", () => {
      beforeEach(async () => {
        await deliverQuestion();
      });

      it("reports reached when the call is answered, and still emits callAnswered", async () => {
        await deliver(
          `${CALLBACK_URL}?kind=status&${CH}`,
          callbackParams({ CallStatus: "in-progress" }),
        );
        expect(h.reports()).toEqual([
          { attemptId: "att-1", status: "reached" },
        ]);
        expect(h.emitted()).toEqual([
          {
            event: "callAnswered",
            payload: {
              callSid: CALL_SID,
              to: TO_NUMBER,
              from: FROM_NUMBER,
              reference: "att-1",
            },
          },
        ]);
      });

      it("reports the digit as the answer and hangs up", async () => {
        const res = await deliver(
          `${CALLBACK_URL}?kind=ack&${CH}`,
          callbackParams({ CallStatus: "in-progress", Digits: "1" }),
        );
        expect(res).toMatchObject({
          body: '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>',
        });
        expect(h.reports()).toEqual([
          { attemptId: "att-1", status: "answered", digit: 1 },
        ]);
        expect(h.emitted()[0]).toMatchObject({
          event: "callAcknowledged",
          payload: { digit: "1" },
        });

        // The completed callback that follows reports nothing more.
        h.http.get(CALL_URL, {
          sid: CALL_SID,
          status: "completed",
          answered_by: "human",
        });
        await deliver(
          `${CALLBACK_URL}?kind=status&${CH}`,
          callbackParams({ CallStatus: "completed", CallDuration: "12" }),
        );
        expect(h.reports()).toHaveLength(1);
        expect([...h.store.keys()]).toEqual([]);
      });

      it.each(["0", "2", "#"])(
        "starts the message again on %s, which is not an answer",
        async (digit) => {
          const res = await deliver(
            `${CALLBACK_URL}?kind=ack&${CH}`,
            callbackParams({ CallStatus: "in-progress", Digits: digit }),
          );
          expect(res).toMatchObject({ body: sent().get("Twiml") });
          expect(h.reports()).toEqual([]);
          expect(h.emitted()).toEqual([]);
        },
      );

      it("reports ended when an answered call completes without a key press", async () => {
        h.http.get(CALL_URL, {
          sid: CALL_SID,
          status: "completed",
          answered_by: "human",
        });
        await deliver(
          `${CALLBACK_URL}?kind=status&${CH}`,
          callbackParams({ CallStatus: "completed", CallDuration: "30" }),
        );
        expect(h.reports()).toEqual([{ attemptId: "att-1", status: "ended" }]);
        expect(h.emitted()[0]).toMatchObject({
          event: "callCompleted",
          payload: { acknowledged: false },
        });
        expect([...h.store.keys()]).toEqual([]);
      });

      it.each(["no-answer", "busy", "failed", "canceled"])(
        "reports failed with reason %s",
        async (status) => {
          await deliver(
            `${CALLBACK_URL}?kind=status&${CH}`,
            callbackParams({ CallStatus: status }),
          );
          expect(h.reports()).toEqual([
            { attemptId: "att-1", status: "failed", reason: status },
          ]);
          expect(h.emitted()[0]).toMatchObject({
            event: "callUnanswered",
            payload: { reason: status },
          });
          expect([...h.store.keys()]).toEqual([]);
        },
      );

      it("reports failed with reason voicemail when a machine answers, and hangs up", async () => {
        h.http.post(CALL_URL, {
          status: 200,
          json: { sid: CALL_SID, status: "completed" },
        });
        await deliver(
          `${CALLBACK_URL}?kind=amd&${CH}`,
          amdParams("machine_start"),
        );
        expect(h.reports()).toEqual([
          { attemptId: "att-1", status: "failed", reason: "voicemail" },
        ]);
        expect(h.http.requests[1].url).toBe(CALL_URL);
        expect(String(h.http.requests[1].body)).toBe("Status=completed");
      });

      it("reports nothing when a person answers the detection", async () => {
        await deliver(`${CALLBACK_URL}?kind=amd&${CH}`, amdParams("human"));
        expect(h.reports()).toEqual([]);
        expect(h.http.requests).toHaveLength(1);
      });

      it("reports nothing for a callAndSay call whose reference looks like an attempt", async () => {
        await deliver(
          `${CALLBACK_URL}?kind=status&ref=att-1`,
          callbackParams({ CallStatus: "in-progress" }),
        );
        expect(h.reports()).toEqual([]);
      });
    });

    describe("withdraw", () => {
      it.each([
        ["ringing", "canceled"],
        ["queued", "canceled"],
        ["in-progress", "completed"],
      ])("hangs up a %s call with Status=%s", async (status, update) => {
        await deliverQuestion();
        h.http
          .get(CALL_URL, { sid: CALL_SID, status })
          .post(CALL_URL, { status: 200, json: { sid: CALL_SID } });
        await h.withdraw("call", question);

        expect(h.http.requests.map((r) => r.method)).toEqual([
          "POST",
          "GET",
          "POST",
        ]);
        expect(String(h.http.requests[2].body)).toBe(`Status=${update}`);
      });

      it("hangs up instead when the call was answered between the lookup and the cancel", async () => {
        await deliverQuestion();
        h.http
          .get(CALL_URL, { sid: CALL_SID, status: "ringing" })
          .post(CALL_URL, {
            status: 400,
            json: { code: 21220, message: "Call is not ringing" },
          });
        await h.withdraw("call", question);
        expect(h.http.requests.slice(2).map((r) => String(r.body))).toEqual([
          "Status=canceled",
          "Status=completed",
        ]);
      });

      it("is quiet for a call that is already over", async () => {
        await deliverQuestion();
        h.http.get(CALL_URL, { sid: CALL_SID, status: "completed" });
        await h.withdraw("call", question);
        expect(h.http.requests.map((r) => r.method)).toEqual(["POST", "GET"]);
        expect(
          h.logs().filter((l) => l.level === "warn" || l.level === "error"),
        ).toEqual([]);
      });

      it("is quiet for an attempt whose call was never placed", async () => {
        await h.withdraw("call", question);
        expect(h.http.requests).toEqual([]);
      });

      it("is quiet when Twilio no longer knows the call", async () => {
        await deliverQuestion();
        h.http.get(CALL_URL, {
          status: 404,
          json: { code: 20404, message: "Not found" },
        });
        await h.withdraw("call", question);
      });
    });
  });

  describe("activated", () => {
    const account = { sid: ACCOUNT_SID, status: "active" };
    const numbers = (voice: boolean) => ({
      incoming_phone_numbers: [
        { phone_number: FROM_NUMBER, capabilities: { voice } },
      ],
      next_page_uri: null,
    });

    it("reports ready with call events when everything checks out", async () => {
      h.http
        .get(`${ACCOUNT_URL}.json`, account)
        .get(NUMBERS_URL, numbers(true));
      await h.hook("activated");

      expect(standing()).toEqual([]);
      expect(h.status()).toEqual({
        summary: `Ready to call from ${FROM_NUMBER}, spoken by Polly.Joanna-Neural (en-US), with call events.`,
        details: {
          "from number": FROM_NUMBER,
          "voice capable": true,
          "account status": "active",
          "call events": "on",
          voice: "Polly.Joanna-Neural (en-US)",
        },
      });
    });

    it("raises callEventsUnavailable when the callEvents webhook has no URL", async () => {
      h.webhookUrls({ callEvents: null });
      h.http
        .get(`${ACCOUNT_URL}.json`, account)
        .get(NUMBERS_URL, numbers(true));
      await h.hook("activated");

      expect(standing()).toEqual(["callEventsUnavailable"]);
      expect(h.status()?.summary).toMatch(
        /no call events: Ebba has no public URL/,
      );
      expect(h.status()?.details).toMatchObject({ "call events": "off" });
    });

    it("raises fromNumberNotVoiceCapable for an SMS-only number", async () => {
      h.http
        .get(`${ACCOUNT_URL}.json`, account)
        .get(NUMBERS_URL, numbers(false));
      await h.hook("activated");
      expect(standing()).toEqual(["fromNumberNotVoiceCapable"]);
    });

    it("raises fromNumberNotVoiceCapable for a number not on the account", async () => {
      h.http
        .get(`${ACCOUNT_URL}.json`, account)
        .get(NUMBERS_URL, { incoming_phone_numbers: [], next_page_uri: null });
      await h.hook("activated");
      expect(standing()).toEqual(["fromNumberNotVoiceCapable"]);
      expect(h.status()?.summary).toMatch(
        /is not a number on this Twilio account/,
      );
    });

    it("raises badCredentials when the account cannot be read", async () => {
      h.http.get(`${ACCOUNT_URL}.json`, {
        status: 401,
        json: { code: 20003, message: "Authenticate" },
      });
      await h.hook("activated");
      expect(standing()).toEqual(["badCredentials"]);
    });

    it("raises nothing on a 5xx", async () => {
      h.http.get(`${ACCOUNT_URL}.json`, { status: 500, body: "" });
      await h.hook("activated");
      expect(standing()).toEqual([]);
    });
  });
});
