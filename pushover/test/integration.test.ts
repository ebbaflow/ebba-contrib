import { beforeEach, describe, expect, it } from "vitest";
import { harness } from "@ebbaflow/testkit";

import manifest from "../manifest.json";
import integration from "../src/integration";

const h = harness({ manifest, integration });

const MESSAGES = "https://api.pushover.net/1/messages.json";
const TOKEN = "a".repeat(30);
const USER = "u".repeat(30);
const CALLBACK = "https://ebba.example/webhooks/r3ceiptT0ken";
const CONTACT = "c".repeat(30);
const RECEIPT = "r".repeat(30);
const CANCEL = `https://api.pushover.net/1/receipts/${RECEIPT}/cancel.json`;

// Mocked routes, the store, findings, emitted events and logs otherwise
// outlive a single `it`, and the test that fails is whichever one ran second,
// which looks like flakiness rather than shared state.
beforeEach(() => {
  h.reset();
  h.credentials({ appKey: TOKEN, userKey: USER });
  h.webhookUrls({ receiptCallback: CALLBACK });
  // Config outlives reset(); start every test from the default language.
  h.config({ language: "en" });
});

/** The JSON body of the nth request a handler made. */
function sent(n = 0): Record<string, unknown> {
  return JSON.parse(String(h.http.requests[n].body)) as Record<string, unknown>;
}

/** The slugs still standing. A cleared instance stays in h.findings(). */
function standing(): string[] {
  return h
    .findings()
    .filter((f) => f.standing)
    .map((f) => f.slug);
}

describe("pushover", () => {
  it("conforms to its manifest", () => {
    expect(h.conformance()).toEqual([]);
  });

  describe("sendNotification", () => {
    it("posts the message with the configured credentials", async () => {
      h.http.post(MESSAGES, { status: 1, request: "req-1" });

      // Upstream's `status: 1` is not mirrored back: it is 1 on every reply
      // that does not throw, so a flow could never branch on it.
      expect(
        await h.action("sendNotification", { message: "disk full" }),
      ).toEqual({ request: "req-1" });

      expect(sent()).toEqual({
        token: TOKEN,
        user: USER,
        message: "disk full",
      });
      expect(h.findings()).toEqual([]);
    });

    it("maps every optional param onto its Pushover name", async () => {
      h.http.post(MESSAGES, { status: 1, request: "req-2" });

      await h.action("sendNotification", {
        message: "build failed",
        title: "CI",
        priority: 1,
        url: "https://ci.example/run/7",
        urlTitle: "Open the run",
        sound: "siren",
        device: "phone",
        html: true,
      });

      expect(sent()).toEqual({
        token: TOKEN,
        user: USER,
        message: "build failed",
        title: "CI",
        priority: 1,
        url: "https://ci.example/run/7",
        // lowerCamelCase at the flow author's edge, snake_case on the wire.
        url_title: "Open the run",
        sound: "siren",
        device: "phone",
        // Pushover reads flags as 1/0, never as a JSON boolean.
        html: 1,
      });
    });

    it("sends monospace as a flag, and omits it when false", async () => {
      h.http.post(MESSAGES, { status: 1, request: "req-3" });

      await h.action("sendNotification", {
        message: "stack trace",
        monospace: true,
      });
      expect(sent().monospace).toBe(1);

      await h.action("sendNotification", {
        message: "stack trace",
        monospace: false,
      });
      expect(sent(1)).not.toHaveProperty("monospace");
    });

    it("refuses html and monospace together, before reaching Pushover", async () => {
      h.http.post(MESSAGES, { status: 1, request: "never" });

      await expect(
        h.action("sendNotification", {
          message: "x",
          html: true,
          monospace: true,
        }),
      ).rejects.toThrow(/html and monospace/);

      expect(h.http.requests).toHaveLength(0);
    });

    it("rejects a priority outside the non-emergency range", async () => {
      // Emergency is priority 2 and needs retry/expire, so it has its own
      // action rather than a value a flow author can reach from here.
      await expect(
        h.action("sendNotification", { message: "x", priority: 2 }),
      ).rejects.toThrow();
    });
  });

  describe("sendEmergencyNotification", () => {
    it("sends priority 2 with retry and expire, and returns the receipt", async () => {
      h.http.post(MESSAGES, {
        status: 1,
        request: "req-4",
        receipt: "rcpt-4",
      });

      expect(
        await h.action("sendEmergencyNotification", {
          message: "pager",
          retry: 60,
          expire: 1800,
          title: "PROD",
        }),
      ).toEqual({ request: "req-4", receipt: "rcpt-4" });

      expect(sent()).toEqual({
        token: TOKEN,
        user: USER,
        message: "pager",
        title: "PROD",
        priority: 2,
        retry: 60,
        expire: 1800,
      });
    });

    it("rejects a retry under 30s and an expire over 10800s", async () => {
      await expect(
        h.action("sendEmergencyNotification", {
          message: "x",
          retry: 10,
          expire: 600,
        }),
      ).rejects.toThrow();

      // Pushover caps expire at 3 hours.
      await expect(
        h.action("sendEmergencyNotification", {
          message: "x",
          retry: 60,
          expire: 86400,
        }),
      ).rejects.toThrow();

      expect(h.http.requests).toHaveLength(0);
    });

    it("rejects an expire shorter than retry, which never resends", async () => {
      await expect(
        h.action("sendEmergencyNotification", {
          message: "x",
          retry: 600,
          expire: 60,
        }),
      ).rejects.toThrow(/expire must be at least as long as retry/);

      expect(h.http.requests).toHaveLength(0);
    });
  });

  describe("failures", () => {
    it("asserts badCredentials when Pushover rejects the user key", async () => {
      h.http.post(MESSAGES, {
        status: 400,
        json: {
          user: "invalid",
          errors: ["user identifier is invalid"],
          status: 0,
          request: "req-5",
        },
      });

      await expect(
        h.action("sendNotification", { message: "x" }),
      ).rejects.toThrow(/user identifier is invalid/);

      expect(h.findings()).toEqual([
        {
          slug: "badCredentials",
          key: "",
          severity: "error",
          text: expect.stringContaining("user identifier is invalid"),
          standing: true,
        },
      ]);
    });

    it("retracts badCredentials once a send succeeds again", async () => {
      h.http.post(MESSAGES, {
        status: 400,
        json: {
          token: "invalid",
          errors: ["application token is invalid"],
          status: 0,
        },
      });
      await expect(
        h.action("sendNotification", { message: "x" }),
      ).rejects.toThrow();
      expect(standing()).toEqual(["badCredentials"]);

      h.http.reset().post(MESSAGES, { status: 1, request: "req-6" });
      await h.action("sendNotification", { message: "x" });
      expect(standing()).toEqual([]);
    });

    it("throws on a non-credential 4xx without asserting a finding", async () => {
      h.http.post(MESSAGES, {
        status: 400,
        json: {
          errors: ["message cannot be blank"],
          status: 0,
          request: "req-7",
        },
      });

      await expect(
        h.action("sendNotification", { message: "x" }),
      ).rejects.toThrow(/message cannot be blank/);

      expect(h.findings()).toEqual([]);
    });

    it("leaves a standing finding alone on a transient 5xx", async () => {
      // A 500 says nothing about the credentials, so it must neither raise
      // the finding nor clear one an earlier 4xx raised.
      h.http.post(MESSAGES, {
        status: 400,
        json: { user: "invalid", errors: ["user identifier is invalid"] },
      });
      await expect(
        h.action("sendNotification", { message: "x" }),
      ).rejects.toThrow();
      expect(standing()).toEqual(["badCredentials"]);

      h.http.reset().post(MESSAGES, { status: 503, json: {} });
      await expect(
        h.action("sendNotification", { message: "x" }),
      ).rejects.toThrow(/upstream error \(HTTP 503\)/);

      expect(standing()).toEqual(["badCredentials"]);
    });

    it("throws a legible error when the reply is not JSON", async () => {
      h.http.post(MESSAGES, { status: 502, body: "<html>bad gateway</html>" });
      await expect(
        h.action("sendNotification", { message: "x" }),
      ).rejects.toThrow(/upstream error \(HTTP 502\)/);

      h.http.reset().post(MESSAGES, { status: 200, body: "not json" });
      await expect(
        h.action("sendNotification", { message: "x" }),
      ).rejects.toThrow(/non-JSON response/);
    });

    it("throws when Pushover answers 200 with a non-success status", async () => {
      h.http.post(MESSAGES, {
        status: 200,
        json: { status: 0, request: "req-8" },
      });
      await expect(
        h.action("sendNotification", { message: "x" }),
      ).rejects.toThrow(/HTTP 200/);
    });
  });
  describe("the push channel", () => {
    const question = {
      id: "att-1",
      address: CONTACT,
      urgency: "urgent" as const,
      message: "Inbrottslarmet har gått.",
      options: [{ key: "ack", label: "Bekräfta", digit: 1 }],
      render: { text: "Inbrottslarmet har gått.", speech: "Inbrottslarmet har gått." },
    };

    /** Delivers the question with a canned emergency reply. */
    async function deliverQuestion(overrides: Record<string, unknown> = {}) {
      h.http.post(MESSAGES, { status: 1, request: "req-9", receipt: RECEIPT });
      return h.deliver("push", { ...question, ...overrides });
    }

    /** Posts to receiptCallback the way Pushover does. */
    function acknowledge(receipt = RECEIPT, acknowledged = "1") {
      return h.webhook("receiptCallback", {
        method: "POST",
        url: CALLBACK,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          receipt,
          acknowledged,
          acknowledged_at: "1793090000",
          acknowledged_by: CONTACT,
          acknowledged_by_device: "iphone",
        }).toString(),
      });
    }

    it("sends a question to the contact's key at emergency priority, then reports reached", async () => {
      const deadline = new Date(Date.now() + 60 * 60_000).toISOString();
      await deliverQuestion({ deadline });

      const body = sent();
      expect(body).toMatchObject({
        token: TOKEN,
        user: CONTACT,
        message: "Inbrottslarmet har gått.",
        priority: 2,
        retry: 60,
        callback: CALLBACK,
      });
      expect(body.expire).toBeGreaterThan(3590);
      expect(body.expire).toBeLessThanOrEqual(3600);
      expect(h.reports()).toEqual([{ attemptId: "att-1", status: "reached" }]);
      expect(h.store.get(`receipt:${RECEIPT}`)).toEqual({ attemptId: "att-1", option: "ack" });
      expect(h.store.get("attempt:att-1")).toBe(RECEIPT);
    });

    it("caps expire at three hours and never goes under 30 seconds", async () => {
      await deliverQuestion({ deadline: new Date(Date.now() + 24 * 3600_000).toISOString() });
      expect(sent().expire).toBe(10800);

      await deliverQuestion({ deadline: new Date(Date.now() - 1000).toISOString() });
      expect(sent(1).expire).toBe(30);
    });

    it("reports the acknowledgement as the question's only answer", async () => {
      await deliverQuestion();
      expect(await acknowledge()).toEqual({ status: 200 });

      expect(h.reports()).toEqual([
        { attemptId: "att-1", status: "reached" },
        { attemptId: "att-1", status: "answered", option: "ack" },
      ]);
      expect([...h.store.keys()]).toEqual([]);
    });

    it("ignores a receipt it never issued, and a callback that is not an acknowledgement", async () => {
      await deliverQuestion();
      expect(await acknowledge("x".repeat(30))).toEqual({ status: 200 });
      expect(await acknowledge(RECEIPT, "0")).toEqual({ status: 200 });
      expect(h.reports()).toEqual([{ attemptId: "att-1", status: "reached" }]);
    });

    it("rejects a callback without a receipt, and one that is not a POST", async () => {
      expect(
        await h.webhook("receiptCallback", { method: "POST", url: CALLBACK, body: "acknowledged=1" }),
      ).toEqual({ status: 400 });
      expect(await h.webhook("receiptCallback", { method: "GET", url: CALLBACK })).toEqual({
        status: 405,
      });
    });

    it("sends a notification at high priority when urgent, normal otherwise, with its link", async () => {
      h.http.post(MESSAGES, { status: 1, request: "req-10" });
      const notification = {
        id: "n-1",
        kind: "notify" as const,
        mode: "notify" as const,
        address: CONTACT,
        message: "Larmet bekräftat.",
        options: [],
        render: { text: "Larmet bekräftat.", speech: "Larmet bekräftat." },
        deadline: null,
      };
      await h.deliver("push", { ...notification, urgency: "urgent", link: "https://ebba.example/runs/7" });
      expect(sent()).toEqual({
        token: TOKEN,
        user: CONTACT,
        message: "Larmet bekräftat.",
        priority: 1,
        url: "https://ebba.example/runs/7",
      });

      await h.deliver("push", { ...notification, urgency: "normal" });
      expect(sent(1)).toEqual({ token: TOKEN, user: CONTACT, message: "Larmet bekräftat.", priority: 0 });
      expect(h.reports()).toEqual([
        { attemptId: "n-1", status: "reached" },
        { attemptId: "n-1", status: "reached" },
      ]);
      expect([...h.store.keys()]).toEqual([]);
    });

    it("delivers a Send test as a normal notification", async () => {
      h.http.post(MESSAGES, { status: 1, request: "req-11" });
      await h.deliver("push", {
        id: "test-4f1a",
        kind: "notify",
        mode: "notify",
        urgency: "normal",
        address: CONTACT,
        message: "This is a test message from Ebba.",
        options: [],
        render: { text: "This is a test message from Ebba.", speech: "This is a test message from Ebba." },
        deadline: null,
      });
      expect(sent()).toMatchObject({ priority: 0, message: "This is a test message from Ebba." });
    });

    it("refuses a question when receiptCallback has no URL, before reaching Pushover", async () => {
      h.webhookUrls({ receiptCallback: null });
      await expect(h.deliver("push", question)).rejects.toThrow(/receiptCallback webhook has no URL/);
      expect(h.http.requests).toHaveLength(0);
    });

    it("fails the attempt, not the install, when Pushover rejects the contact's key", async () => {
      h.http.post(MESSAGES, {
        status: 400,
        json: { user: "invalid", errors: ["user identifier is not a valid user, group, or subscribed user key"], status: 0 },
      });
      const failure = h.deliver("push", question);
      await expect(failure).rejects.toThrow(/user identifier is not a valid user/);
      await expect(failure).rejects.not.toThrow(new RegExp(CONTACT));
      expect(standing()).toEqual([]);
      expect(h.reports()).toEqual([]);
    });

    it("raises badCredentials when Pushover rejects the application token", async () => {
      h.http.post(MESSAGES, {
        status: 400,
        json: { token: "invalid", errors: ["application token is invalid"], status: 0 },
      });
      await expect(h.deliver("push", question)).rejects.toThrow(/application token is invalid/);
      expect(standing()).toEqual(["badCredentials"]);
    });

    describe("link mode", () => {
      const PAGE = "https://ebba.example/q/Zm9vYmFyYmF6cXV4";
      const linkQuestion = {
        id: "att-5",
        kind: "ask" as const,
        mode: "link" as const,
        urgency: "urgent" as const,
        address: CONTACT,
        message: "Kommer du hem till middag?",
        options: [
          { key: "yes", label: "Ja", digit: 1 },
          { key: "no", label: "Nej", digit: 2 },
        ],
        render: {
          text: `Kommer du hem till middag? Svara här: ${PAGE}`,
          speech: "Kommer du hem till middag?",
        },
        link: PAGE,
      };

      it("sends a several-option question at normal priority with its page as the link", async () => {
        h.http.post(MESSAGES, { status: 1, request: "req-20" });
        await h.deliver("push", linkQuestion);

        expect(sent()).toEqual({
          token: TOKEN,
          user: CONTACT,
          message: `Kommer du hem till middag? Svara här: ${PAGE}`,
          priority: 0,
          url: PAGE,
          url_title: "Answer",
        });
        expect(h.reports()).toEqual([{ attemptId: "att-5", status: "reached" }]);
        // Nothing to acknowledge and nothing to cancel: the page answers.
        expect([...h.store.keys()]).toEqual([]);
      });

      it("titles the link in the install's language", async () => {
        h.config({ language: "sv" });
        h.http.post(MESSAGES, { status: 1, request: "req-21" });
        await h.deliver("push", linkQuestion);
        expect(sent()).toMatchObject({ url_title: "Svara" });
      });

      it("needs no receiptCallback URL", async () => {
        h.webhookUrls({ receiptCallback: null });
        h.http.post(MESSAGES, { status: 1, request: "req-22" });
        await h.deliver("push", linkQuestion);
        expect(h.reports()).toEqual([{ attemptId: "att-5", status: "reached" }]);
      });

      it("refuses a link-mode question that has no link, before reaching Pushover", async () => {
        await expect(h.deliver("push", { ...linkQuestion, link: null })).rejects.toThrow(
          /without its page's link/,
        );
        expect(h.http.requests).toHaveLength(0);
      });

      it("withdraws nothing: a link-mode push has no receipt", async () => {
        h.http.post(MESSAGES, { status: 1, request: "req-23" });
        await h.deliver("push", linkQuestion);
        await h.withdraw("push", linkQuestion);
        expect(h.http.requests).toHaveLength(1);
      });
    });

    it("refuses a mode a push cannot carry", async () => {
      await expect(h.deliver("push", { ...question, mode: "keypad" })).rejects.toThrow(
        /not by keypad/,
      );
    });

    describe("withdraw", () => {
      it("cancels an emergency push's retries", async () => {
        await deliverQuestion();
        h.http.post(CANCEL, { status: 1, request: "req-12" });
        await h.withdraw("push", question);

        expect(h.http.requests[1].url).toBe(CANCEL);
        expect(sent(1)).toEqual({ token: TOKEN });
        expect([...h.store.keys()]).toEqual([]);
      });

      it("is quiet when the receipt has nothing left to cancel", async () => {
        await deliverQuestion();
        h.http.post(CANCEL, { status: 400, json: { status: 0, errors: ["receipt not found"] } });
        await h.withdraw("push", question);
        expect(h.logs().filter((l) => l.level === "warn" || l.level === "error")).toEqual([]);
      });

      it("does nothing for an ordinary push", async () => {
        await h.withdraw("push", { ...question, id: "n-2", kind: "notify", mode: "notify", options: [] });
        expect(h.http.requests).toHaveLength(0);
      });
    });
  });
});
