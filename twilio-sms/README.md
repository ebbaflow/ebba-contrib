# twilio-sms

Sends and receives SMS through [Twilio](https://www.twilio.com). A flow calls
`sendSms` to send a text. Twilio POSTs each incoming text to a webhook, which
checks the request signature and emits one `smsReceived` event per text.

It also offers the `sms` channel, so a person's mobile number can be a contact
in Ebba: a flow's `ask` and `notify` reach them by text, and they answer a
question by replying or on the page the text links to (see
[Channel: `sms`](#channel-sms)).

One install owns **one Twilio number**. Add a second install for a second
number. Each install sees only its own number's messages.

An [Ebba](https://github.com/ebbaflow/ebba) integration.

## Before you install

You need a Twilio account and an SMS-capable Twilio number. Buy or port one in
the [Twilio Console](https://console.twilio.com/) under **Phone Numbers**.
Questions on the `sms` channel also need Ebba's public URL (**Settings → Public
URL**), so that Twilio can reach the install's webhooks.

## Install

Pick `twilio-sms` under **Integrations → Install**. To install it by URL
instead, copy the `url`, `ref` and `path` of its entry in
[`registry.json`](https://github.com/ebbaflow/ebba-registry/blob/main/registry.json).

Set `accountSid`, `authToken` and `fromNumber`, and `sendSms` works at once.
Then point the number's incoming-message webhook at the install's `inboundSms`
URL (see [`inboundSms`](#inboundsms)). Incoming texts, and replies to questions,
arrive once Twilio has that URL.

## Config

| Slot         | Type   | Required | Meaning                                                                                                                 |
| ------------ | ------ | -------- | ----------------------------------------------------------------------------------------------------------------------- |
| `accountSid` | string | yes      | The Account SID of the Twilio account, `AC…`. It is on the [Console dashboard](https://console.twilio.com/).            |
| `authToken`  | string | yes      | The Auth Token of the Twilio account, on the same dashboard. See [What the Auth Token does](#what-the-auth-token-does). |
| `fromNumber` | string | yes      | The Twilio number texts are sent from, in E.164 format, for example `+15005550006`. Incoming texts arrive at it too.    |

`accountSid` and `authToken` are stored as credentials. Everything else is
ordinary config.

### What the Auth Token does

The Auth Token does two jobs, so a wrong one breaks the integration in two ways:

- It authenticates calls to Twilio's REST API. When Twilio rejects it, the
  `badCredentials` finding is raised and `sendSms` throws.
- Twilio signs its webhook requests with it. With a wrong token every signature
  check fails, so incoming texts get a `403` and emit nothing. A flow sees no
  texts at all.

After you rotate the Auth Token in the Twilio Console, paste the new one into
this install's `authToken` slot. Sending and the signature checks work again as
soon as the stored token matches Twilio's.

## Actions

### `sendSms(params)`

Sends one SMS from `fromNumber` to `to`.

```ts
const { sid, status } = await step.run('text', () =>
  targets.twilioSms.sendSms({
    to: '+15005550001',
    body: 'Tvättmaskinen är klar.',
  }),
);
```

| Param  | Type   | Required | Meaning                                                                      |
| ------ | ------ | -------- | ---------------------------------------------------------------------------- |
| `to`   | string | yes      | The recipient, in E.164 format, for example `+15005550001`. 7–16 characters. |
| `body` | string | yes      | The message text, 1–1600 characters. See [Long messages](#long-messages).    |

Returns:

| Field    | Type   | Meaning                                                                                            |
| -------- | ------ | -------------------------------------------------------------------------------------------------- |
| `sid`    | string | Twilio's Message SID, starting with `SM`. Use it to look the message up in the Console or the API. |
| `status` | string | The message's status **when Twilio accepted the call**, usually `queued` or `sending`.             |

`status` is the first status, not the last one. Twilio hands the message to a
carrier after it answers, so `queued` means accepted for delivery, not
delivered. `failed` comes back at once when Twilio rejects the message outright.
`sendSms` asks for no status callback, so a flow that needs to know the text was
delivered polls the Message SID against Twilio's API. Texts sent through the
`sms` channel do ask for one; see [`messageStatus`](#messagestatus).

The call times out after 30 seconds. Anything short of success throws:

| What happened                                                           | Result                                                             |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Twilio rejects the Account SID or Auth Token (HTTP 401/403, code 20003) | Raises the `badCredentials` finding, then throws.                  |
| The account is suspended (code 20005)                                   | Raises the `badCredentials` finding, then throws.                  |
| Any other 4xx, such as an invalid `to` or a blocked recipient           | Clears `badCredentials`, then throws with Twilio's own message.    |
| A 5xx from Twilio                                                       | Throws `upstream error (HTTP …)` and leaves the finding as it was. |
| A reply that is not JSON                                                | Throws and leaves the finding as it was.                           |

A throw fails the invocation, and the calling flow sees the error. The
integration makes one attempt; a flow that wants retries makes them itself.

### Long messages

Twilio splits a text longer than one SMS segment: 160 characters of GSM-7, or 70
if the text uses any character outside GSM-7, such as an emoji. Each segment is
billed separately. `body` stops at 1600 characters, the most Twilio accepts in
one message.

## Events

### `smsReceived`

Emitted once per incoming text that passes the signature check **and was not an
answer to a question**. Every text goes to Ebba first (see [Replies](#replies)).
A text that answered a question emits nothing, so a flow listening for texts
never acts on a reply of `1` as if it were a command.

```ts
{
  from: '+15005550001',
  to: '+15005550006',
  body: 'OK',
  messageSid: 'SM11111111111111111111111111111111',
  numMedia: 0,
}
```

| Field        | Type   | Meaning                                                          |
| ------------ | ------ | ---------------------------------------------------------------- |
| `from`       | string | The number that sent the text, in E.164 format.                  |
| `to`         | string | The Twilio number that received it: this install's `fromNumber`. |
| `body`       | string | The text. An empty string when the message carries only media.   |
| `messageSid` | string | Twilio's Message SID for the incoming text, starting with `SM`.  |
| `numMedia`   | number | The number of attachments. `0` for a plain SMS. See [MMS](#mms). |

### MMS

`numMedia` counts attachments, but the files stay with Twilio, which hosts them
behind `MediaUrl0`, `MediaUrl1` and so on. Fetching those URLs takes the account
credentials, so the event leaves them out. Read `numMedia > 0` as "this message
had pictures", and fetch them from Twilio yourself if a flow needs them.

## Channel: `sms`

The `sms` channel (_SMS_, kind `sms`, address `phone`, answers `text` and
`link`) lets a person's mobile number be a contact in Ebba. Add it under the
person's contacts as `twilio-sms:sms` with their number, in E.164 format, as the
address. **Send test** texts _"This is a test message from Ebba."_

Every delivery texts Ebba's rendered message from `fromNumber` as it is. Ebba
has already written the instructions into it, in the site language:

- **`text` mode**: `Kommer du hem till middag? Svara 1 för Ja eller 2 för Nej.`
  The person answers by replying.
- **`link` mode**: `Kommer du hem till middag? Svara här: https://…/q/…` The
  person answers on the question's page. Ebba uses this mode when the person
  already has a question waiting for a reply on this channel, so that a reply is
  never taken as the answer to the wrong question. It needs Ebba's public URL.
- **A notification** is the message as written.

Each text carries the [`messageStatus`](#messagestatus) webhook as its status
callback. `delivered` reports the attempt `reached`. `undelivered` or `failed`
fails it with that status as the reason, and Ebba tries the person's next
contact. The statuses in between (`queued`, `sent`, …) are ignored. Some
carriers never confirm delivery; the attempt then stays `delivering` until its
deadline, and a reply still answers it.

A question needs Ebba's public URL, because Twilio has to reach both webhooks.
Without one, the delivery fails before anything is sent. A notification is sent
anyway, without a status callback, and reported `reached` once Twilio accepts
it.

A text cannot be unsent, so the channel has no withdraw. When a question closes
elsewhere, a text already sent stays on the phone. A reply to it answers nothing
and arrives as an ordinary `smsReceived`.

When Twilio refuses a text, the attempt fails with Twilio's wording as the
reason, and `badCredentials` is raised or cleared as for `sendSms`. No error
names the contact's number.

The install's store keeps each channel text's attempt under `message:<sid>`, the
text's Message SID, until Twilio reports it delivered or failed.

### Replies

`inboundSms` hands every incoming text to Ebba with
`ctx.channels.reply({ channel: 'sms', address: From, text: Body })` before doing
anything else with it. Ebba finds the person whose `twilio-sms:sms` contact is
the sender's number and the question waiting for their reply. It matches the
text against the question's options by digit, key or label, ignoring case, or
through the site's LLM for a question that asks for it.

- **An answer** closes the question. Nothing is emitted, and Twilio gets an
  empty `<Response/>`.
- **Anything else** emits `smsReceived`. When the text was an unclear reply to a
  waiting question, Ebba sends the options back
  (`Svara 1 för Ja eller 2 för Nej.`) as a TwiML `<Message>`. It does this at
  most twice per delivery, so an auto-reply cannot start a loop.

A text from a number that is no one's contact answers nothing and emits
`smsReceived`.

## Webhooks

### `inboundSms`

The endpoint Twilio POSTs to when the number receives a text. Ebba gives each
install its own URL, ending in a secret token. Find it on the install's page and
paste it into the Twilio Console under **Phone Numbers → Manage → Active numbers
→ your number → Messaging → A message comes in**, as an HTTP **POST**.

The handler times out after 10 seconds. It answers bad input with a status code
instead of failing the invocation: `405` for a method other than POST, `403` for
a missing or wrong signature, and `400` for a request without `From`, `To` or
`MessageSid`.

The signature check passes only when Twilio and Ebba agree on the webhook URL. A
proxy in front of Ebba that rewrites the host or scheme makes every incoming
text fail with a `403`.

### `messageStatus`

Where Twilio reports the delivery status of each text the `sms` channel sends.
Every such text gives Twilio this webhook's URL as its `StatusCallback`, so
there is nothing to paste into the Console. It checks Twilio's signature against
the request URL and, when a proxy changed it, against the webhook's published
URL, and answers `403` to anything unsigned. A status for a Message SID the
channel did not send, such as one from `sendSms`, is ignored.

## Findings

| Finding          | Severity | Raised when                                                                                                                  | Cleared when                                                                                                                            |
| ---------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `badCredentials` | `error`  | On a send, Twilio rejects the Account SID or Auth Token (HTTP 401/403, code 20003) or the account is suspended (code 20005). | Twilio accepts a send, or refuses one with a 4xx about the message rather than the credentials, or 30 minutes after it was last raised. |

The finding's text carries the HTTP status and Twilio's error code. Only
`sendSms` and `sms` channel deliveries raise or clear it. A 5xx or a reply that
is not JSON leaves it as it was, because neither says anything about the
credentials. The inbound webhooks leave it alone too: a failed signature check
looks the same as an unsigned request from a stranger, and a stranger must not
be able to raise a finding on your install.

## Using it from a flow

Declare the install as a target, and add an integration trigger to react to
incoming texts:

```json
{
  "triggers": {
    "onText": {
      "type": "integration",
      "integration": { "name": "twilio-sms", "event": "smsReceived" }
    }
  },
  "targets": {
    "twilioSms": { "integration": "twilio-sms", "actions": ["sendSms"] }
  }
}
```

The event's payload is flattened onto `event`, so a handler reads `event.from`
and `event.body`. Most such flows recognize a command and answer by text:

```ts
import type { Flow } from '../types/flow-env';

const TRUSTED = ['+46701234567'];

export default {
  triggers: {
    onText: async ({ event, step, targets, log, status }) => {
      if (!TRUSTED.includes(event.from)) return status.skip('unknown sender');

      // People text "STATUS", "status " and "Status".
      const command = event.body.trim().toLowerCase();
      if (command !== 'status')
        return status.skip(`unknown command: ${command}`);

      const { sid } = await step.run('reply', () =>
        targets.twilioSms.sendSms({
          to: event.from,
          body: 'Allt är lugnt hemma.',
        }),
      );
      log('reply accepted', { sid });
      return status.ok('replied');
    },
  },
} satisfies Flow;
```

Two things to guard in a flow that replies:

- **Anyone who knows the number can text it.** The signature check proves the
  request came from Twilio, not who sent the text. Check `from` against numbers
  you trust before acting on a command.
- **Reply selectively.** A reply that triggers another reply is a loop, and
  Twilio bills every segment.

## Upstream API

Twilio's REST API, version `2010-04-01`, the account's `Messages.json` resource.
Calls use HTTP Basic auth, with the Account SID as user and the Auth Token as
password, and a form-encoded body. Incoming texts and status callbacks use
Twilio's messaging webhooks, checked with the `twilio` package's
`validateRequest`. Twilio charges per segment sent; see Twilio's pricing for
your number and destinations.

## Development

```bash
npm install
npm test          # verify-types, typecheck, lint and the test suite
npm run deploy    # upload the working copy to your Ebba instance
```

`npm run deploy` sends the working copy to the instance named by `--url`, then
`$EBBA_URL`, then the `target` in `.ebba/state.json`. It authenticates with
`$EBBA_TOKEN`, an API key with the `write` scope. The CLI keeps `.ebba/` beside
`package.json`, and git ignores it.

The test suite mocks Twilio's API and signs its own webhook requests with the
`twilio` package's `getExpectedTwilioSignature`, so it runs offline and
exercises the real signature check.

`manifest.json` is the contract: after you change it, run `npm run types` and
commit the regenerated `types/`. See `AGENTS.md`.
