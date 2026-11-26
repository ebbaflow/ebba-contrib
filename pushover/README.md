# pushover

Sends push notifications to phones and desktops through
[Pushover](https://pushover.net). `sendNotification` sends an ordinary alert,
and `sendEmergencyNotification` sends one that Pushover keeps resending until
someone acknowledges it. Each call goes to Pushover's API as the flow makes it,
and either delivers the notification or throws.

It also offers the `push` channel, so a person's own Pushover user key can be a
contact in Ebba. A flow's `ask` and `notify` then reach each person on their own
key, and an acknowledged emergency push, or the answer page a push links to,
answers the question. See [Channel: `push`](#channel-push).

One install's actions send to **one user or group key**, its `userKey`. Add a
second install for a second recipient.

An [Ebba](https://github.com/ebbaflow/ebba) integration.

## Before you install

Create a Pushover application at [pushover.net/apps](https://pushover.net/apps)
and copy its API token for `appKey`. Your user key is on your Pushover
dashboard. To reach everyone in a Pushover group, use the group's key as
`userKey` instead.

## Install

Pick `pushover` under **Integrations → Install**. To install it by URL instead,
copy the `url`, `ref` and `path` of its entry in
[`registry.json`](https://github.com/ebbaflow/ebba-registry/blob/main/registry.json).

Then set `appKey` and `userKey`. The install makes no request until a flow sends
something, so the first send is what confirms the keys.

## Config

| Slot       | Type   | Required | Meaning                                                                                                       |
| ---------- | ------ | -------- | ------------------------------------------------------------------------------------------------------------- |
| `appKey`   | string | yes      | The application's API token, from [pushover.net/apps](https://pushover.net/apps).                             |
| `userKey`  | string | yes      | The user key the actions send to, or a group key to reach everyone in a group.                                |
| `language` | enum   |          | `en` or `sv`, default `en`. The title of a question's answer link on the `push` channel: `Answer` or `Svara`. |

`appKey` and `userKey` are stored as credentials. Ebba writes the message itself
in the site language, so set `language` to match it. Pushover treats a group key
like any other key, so an install pointed at a group needs no other change.

A key Pushover rejects raises the `badCredentials` finding. See
[Findings](#findings).

## Actions

### `sendNotification(params)`

Sends one notification to every device registered to the key, or to one device
if you set `device`.

```ts
const { request } = await targets.pushover.sendNotification({
  title: 'Backup finished',
  message: '3.2 GB in 14 minutes.',
  priority: -1,
});
```

| Param       | Type    | Required | Meaning                                                                                |
| ----------- | ------- | -------- | -------------------------------------------------------------------------------------- |
| `message`   | string  | yes      | The body text, 1–1024 characters.                                                      |
| `title`     | string  |          | Title, up to 250 characters. Pushover shows the application's name if you omit it.     |
| `priority`  | number  |          | `-2` to `1`, default `0`. See [Priority](#priority). Emergencies use the other action. |
| `device`    | string  |          | One device name, up to 25 characters. Defaults to all of the key's devices.            |
| `sound`     | string  |          | Overrides the recipient's default sound. See [Sounds](#sounds).                        |
| `url`       | string  |          | A URL shown under the message, up to 512 characters.                                   |
| `urlTitle`  | string  |          | Link text for `url`, up to 100 characters. Ignored when `url` is unset.                |
| `html`      | boolean |          | Render a small subset of HTML in `message`. See [Formatting](#formatting).             |
| `monospace` | boolean |          | Render `message` in a monospace font. Set either this or `html`, not both.             |

Returns:

| Field     | Type   | Meaning                                                                           |
| --------- | ------ | --------------------------------------------------------------------------------- |
| `request` | string | Pushover's request ID. Quote it if you ask Pushover support about a notification. |

### `sendEmergencyNotification(params)`

Sends a priority-2 notification. Pushover resends it until someone acknowledges
it or it expires.

```ts
const { receipt } = await targets.pushover.sendEmergencyNotification({
  title: 'Water on the basement floor',
  message: 'Leak sensor by the boiler went wet.',
  retry: 60, // resend every minute
  expire: 3600, // for an hour, unless acknowledged sooner
});
```

It takes the same params as `sendNotification` except `priority`, which is fixed
at 2. Two more are required:

| Param    | Type   | Required | Meaning                                                                                          |
| -------- | ------ | -------- | ------------------------------------------------------------------------------------------------ |
| `retry`  | number | yes      | Seconds between resends. At least 30.                                                            |
| `expire` | number | yes      | Seconds to keep resending, from 30 to 10800 (three hours). Pushover also stops after 50 resends. |

An `expire` shorter than `retry` throws before the request is sent, because such
a notification would never be resent.

Returns:

| Field     | Type   | Meaning                                                                   |
| --------- | ------ | ------------------------------------------------------------------------- |
| `request` | string | Pushover's request ID.                                                    |
| `receipt` | string | The receipt that identifies this notification to Pushover's receipts API. |

`receipt` is typed optional because Pushover's schema does not promise it, but
priority 2 always returns one.

The action does nothing further with the receipt: it does not poll it, cancel
the resends, or tell a flow when the alert was acknowledged. A flow that needs
to know can ask the person who acknowledges it to do something the flow can
observe, or use the [`push` channel](#channel-push), which reports the
acknowledgment as the answer to a question.

### Priority

`priority` on `sendNotification`:

| Value | Behavior                                                                      |
| ----- | ----------------------------------------------------------------------------- |
| `-2`  | Silent. No notification and no sound; the message appears when the app opens. |
| `-1`  | Quiet. Notifies without sound or vibration.                                   |
| `0`   | Normal, the default. Respects the recipient's quiet hours.                    |
| `1`   | High. Bypasses quiet hours and is highlighted in the app.                     |

Priority 2 is emergency. The manifest caps `priority` at 1, so passing 2 fails
validation before the call. Use `sendEmergencyNotification` instead, which also
needs `retry` and `expire`.

### Formatting

`message` is plain text by default. Set one of:

- `html: true`: Pushover renders `<b>`, `<i>`, `<u>`, `<font color="…">` and
  `<a href="…">`, and shows any other tag as text. Unescaped text in the message
  can look untidy but does no harm.
- `monospace: true`: the whole body in a fixed-width font, for log lines and
  tables.

Setting both throws before the request is sent, because Pushover rejects the
pairing.

### Sounds

`sound` is a name, passed through as you give it. Pushover's built-in names are
`pushover` (the default), `bike`, `bugle`, `cashregister`, `classical`,
`cosmic`, `falling`, `gamelan`, `incoming`, `intermission`, `magic`,
`mechanical`, `pianobar`, `siren`, `spacealarm`, `tugboat`, the long-running
`alien`, `climb` and `persistent`, the `echo` and `updown` alert tones,
`vibrate`, and `none` for silence. A custom sound uploaded to your Pushover
account works too: use the name you gave it.

The integration passes the name through unchecked. Pushover refuses an unknown
one, and the action throws.

### Failures

Every failure throws, and the invocation fails. The message names the case:

| What happened                                        | Result                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Pushover rejects `appKey` or `userKey`               | Raises the `badCredentials` finding, then throws with Pushover's own wording.             |
| Pushover refuses the request (bad device, bad sound) | Throws with the errors Pushover returned. No finding: the flow is wrong, not the install. |
| `html` and `monospace` both set                      | Throws before any network call.                                                           |
| `retry` or `expire` outside Pushover's bounds        | Throws before any network call.                                                           |
| HTTP 5xx from Pushover                               | Throws as an upstream error, and leaves the finding as it is.                             |
| A reply that is not JSON                             | Throws, quoting the HTTP status.                                                          |
| HTTP 200 with `status: 0`                            | Throws. Pushover reports failure in the body, so a 200 alone is not success.              |

The integration retries nothing. A notification that has to survive a Pushover
outage needs retry logic in the flow.

## Channel: `push`

The `push` channel (_Push notification_, kind `push`, address `text`, answers
`acknowledge` and `link`) lets a person's Pushover user key be a contact in
Ebba. Add it under the person's contacts as `pushover:push` with their user key
as the address. Every delivery goes to that key, never to the install's
`userKey`. **Send test** sends _"This is a test message from Ebba."_ as an
ordinary push.

- **A question with one option** (`acknowledge` mode) is an emergency-priority
  push (priority 2). Pushover resends it every 60 seconds until it is
  acknowledged or the attempt's deadline passes (`expire` is the seconds left
  until the deadline, from 30 up to Pushover's cap of 10800). It carries the
  `receiptCallback` webhook as its callback. Acknowledging it in the Pushover
  app reports the question's only answer to Ebba.
- **A question with several options** (`link` mode) is an ordinary push at
  normal priority (0), whose URL is the question's answer page, titled `Answer`
  (`Svara` with `language: sv`). Ebba's text already ends with the link
  (`… Answer here: https://…/q/…`). The person answers on the page, and the
  answer reaches Ebba from there, not through this install. Ebba uses this mode
  only when its public URL is set.
- **A notification** is an ordinary push: priority 1 (through quiet hours) when
  it is urgent, 0 otherwise, with the notification's link as the URL when it has
  one.

All three report `reached` as soon as Pushover accepts the message, which is as
far as a push can be followed. A question then waits for the acknowledgment, or
the page, until its deadline. When the question closes elsewhere (someone
answered the phone, or the flow moved on), Ebba withdraws the push and the
integration cancels the emergency resends through
`receipts/<receipt>/cancel.json`. An ordinary push, a link-mode one included,
stays on the person's devices; its page then says the question was answered or
is no longer needed.

A rejected contact key fails the attempt, with Pushover's wording as the reason,
and Ebba tries the person's next contact. It does not raise `badCredentials`,
because the contact is wrong, not the install. A rejected application token does
raise it. An acknowledgment question needs Ebba's public URL, because Pushover
has to reach `receiptCallback`; without one the delivery fails.

The install's store maps each emergency push's receipt to its attempt and
answer, under `receipt:<receipt>` and `attempt:<attempt>`, until it is
acknowledged or withdrawn.

## Webhooks

### `receiptCallback`

Where Pushover posts an emergency push's acknowledgment (`receipt`,
`acknowledged=1`). Each emergency push the channel sends carries this webhook's
URL, so there is nothing to copy. Pushover does not sign the callback; the
receipt, 30 random characters only this install was given, is what makes a
request genuine. A receipt the install never stored is answered `200` and
ignored, and so is a repeat after the first acknowledgment. A request without a
`receipt` is answered `400`, and any method but `POST` gets `405`.

## Findings

| Finding          | Severity | Raised when                                                 | Cleared when                                                                      |
| ---------------- | -------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `badCredentials` | `error`  | Pushover rejects the application API token or the user key. | Pushover answers an action's request without rejecting either key. It has no ttl. |

The finding carries Pushover's own explanation, so an expired token and a
deleted user key read differently. It changes only on a reply Pushover wrote: a
5xx or a network failure leaves it as it is. A channel delivery can raise it for
a rejected token but never clears it, because it sends to a contact's key rather
than `userKey`.

Fix it by re-issuing the key at [pushover.net](https://pushover.net) and
updating the install's config.

## Using it from a flow

Declare the install as a target in the flow's manifest:

```json
"targets": {
  "pushover": {
    "integration": "pushover",
    "actions": ["sendNotification", "sendEmergencyNotification"]
  }
}
```

Send from inside `step.run`, so a replay does not send the notification again:

```ts
import type { Flow } from '../types/flow-env';

export default {
  triggers: {
    freezerWarm: async ({ step, targets, status }) => {
      const { receipt } = await step.run('page', () =>
        targets.pushover.sendEmergencyNotification({
          title: 'Freezer above -5 °C',
          message: 'Been rising for 40 minutes.',
          retry: 300,
          expire: 10800,
          sound: 'siren',
        }),
      );
      return status.ok(`paged, receipt ${receipt}`);
    },

    nightlyJobFailed: async ({ step, targets, status }) => {
      await step.run('notify', () =>
        targets.pushover.sendNotification({
          title: 'Nightly job failed',
          message: 'exit 1: no space left on device',
          monospace: true, // log output reads better fixed-width
          priority: 1, // through quiet hours
          url: 'https://ci.example.com/builds/42',
          urlTitle: 'Build log',
        }),
      );
      return status.ok('notified');
    },
  },
} satisfies Flow;
```

The receipt in the status lets you look the alert up in Pushover's receipts API
later. The integration has no action that reads a receipt.

A failed send throws, and so fails the run. Catch it if the rest of the flow
should carry on without the notification:

```ts
try {
  await step.run('notify', () =>
    targets.pushover.sendNotification({ message: summary }),
  );
} catch (err) {
  log.warn('could not notify', { error: String(err) });
}
```

Pushover applies a monthly message limit per application, and an emergency
notification counts once however many times it is resent. A flow that notifies
on every event from a busy source should batch its messages.

## Upstream API

Pushover's [message API](https://pushover.net/api),
`https://api.pushover.net/1/messages.json`, receives every notification with the
application token and the recipient's key. The
[receipts API](https://pushover.net/api/receipts) cancels an emergency push's
resends when the channel withdraws it. Pushover is a paid service: a one-time
fee per platform for the apps, and a free tier of messages per application per
month.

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

The test suite mocks the Pushover endpoints instead of sending real
notifications, so it runs offline.

`manifest.json` is the contract: after you change it, run `npm run types` and
commit the regenerated `types/`. See `AGENTS.md`.
