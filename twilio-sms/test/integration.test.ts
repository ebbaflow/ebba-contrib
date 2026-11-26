import { beforeEach, describe, expect, it } from 'vitest';
import { harness } from '@ebbaflow/testkit';
import { getExpectedTwilioSignature } from 'twilio';

import manifest from '../manifest.json';
import integration from '../src/integration';

const h = harness({ manifest, integration });

const ACCOUNT_SID = 'AC' + 'a'.repeat(32);
const AUTH_TOKEN = 'b'.repeat(32);
const FROM_NUMBER = '+15005550006';
const MESSAGES_URL = `https://api.twilio.com/2010-04-01/Accounts/${ACCOUNT_SID}/Messages.json`;
const WEBHOOK_URL = 'https://ebba.example/webhooks/7kQ2mXv9pL4rT8wZ3nB6yC';
const STATUS_URL = 'https://ebba.example/webhooks/3hD8sKq1wE6rT0yU5iO9pA';
const CONTACT = '+46701234567';
const TWIML_EMPTY = '<?xml version="1.0" encoding="UTF-8"?><Response/>';

// Without a reset, mocked routes, the store, findings, emitted events and logs
// carry over from one `it` to the next.
beforeEach(() => {
  h.reset();
  h.credentials({ accountSid: ACCOUNT_SID, authToken: AUTH_TOKEN });
  h.config({ fromNumber: FROM_NUMBER });
  // Kept across reset(), so each test starts from both URLs set.
  h.webhookUrls({ inboundSms: WEBHOOK_URL, messageStatus: STATUS_URL });
});

/** The form-decoded body of the nth request a handler made. */
function sent(n = 0): Record<string, string> {
  return Object.fromEntries(
    new URLSearchParams(String(h.http.requests[n].body))
  );
}

/** The slugs still standing — a retracted instance stays in h.findings(). */
function standing(): string[] {
  return h
    .findings()
    .filter((f) => f.standing)
    .map((f) => f.slug);
}

/** A valid X-Twilio-Signature for the given url + form params. */
function sign(url: string, params: Record<string, string>): string {
  return getExpectedTwilioSignature(AUTH_TOKEN, url, params);
}

/** A realistic inbound-SMS form body, overridable per test. */
function inboundParams(overrides: Record<string, string> = {}) {
  return {
    From: '+15005550001',
    To: FROM_NUMBER,
    Body: 'hello',
    MessageSid: 'SM' + '1'.repeat(32),
    NumMedia: '0',
    ...overrides,
  };
}

/** `inboundParams` with one field dropped, for the "missing field" tests. */
function inboundParamsWithout(key: string): Record<string, string> {
  const params = inboundParams();
  return Object.fromEntries(
    Object.entries(params).filter(([k]) => k !== key)
  );
}

describe('twilio-sms', () => {
  it('conforms to its manifest', () => {
    expect(h.conformance()).toEqual([]);
  });

  describe('sendSms', () => {
    it('posts to the Messages resource with Basic auth and returns sid/status', async () => {
      h.http.post(MESSAGES_URL, { sid: 'SM123', status: 'queued' });

      expect(
        await h.action('sendSms', { to: '+15005550001', body: 'hi there' })
      ).toEqual({ sid: 'SM123', status: 'queued' });

      expect(sent()).toEqual({
        From: FROM_NUMBER,
        To: '+15005550001',
        Body: 'hi there',
      });

      const req = h.http.requests[0];
      expect(req.headers).toMatchObject({
        authorization: `Basic ${btoa(`${ACCOUNT_SID}:${AUTH_TOKEN}`)}`,
        'content-type': 'application/x-www-form-urlencoded',
      });
      expect(h.findings()).toEqual([]);
    });

    it('form-encodes a leading + in the recipient number', async () => {
      h.http.post(MESSAGES_URL, { sid: 'SM124', status: 'queued' });
      await h.action('sendSms', { to: '+15005550001', body: 'hi' });

      // A literal '+' in a form body means space unless escaped as %2B.
      expect(String(h.http.requests[0].body)).toContain('To=%2B15005550001');
    });

    it('asserts badCredentials on a 401 and includes the code in the message', async () => {
      h.http.post(MESSAGES_URL, {
        status: 401,
        json: { code: 20003, message: 'Authentication Error' },
      });

      await expect(
        h.action('sendSms', { to: '+15005550001', body: 'hi' })
      ).rejects.toThrow(/Authentication Error/);

      expect(h.findings()).toEqual([
        {
          slug: 'badCredentials',
          key: '',
          severity: 'error',
          text: expect.stringContaining('HTTP 401'),
          standing: true,
        },
      ]);
    });

    it('asserts badCredentials on a suspended-account error code even without a 401/403', async () => {
      h.http.post(MESSAGES_URL, {
        status: 400,
        json: { code: 20005, message: 'Account suspended' },
      });

      await expect(
        h.action('sendSms', { to: '+15005550001', body: 'hi' })
      ).rejects.toThrow();

      expect(standing()).toEqual(['badCredentials']);
    });

    it('retracts badCredentials once a send succeeds again', async () => {
      h.http.post(MESSAGES_URL, {
        status: 401,
        json: { code: 20003, message: 'Authentication Error' },
      });
      await expect(
        h.action('sendSms', { to: '+15005550001', body: 'hi' })
      ).rejects.toThrow();
      expect(standing()).toEqual(['badCredentials']);

      h.http.reset().post(MESSAGES_URL, { sid: 'SM125', status: 'queued' });
      await h.action('sendSms', { to: '+15005550001', body: 'hi' });
      expect(standing()).toEqual([]);
    });

    it('throws on a non-credential 4xx without asserting a finding', async () => {
      h.http.post(MESSAGES_URL, {
        status: 400,
        json: { code: 21211, message: "The 'To' number is not valid" },
      });

      await expect(
        h.action('sendSms', { to: '+15005550001', body: 'hi' })
      ).rejects.toThrow(/not valid/);

      expect(h.findings()).toEqual([]);
    });

    it('leaves a standing finding alone on a transient 5xx', async () => {
      // A 5xx says nothing about the credentials, so it must neither raise the
      // finding nor clear one an earlier 401 raised.
      h.http.post(MESSAGES_URL, {
        status: 401,
        json: { code: 20003, message: 'Authentication Error' },
      });
      await expect(
        h.action('sendSms', { to: '+15005550001', body: 'hi' })
      ).rejects.toThrow();
      expect(standing()).toEqual(['badCredentials']);

      h.http.reset().post(MESSAGES_URL, { status: 503, json: {} });
      await expect(
        h.action('sendSms', { to: '+15005550001', body: 'hi' })
      ).rejects.toThrow(/upstream error \(HTTP 503\)/);

      expect(standing()).toEqual(['badCredentials']);
    });

    it('throws a legible error when the reply is not JSON', async () => {
      h.http.post(MESSAGES_URL, { status: 502, body: '<html>bad gateway</html>' });
      await expect(
        h.action('sendSms', { to: '+15005550001', body: 'hi' })
      ).rejects.toThrow(/upstream error \(HTTP 502\)/);

      h.http.reset().post(MESSAGES_URL, { status: 200, body: 'not json' });
      await expect(
        h.action('sendSms', { to: '+15005550001', body: 'hi' })
      ).rejects.toThrow(/non-JSON response/);

      // A non-JSON 2xx says nothing about the credentials either way.
      expect(h.findings()).toEqual([]);
    });
  });

  describe('inboundSms', () => {
    it('accepts a valid signature, emits smsReceived and returns empty TwiML', async () => {
      const params = inboundParams();
      const sig = sign(WEBHOOK_URL, params);

      const res = await h.webhook('inboundSms', {
        method: 'POST',
        url: WEBHOOK_URL,
        headers: { 'x-twilio-signature': sig },
        body: new URLSearchParams(params).toString(),
      });

      expect(res).toEqual({
        status: 200,
        headers: { 'content-type': 'text/xml; charset=utf-8' },
        body: '<?xml version="1.0" encoding="UTF-8"?><Response/>',
      });

      expect(h.emitted()).toEqual([
        {
          event: 'smsReceived',
          payload: {
            from: params.From,
            to: params.To,
            body: params.Body,
            messageSid: params.MessageSid,
            numMedia: 0,
          },
        },
      ]);
    });

    it('parses a positive NumMedia count', async () => {
      const params = inboundParams({ NumMedia: '2' });
      const sig = sign(WEBHOOK_URL, params);

      await h.webhook('inboundSms', {
        method: 'POST',
        url: WEBHOOK_URL,
        headers: { 'x-twilio-signature': sig },
        body: new URLSearchParams(params).toString(),
      });

      expect(h.emitted()[0].payload).toMatchObject({ numMedia: 2 });
    });

    it('rejects a missing signature header with 403 and does not emit', async () => {
      const params = inboundParams();

      const res = await h.webhook('inboundSms', {
        method: 'POST',
        url: WEBHOOK_URL,
        body: new URLSearchParams(params).toString(),
      });

      expect(res).toEqual({ status: 403 });
      expect(h.emitted()).toEqual([]);
    });

    it('rejects a wrong signature with 403 and does not emit', async () => {
      const params = inboundParams();

      const res = await h.webhook('inboundSms', {
        method: 'POST',
        url: WEBHOOK_URL,
        headers: { 'x-twilio-signature': 'not-the-real-signature' },
        body: new URLSearchParams(params).toString(),
      });

      expect(res).toEqual({ status: 403 });
      expect(h.emitted()).toEqual([]);
    });

    it('rejects a signature computed for a different URL', async () => {
      const params = inboundParams();
      // Signed for a different webhook's URL — must not validate here.
      const sig = sign('https://ebba.example/webhooks/5hJ1dF0sG8aK2qW7eR4uYt', params);

      const res = await h.webhook('inboundSms', {
        method: 'POST',
        url: WEBHOOK_URL,
        headers: { 'x-twilio-signature': sig },
        body: new URLSearchParams(params).toString(),
      });

      expect(res).toEqual({ status: 403 });
      expect(h.emitted()).toEqual([]);
    });

    it('returns 400 for a well-signed request missing a required field', async () => {
      const rest = inboundParamsWithout('MessageSid');
      const sig = sign(WEBHOOK_URL, rest);

      const res = await h.webhook('inboundSms', {
        method: 'POST',
        url: WEBHOOK_URL,
        headers: { 'x-twilio-signature': sig },
        body: new URLSearchParams(rest).toString(),
      });

      expect(res).toEqual({ status: 400 });
      expect(h.emitted()).toEqual([]);
    });

    it('defaults numMedia to 0 when NumMedia is absent or non-numeric', async () => {
      const rest = inboundParamsWithout('NumMedia');
      const sig = sign(WEBHOOK_URL, rest);

      await h.webhook('inboundSms', {
        method: 'POST',
        url: WEBHOOK_URL,
        headers: { 'x-twilio-signature': sig },
        body: new URLSearchParams(rest).toString(),
      });

      expect(h.emitted()[0].payload).toMatchObject({ numMedia: 0 });
    });

    it('rejects a non-POST request without touching the signature check', async () => {
      const res = await h.webhook('inboundSms', {
        method: 'GET',
        url: WEBHOOK_URL,
      });

      expect(res).toEqual({ status: 405 });
      expect(h.emitted()).toEqual([]);
    });
  });

  describe('inboundSms and questions', () => {
    /** Posts a signed inbound text, the way Twilio does. */
    function text(overrides: Record<string, string> = {}) {
      const params = inboundParams(overrides);
      return h.webhook('inboundSms', {
        method: 'POST',
        url: WEBHOOK_URL,
        headers: { 'x-twilio-signature': sign(WEBHOOK_URL, params) },
        body: new URLSearchParams(params).toString(),
      });
    }

    it('hands every text to Ebba as a possible reply on the sms channel', async () => {
      await text({ From: CONTACT, Body: ' 1 ' });
      expect(h.replies()).toEqual([{ channel: 'sms', address: CONTACT, text: ' 1 ' }]);
    });

    it('emits nothing for a text that answered a question', async () => {
      h.replyAnswer({ matched: true, reply: null });

      const res = await text({ From: CONTACT, Body: '1' });

      expect(res).toEqual({
        status: 200,
        headers: { 'content-type': 'text/xml; charset=utf-8' },
        body: TWIML_EMPTY,
      });
      expect(h.emitted()).toEqual([]);
    });

    it('emits smsReceived for an unclear reply and sends Ebba\'s reply back in TwiML', async () => {
      h.replyAnswer({ matched: false, reply: 'Reply 1 for Yes or 2 for No.' });

      const res = await text({ From: CONTACT, Body: 'maybe' });

      expect(res).toEqual({
        status: 200,
        headers: { 'content-type': 'text/xml; charset=utf-8' },
        body: '<?xml version="1.0" encoding="UTF-8"?><Response><Message>Reply 1 for Yes or 2 for No.</Message></Response>',
      });
      expect(h.emitted()).toEqual([
        {
          event: 'smsReceived',
          payload: expect.objectContaining({ from: CONTACT, body: 'maybe' }),
        },
      ]);
    });

    it('escapes the reply into the TwiML', async () => {
      h.replyAnswer({ matched: false, reply: 'Svara 1 för "Ja" & <2> för Nej.' });

      const res = await text();

      expect(res).toMatchObject({
        body: '<?xml version="1.0" encoding="UTF-8"?><Response><Message>Svara 1 för &quot;Ja&quot; &amp; &lt;2&gt; för Nej.</Message></Response>',
      });
    });

    it('hands Ebba nothing from a request Twilio did not sign', async () => {
      const params = inboundParams();
      await h.webhook('inboundSms', {
        method: 'POST',
        url: WEBHOOK_URL,
        headers: { 'x-twilio-signature': 'forged' },
        body: new URLSearchParams(params).toString(),
      });
      expect(h.replies()).toEqual([]);
    });
  });

  describe('the sms channel', () => {
    const question = {
      id: 'att-1',
      kind: 'ask' as const,
      mode: 'text' as const,
      address: CONTACT,
      message: 'Kommer du hem till middag?',
      options: [
        { key: 'yes', label: 'Ja', digit: 1 },
        { key: 'no', label: 'Nej', digit: 2 },
      ],
      render: {
        text: 'Kommer du hem till middag? Svara 1 för Ja eller 2 för Nej.',
        speech: 'Kommer du hem till middag?',
      },
    };

    /** Delivers with Twilio accepting the message as `sid`. */
    function deliver(overrides: Record<string, unknown> = {}, sid = 'SM' + 'c'.repeat(32)) {
      h.http.post(MESSAGES_URL, { sid, status: 'queued' });
      return h.deliver('sms', { ...question, ...overrides });
    }

    /** Posts a signed status callback, the way Twilio does. */
    function status(MessageStatus: string, MessageSid = 'SM' + 'c'.repeat(32), url = STATUS_URL) {
      const params = { MessageSid, MessageStatus, AccountSid: ACCOUNT_SID };
      return h.webhook('messageStatus', {
        method: 'POST',
        url,
        headers: { 'x-twilio-signature': sign(url, params) },
        body: new URLSearchParams(params).toString(),
      });
    }

    it('texts the rendered question with messageStatus as the status callback', async () => {
      await deliver();

      expect(sent()).toEqual({
        From: FROM_NUMBER,
        To: CONTACT,
        Body: 'Kommer du hem till middag? Svara 1 för Ja eller 2 för Nej.',
        StatusCallback: STATUS_URL,
      });
      expect(h.store.get('message:SM' + 'c'.repeat(32))).toBe('att-1');
      // Accepted is not delivered: reached waits for the callback.
      expect(h.reports()).toEqual([]);
    });

    it('texts a link-mode question as rendered, link and all', async () => {
      const rendered = 'Kommer du hem till middag? Svara här: https://ebba.example/q/abc';
      await deliver({ mode: 'link', link: 'https://ebba.example/q/abc', render: { text: rendered, speech: '' } });
      expect(sent().Body).toBe(rendered);
    });

    it('reports reached when Twilio says the text was delivered', async () => {
      await deliver();
      expect(await status('sent')).toEqual({ status: 204 });
      expect(h.reports()).toEqual([]);

      expect(await status('delivered')).toEqual({ status: 204 });
      expect(h.reports()).toEqual([{ attemptId: 'att-1', status: 'reached' }]);
      expect([...h.store.keys()]).toEqual([]);
    });

    it('reports failed, with the status as the reason, on undelivered and failed', async () => {
      await deliver();
      await status('undelivered');
      h.http.reset();
      await deliver({ id: 'att-2' }, 'SM' + 'd'.repeat(32));
      await status('failed', 'SM' + 'd'.repeat(32));

      expect(h.reports()).toEqual([
        { attemptId: 'att-1', status: 'failed', reason: 'undelivered' },
        { attemptId: 'att-2', status: 'failed', reason: 'failed' },
      ]);
    });

    it('ignores a status for a message it did not send through the channel', async () => {
      expect(await status('delivered', 'SM' + 'e'.repeat(32))).toEqual({ status: 204 });
      expect(h.reports()).toEqual([]);
    });

    it('accepts a callback signed for the published URL when the request URL differs', async () => {
      await deliver();
      const params = { MessageSid: 'SM' + 'c'.repeat(32), MessageStatus: 'delivered' };
      const res = await h.webhook('messageStatus', {
        method: 'POST',
        url: 'http://ebba.internal:8080/webhooks/3hD8sKq1wE6rT0yU5iO9pA',
        headers: { 'x-twilio-signature': sign(STATUS_URL, params) },
        body: new URLSearchParams(params).toString(),
      });
      expect(res).toEqual({ status: 204 });
      expect(h.reports()).toEqual([{ attemptId: 'att-1', status: 'reached' }]);
    });

    it('rejects a status callback Twilio did not sign', async () => {
      await deliver();
      const res = await h.webhook('messageStatus', {
        method: 'POST',
        url: STATUS_URL,
        headers: { 'x-twilio-signature': 'forged' },
        body: new URLSearchParams({ MessageSid: 'SM' + 'c'.repeat(32), MessageStatus: 'delivered' }).toString(),
      });
      expect(res).toEqual({ status: 403 });
      expect(h.reports()).toEqual([]);
    });

    it('rejects a status callback that is not a POST, or lacks the sid or status', async () => {
      expect(await h.webhook('messageStatus', { method: 'GET', url: STATUS_URL })).toEqual({ status: 405 });
      const params = { MessageStatus: 'delivered' };
      expect(
        await h.webhook('messageStatus', {
          method: 'POST',
          url: STATUS_URL,
          headers: { 'x-twilio-signature': sign(STATUS_URL, params) },
          body: new URLSearchParams(params).toString(),
        })
      ).toEqual({ status: 400 });
    });

    it('throws on a Twilio refusal without naming the number', async () => {
      h.http.post(MESSAGES_URL, {
        status: 400,
        json: { code: 21211, message: "The 'To' number is not a valid phone number." },
      });
      const failure = h.deliver('sms', question);
      await expect(failure).rejects.toThrow(/not a valid phone number/);
      await expect(failure).rejects.not.toThrow(CONTACT);
      expect(h.store.size).toBe(0);
    });

    it('refuses an address that is not E.164 before reaching Twilio', async () => {
      await expect(h.deliver('sms', { ...question, address: '0701234567' })).rejects.toThrow(
        /not an E.164 phone number/
      );
      expect(h.http.requests).toHaveLength(0);
    });

    it('refuses a question when messageStatus has no URL, before reaching Twilio', async () => {
      h.webhookUrls({ messageStatus: null });
      await expect(h.deliver('sms', question)).rejects.toThrow(/messageStatus webhook has no URL/);
      expect(h.http.requests).toHaveLength(0);
    });

    it('sends a notification without a callback when there is no URL, and reports it reached', async () => {
      h.webhookUrls({ messageStatus: null });
      h.http.post(MESSAGES_URL, { sid: 'SM' + 'f'.repeat(32), status: 'queued' });
      await h.deliver('sms', {
        id: 'n-1',
        kind: 'notify',
        mode: 'notify',
        address: CONTACT,
        message: 'Larmet är av.',
        options: [],
        render: { text: 'Larmet är av.', speech: 'Larmet är av.' },
        deadline: null,
      });
      expect(sent()).toEqual({ From: FROM_NUMBER, To: CONTACT, Body: 'Larmet är av.' });
      expect(h.reports()).toEqual([{ attemptId: 'n-1', status: 'reached' }]);
    });

    it('refuses a mode a text cannot carry', async () => {
      await expect(h.deliver('sms', { ...question, mode: 'keypad' })).rejects.toThrow(
        /not by keypad/
      );
    });
  });
});
