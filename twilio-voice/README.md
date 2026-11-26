# twilio-voice

Places phone calls through [Twilio](https://www.twilio.com) that read a text
aloud with text-to-speech. It is meant for messages that must reach someone: a
call can ask the person to press a key to confirm they heard it, and Twilio's
reports on each call become events. A flow can then react when a call is
answered, acknowledged, completed or goes unanswered, and escalate when nobody
confirms.

It also offers the `call` channel, so a person's phone number can be a contact
in Ebba: a flow's `ask` rings the person and takes the answer on the keypad, and
Ebba does the escalation (see [Channel: `call`](#channel-call)).

One install owns **one Twilio number** to call from. Add a second install for a
second number.

An [Ebba](https://github.com/ebbaflow/ebba) integration.

## Before you install

On the Twilio side:

- **A voice-capable number.** Buy one under
  [Phone Numbers](https://console.twilio.com/us1/develop/phone-numbers/manage/incoming)
  and check that it lists Voice under capabilities. An SMS-only number cannot
  place calls.
- **Geo permissions for every country you call.** Twilio blocks outbound voice
  calls to countries that are not enabled under
  [Voice → Settings → Geo permissions](https://console.twilio.com/us1/develop/voice/settings/geo-permissions).
  Check your own country too.
- **An upgraded account.** A trial account can only call numbers verified on the
  account, and it plays a trial notice before the message.

On the Ebba side, set **Settings → Public URL** to an address Twilio can reach
from the internet. Calls work without it, but there are no call events, no
acknowledgment and no `call` channel (see [Call events](#call-events)).

## Install

Pick `twilio-voice` under **Integrations → Install**. To install it by URL
instead, copy the `url`, `ref` and `path` of its entry in
[`registry.json`](https://github.com/ebbaflow/ebba-registry/blob/main/registry.json).

Set `accountSid`, `authToken` and `fromNumber`, and activate. The `activated`
hook reads the Twilio account and its numbers without placing a call, and the
install page then shows a status line such as _"Ready to call from +15005550006,
spoken by Polly.Joanna-Neural (en-US), with call events."_ Anything else comes
with a finding that says what to fix (see [Findings](#findings)).

### Checking it works

After activating, place one call to your own phone with an `acknowledgePrompt`.
Then check the install's events for `callAnswered`, `callAcknowledged` and
`callCompleted`. If the call rings but no events arrive, check the webhook's
deliveries on the install's page (a `403` means a signature mismatch) and
Twilio's [Debugger](https://console.twilio.com/us1/monitor/logs/debugger) (error
11200 means Twilio could not reach the URL).

## Config

| Slot          | Type   | Required | Meaning                                                                                                                 |
| ------------- | ------ | -------- | ----------------------------------------------------------------------------------------------------------------------- |
| `accountSid`  | string | yes      | The Account SID of the Twilio account, `AC…`. It is on the [Console dashboard](https://console.twilio.com/).            |
| `authToken`   | string | yes      | The Auth Token of the Twilio account, on the same dashboard. See [What the Auth Token does](#what-the-auth-token-does). |
| `fromNumber`  | string | yes      | The voice-capable Twilio number calls come from, in E.164 format, for example +15005550006.                             |
| `language`    | string |          | Default spoken language as a locale code, for example `en-US` or `sv-SE`. Default `en-US`.                              |
| `voice`       | string |          | Default [text-to-speech voice](https://www.twilio.com/docs/voice/twiml/say/text-speech). Default `Polly.Joanna-Neural`. |
| `ringTimeout` | number |          | Seconds a `call` channel call rings before it counts as unanswered, a whole number from 5 to 600. Default `30`.         |
| `repeat`      | number |          | How many times a `call` channel call speaks the message, a whole number from 1 to 5. Default `2`.                       |

`accountSid` and `authToken` are stored as credentials. Everything else is
ordinary config. `ringTimeout` and `repeat` apply to the `call` channel only:
`callAndSay` takes its own `ringTimeoutSeconds` and `repeat`.

The `activated` hook runs on every activation and every config change. After
fixing something on the Twilio side, save the config again to re-run the check.

### What the Auth Token does

The Auth Token does two jobs, so a wrong one breaks the integration in two ways:

- It authenticates calls to Twilio's REST API. When Twilio rejects it, the
  `badCredentials` finding is raised and `callAndSay` throws.
- Twilio signs every request to the `callEvents` webhook with it. With a wrong
  token, every call event fails the signature check, gets a `403` and emits
  nothing.

After you rotate the Auth Token in the Twilio Console, paste the new one into
this install's `authToken` slot. Placing calls and the signature checks work
again as soon as the stored token matches Twilio's.

### Call events

Every call asks Twilio to post its progress to this install's `callEvents`
webhook. Ebba hands the integration that URL, so there is nothing to copy. It
needs Ebba's public URL (**Settings → Public URL**). Without one, `callAndSay`
calls go out without events, the `call` channel cannot deliver, and
`callEventsUnavailable` is raised. The `activated` hook cannot prove that Twilio
can reach the URL, so test it with one real call (see
[Checking it works](#checking-it-works)).

## Actions

### `callAndSay(params)`

Calls `to`. When the call is answered, it waits a beat, then reads `text`.

```ts
const { sid, eventsEnabled } = await targets.twilioVoice.callAndSay({
  to: '+15005550001',
  text: 'Frysen i källaren är tio grader varm.',
  language: 'sv-SE',
  voice: 'Polly.Elin-Neural',
  acknowledgePrompt: 'Tryck på valfri knapp för att bekräfta.',
  reference: 'freezer-alarm',
});
```

| Param                | Type    | Required | Meaning                                                                                                       |
| -------------------- | ------- | -------- | ------------------------------------------------------------------------------------------------------------- |
| `to`                 | string  | yes      | The number to call, in E.164 format, for example +15005550006.                                                |
| `text`               | string  | yes      | What to say, 1–1500 characters.                                                                               |
| `repeat`             | integer |          | How many times the text is spoken, 1–5. Default `2`, so a person who answers mid-sentence still hears it all. |
| `acknowledgePrompt`  | string  |          | Asks for a key press, up to 200 characters. See [Acknowledgment](#acknowledgment). Needs call events.         |
| `detectVoicemail`    | boolean |          | Turns on answering machine detection. See [Voicemail](#voicemail).                                            |
| `ringTimeoutSeconds` | integer |          | Seconds to ring before giving up as `no-answer`, 5–600. Twilio's default is 60.                               |
| `reference`          | string  |          | Your own label, up to 64 characters, echoed in every event about this call.                                   |
| `voice`              | string  |          | Overrides the install's voice for this call.                                                                  |
| `language`           | string  |          | Overrides the install's language for this call.                                                               |

Returns:

| Field           | Type    | Meaning                                                                                                |
| --------------- | ------- | ------------------------------------------------------------------------------------------------------ |
| `sid`           | string  | The call SID, `CA…`. Every event about the call carries it.                                            |
| `status`        | string  | The call's status when Twilio accepted it, usually `queued`.                                           |
| `eventsEnabled` | boolean | False when the `callEvents` webhook has no URL. No events follow in that case, so don't wait for them. |

The action returns once Twilio has accepted the call, without waiting for the
call itself. What happens next arrives as events.

The TwiML is inline in the request, so the spoken message never depends on Ebba
being reachable. Only the events and the acknowledgment do. Twilio caps inline
TwiML at 4000 characters, and `callAndSay` refuses a long text with a high
`repeat` that goes over it before anything is sent.

A `callEvents` webhook without a URL does not stop the call, because getting the
message out matters more than reporting on it. The call goes out without events,
`eventsEnabled` is false, and `callEventsUnavailable` is raised.

A throw fails the invocation, and nothing is retried:

| What happened                                                                                                    | Result                                                               |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `to` or the install's `fromNumber` is not E.164                                                                  | Throws before calling Twilio.                                        |
| The TwiML would be longer than 4000 characters                                                                   | Throws before calling Twilio.                                        |
| `acknowledgePrompt` is set and the `callEvents` webhook has no URL                                               | Throws before calling Twilio.                                        |
| Twilio rejects the Account SID or Auth Token (HTTP 401/403, code 20003) or the account is suspended (code 20005) | Raises `badCredentials`, then throws.                                |
| Twilio refuses the from number (code 21210 or 21212)                                                             | Raises `fromNumberNotVoiceCapable`, then throws.                     |
| Geo permissions block the destination (code 21215), or a trial account calls an unverified number (code 21219)   | Raises `destinationNotPermitted` for that number, then throws.       |
| Any other 4xx (an invalid number, for example)                                                                   | Throws with Twilio's message.                                        |
| 5xx from Twilio                                                                                                  | Throws `upstream error (HTTP …)` and leaves every finding as it was. |

### `getCallStatus({ callSid })`

Looks a call up by its SID. Use it to poll when call events are not set up.

| Param     | Type   | Required | Meaning                                                         |
| --------- | ------ | -------- | --------------------------------------------------------------- |
| `callSid` | string | yes      | The call SID `callAndSay` returned, `CA` and 32 hex characters. |

Returns:

| Field             | Type   | Meaning                                                                                                                                  |
| ----------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `sid`             | string | The call SID.                                                                                                                            |
| `status`          | string | Twilio's current status: `queued`, `initiated`, `ringing`, `in-progress`, `completed`, `busy`, `failed`, `no-answer` or `canceled`.      |
| `durationSeconds` | number | Seconds the call lasted after it was answered. `0` while it is still ringing or in progress.                                             |
| `answeredBy`      | string | `human`, `machine`, `fax` or `unknown` when the call used `detectVoicemail`. `notChecked` when it did not, or before detection finishes. |
| `to`              | string | The number that was called.                                                                                                              |
| `from`            | string | The Twilio number the call was placed from.                                                                                              |

A SID that is not `CA` and 32 hex characters throws before calling Twilio.
Credential refusals raise `badCredentials` as they do for `callAndSay`, and any
other refusal throws with Twilio's message.

## Events

Every event carries these fields. A call placed with call events ends in
**exactly one** of `callCompleted` or `callUnanswered`.

| Field       | Type   | Meaning                                                                                                                       |
| ----------- | ------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `callSid`   | string | The call SID, as `callAndSay` returned it.                                                                                    |
| `to`        | string | The number that was called, in E.164 format.                                                                                  |
| `from`      | string | The Twilio number the call was placed from.                                                                                   |
| `reference` | string | The `reference` passed to `callAndSay`, or an empty string when there was none. A `call` channel call carries its attempt id. |

### `callAnswered`

Emitted when the call is picked up, by a person **or a voicemail**, and the text
is about to be spoken. It carries only the common fields.

```ts
{
  callSid: 'CA0123456789abcdef0123456789abcdef',
  to: '+15005550001',
  from: '+15005550006',
  reference: 'freezer-alarm',
}
```

### `callAcknowledged`

Emitted when the person presses a key in answer to `acknowledgePrompt`, or
presses an answer's key on a `call` channel question. The call hangs up straight
after.

```ts
{
  callSid: 'CA0123456789abcdef0123456789abcdef',
  to: '+15005550001',
  from: '+15005550006',
  reference: 'freezer-alarm',
  digit: '5',
}
```

| Field   | Type   | Meaning                                        |
| ------- | ------ | ---------------------------------------------- |
| `digit` | string | The key that was pressed: `0`–`9`, `*` or `#`. |

### `callCompleted`

Emitted when an answered call ends.

```ts
{
  callSid: 'CA0123456789abcdef0123456789abcdef',
  to: '+15005550001',
  from: '+15005550006',
  reference: 'freezer-alarm',
  durationSeconds: 24,
  answeredBy: 'notChecked',
  acknowledgementRequested: true,
  acknowledged: false,
}
```

| Field                      | Type    | Meaning                                                                                                           |
| -------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------- |
| `durationSeconds`          | number  | Seconds the call lasted after it was answered.                                                                    |
| `answeredBy`               | string  | `human`, `machine`, `fax` or `unknown` with `detectVoicemail`, `notChecked` without. See [Voicemail](#voicemail). |
| `acknowledgementRequested` | boolean | Whether the call asked for a key press: `acknowledgePrompt` was set, or it was a `call` channel question.         |
| `acknowledged`             | boolean | Whether the person pressed a key.                                                                                 |

### `callUnanswered`

Emitted when the call ends without being answered.

```ts
{
  callSid: 'CA0123456789abcdef0123456789abcdef',
  to: '+15005550001',
  from: '+15005550006',
  reference: 'freezer-alarm',
  reason: 'no-answer',
}
```

| Field    | Type   | Meaning                                                                                                       |
| -------- | ------ | ------------------------------------------------------------------------------------------------------------- |
| `reason` | string | `no-answer` (it rang out), `busy` (also a declined call), `failed` (it could not be connected) or `canceled`. |

## Channel: `call`

The `call` channel (_Phone call_, kind `call`, address `phone`, answers
`keypad`) lets a person's phone be a contact in Ebba. Add it under the person's
contacts as `twilio-voice:call` with their number, in E.164 format, as the
address. **Send test** places a call that says _"This is a test message from
Ebba."_

A question is spoken in the install's `language` and `voice`, `repeat` times,
each time inside a one-digit keypad gather. The text is Ebba's rendering of the
question in the site language, which already says which key is which (_"… Press
1 for Confirm."_). The phone rings for `ringTimeout` seconds. The call reports
back to Ebba through `callEvents`:

| What happened                                          | Report                                              |
| ------------------------------------------------------ | --------------------------------------------------- |
| The call was answered                                  | `reached`                                           |
| The person pressed one of the answers' digits          | `answered` with the digit, then the call hangs up   |
| Another key (`0`, `*`, `#`, a digit past the answers)  | nothing; the message starts again                   |
| The call ended after being answered, with no answer    | `ended`                                             |
| It rang out, was busy, could not connect, was canceled | `failed`: `no-answer`, `busy`, `failed`, `canceled` |
| A voicemail or fax answered                            | `failed`: `voicemail`, then the call hangs up       |

A question's calls use Twilio's asynchronous answering machine detection, so a
voicemail fails over to the person's next contact at once instead of holding the
attempt until its deadline. Detection costs extra per call. A notification
(Ebba's `notify`, or **Send test**) is spoken without a gather and without
detection, so it never reports `voicemail` or `answered`.

When the question closes elsewhere (someone else answered, or the flow moved
on), Ebba withdraws the call: a queued or ringing call is canceled, and one in
progress is hung up. A call that is already over is left alone.

The channel needs call events, so a delivery fails with _"the callEvents webhook
has no URL"_ when Ebba has no public URL. The integration's own error messages
leave out the contact's number, because the error text becomes the attempt's
reason on the run page. Channel calls emit the same events as `callAndSay`
calls, with the attempt id as `reference`.

For each channel call, the install's store keeps the call SID under
`call:<attempt>` (for withdrawing it) and, for a question, the spoken TwiML
under `twiml:<attempt>` (to start again after a wrong key). Both are removed
when the call ends.

## Webhooks

### `callEvents`

The URL Twilio posts call progress and key presses to. Every request must carry
a valid `X-Twilio-Signature` made with the Auth Token, or it gets a `403` and
emits nothing. The signature covers the URL's query, which is where the
`reference` travels, so the reference cannot be forged either.

Twilio signs the URL it was given, which is the webhook's public URL. When a
proxy in front of Ebba rewrites the host or scheme, the handler also checks the
signature against the public URL, so the check still passes. A failed check is
logged and raises no finding, because a stranger can cause one too.

Between the key press and the call's end, the acknowledgment is kept in the
install's store under `ack:<call SID>`. The key is removed when `callCompleted`
is emitted.

## Schedules and hooks

| Surface     | When                                     | What it does                                                                                                                      |
| ----------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `activated` | Every activation and every config change | Reads the account and its numbers, checks that `callEvents` has a URL, then updates the status line and findings. Places no call. |

## Findings

| Finding                     | Severity | Raised when                                                                                                                         | Cleared when                                                                                       |
| --------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `badCredentials`            | `error`  | Twilio rejects the Account SID or Auth Token (HTTP 401/403, code 20003) or the account is suspended (code 20005).                   | The next activation check that reads the account, or a Twilio reply that gets past authentication. |
| `fromNumberNotVoiceCapable` | `error`  | At activation the number is missing from the account or has voice disabled, or Twilio refuses a call from it (code 21210 or 21212). | The next activation check that finds it voice-capable, or the next accepted call.                  |
| `destinationNotPermitted`   | `error`  | Twilio refuses to call a number because of geo permissions (code 21215) or a trial account (code 21219). One instance per number.   | The next accepted call to that number.                                                             |
| `callEventsUnavailable`     | `warn`   | The `callEvents` webhook has no URL: Ebba has no public URL, or no webhook is bound.                                                | The next activation or call that has a URL.                                                        |

## Acknowledgment

`callAnswered` does not prove that a person heard anything, because a voicemail
answers calls too. When a message matters, pass `acknowledgePrompt`, for example
_"Press any key to confirm."_ It is spoken after each repetition of the text,
followed by a few seconds to press a key. Any key pressed during the text or the
prompt acknowledges the message. The call then emits `callAcknowledged` and
hangs up, so the person does not sit through the remaining repetitions. Write
the prompt in the same language as the text.

## Voicemail

With `detectVoicemail: true`, Twilio's answering machine detection waits for a
voicemail greeting's beep before speaking, so the voicemail records the whole
message instead of talking over the greeting. `callCompleted.answeredBy` then
says who answered: `human`, `machine`, `fax` or `unknown`. Without detection it
is `notChecked`. The cost is a few seconds of silence before a person hears the
text, plus Twilio's charge for detection on each call.

## Using it from a flow

Declare the integration as a target, and its terminal events as triggers. This
flow also texts through [twilio-sms](../twilio-sms) when nobody confirms:

```json
{
  "targets": {
    "twilioVoice": { "integration": "twilio-voice", "actions": ["callAndSay"] },
    "twilioSms": { "integration": "twilio-sms", "actions": ["sendSms"] }
  },
  "triggers": {
    "onCallCompleted": {
      "type": "integration",
      "integration": { "name": "twilio-voice", "event": "callCompleted" }
    },
    "onCallUnanswered": {
      "type": "integration",
      "integration": { "name": "twilio-voice", "event": "callUnanswered" }
    }
  }
}
```

`name` is the install id. The event's fields are flat on `event`, and
`event.trigger` is the trigger's key (`onCallCompleted`), not the event name.

The flow's other trigger places the call, inside `step.run` so a replay does not
call twice:

```ts
await step.run('call', () =>
  targets.twilioVoice.callAndSay({
    to: '+15005550001',
    text: 'Frysen i källaren är tio grader varm.',
    language: 'sv-SE',
    voice: 'Polly.Elin-Neural',
    acknowledgePrompt: 'Tryck på valfri knapp för att bekräfta.',
    reference: 'freezer-alarm',
  }),
);
```

The two event handlers escalate by text when nobody confirmed:

```ts
onCallCompleted: async ({ event, step, targets, status }) => {
  if (event.reference !== 'freezer-alarm') return status.skip('another call');
  if (!event.acknowledgementRequested || event.acknowledged) {
    return status.ok('heard');
  }
  await step.run('escalate', () =>
    targets.twilioSms.sendSms({
      to: '+15005550001',
      body: 'Frysen i källaren är tio grader varm. Ingen bekräftade samtalet.',
    })
  );
  return status.ok('answered, not confirmed: texted');
},

onCallUnanswered: async ({ event, step, targets, status }) => {
  if (event.reference !== 'freezer-alarm') return status.skip('another call');
  await step.run('escalate', () =>
    targets.twilioSms.sendSms({
      to: '+15005550001',
      body: 'Frysen i källaren är tio grader varm. Ingen svarade i telefon.',
    })
  );
  return status.ok(`${event.reason}: texted`);
},
```

## Upstream API

Twilio's REST API, version `2010-04-01`. `Calls.json` places and reads calls,
and cancels or hangs up a withdrawn channel call. The account and
`IncomingPhoneNumbers.json` resources serve the activation check. Requests use
HTTP Basic auth with the Account SID and Auth Token, and a form-encoded body.
Callbacks are checked with the `twilio` package's `validateRequest`. Each call
sends Twilio the number to call, the spoken text as TwiML, and the `callEvents`
URL with the call's `reference` in its query. Twilio charges per minute of call,
and voicemail detection costs extra per call. Check Twilio's pricing for your
destinations.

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

The test suite mocks Twilio's API and signs its own callbacks with the `twilio`
package's `getExpectedTwilioSignature`, so it runs offline and exercises the
real signature check.

`manifest.json` is the contract: after you change it, run `npm run types` and
commit the regenerated `types/`. See `AGENTS.md`.
