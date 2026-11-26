# elpris

Publishes the Nordic day-ahead electricity spot price for one Swedish bidding
zone as an Ebba series, `price`, in SEK/kWh. The prices come from
[elprisetjustnu.se](https://www.elprisetjustnu.se), which republishes Nord
Pool's day-ahead prices per zone. The series holds today's prices, and
tomorrow's once they are out in the early afternoon.

One install answers for **one zone**. Add a second install for a second zone.

An [Ebba](https://github.com/ebbaflow/ebba) integration.

## Install

Pick `elpris` under **Integrations → Install**. To install it by URL instead,
copy the `url`, `ref` and `path` of its entry in
[`registry.json`](https://github.com/ebbaflow/ebba-registry/blob/main/registry.json).

Set the `zone` slot. The `activated` hook publishes today's prices at once, and
tomorrow's too if they are already out.

## Config

| Slot   | Type   | Required | Meaning                                                                       |
| ------ | ------ | -------- | ----------------------------------------------------------------------------- |
| `zone` | `enum` | yes      | The bidding zone: `SE1` Luleå, `SE2` Sundsvall, `SE3` Stockholm, `SE4` Malmö. |

Changing the zone runs the `activated` hook, which publishes today and tomorrow
for the new zone.

## Series

### `price`

| Field       | Value                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------ |
| Type        | number, SEK/kWh                                                                            |
| Name        | Spot price                                                                                 |
| Description | Day-ahead spot price for the configured bidding zone, excluding VAT and fees.              |
| Bounds      | None. Spot prices can be negative, and are on sunny, windy days.                           |
| Intervals   | 15 minutes. 96 per day, 92 on the last Sunday of March, 100 on the last Sunday of October. |
| Retention   | The default: an interval is kept for 48 hours after it ends.                               |

Each entry in elprisetjustnu.se's document becomes one interval, from
`time_start` to `time_end`, holding `SEK_per_kWh`. The timestamps carry their
own UTC offset, so the repeated or missing hour on a DST day is unambiguous.

The series is not a forecast: a day-ahead price is settled, not predicted. A
publish replaces exactly the days it carries, so publishing tomorrow keeps
today, and refetching today replaces today with whatever the source now says. A
corrected price reaches the series on the next fetch.

Days are Swedish calendar days. "Today" and "tomorrow" are computed in
`Europe/Stockholm`, whatever the site's own time zone is.

## Schedules and hooks

| Surface          | When                                             | What it does                              |
| ---------------- | ------------------------------------------------ | ----------------------------------------- |
| `activated` hook | The install is created, enabled or reconfigured. | Fetches and publishes today and tomorrow. |
| `fetchPrices`    | Every three hours, on the hour.                  | Fetches and publishes today and tomorrow. |
| `fetchTomorrow`  | Every 30 minutes from 13:00 to 15:30.            | Fetches tomorrow, while it is missing.    |

The cron expressions run in the site's time zone. For a site in Sweden, that is
Swedish time. `fetchTomorrow` returns without fetching once tomorrow is already
published. After downtime, `fetchPrices` runs once for the most recent missed
occurrence, if it falls within the last three hours.

A 404 for tomorrow means it is not published yet, and is not a failure. A 404
for today is a failure, because today's document exists from the afternoon
before.

A run fetches every day it needs before it publishes anything. If any fetch
fails, the run publishes nothing and throws, and the series keeps the prices it
already had.

A run that fetches today also sets the install's status: the price now, today's
lowest and highest price, and whether tomorrow is published.

## Findings

| Finding           | Severity | Raised when                                                                                                                                 | Cleared when                                                                                                        |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `fetchFailed`     | `error`  | elprisetjustnu.se could not be reached, answered with an error, had no document for today, or sent a document this integration cannot read. | A run fetches everything it needs, or 7 hours after it was last raised.                                             |
| `tomorrowMissing` | `warn`   | A run at or after 15:00 Swedish time finds tomorrow still not published.                                                                    | A run finds tomorrow published, or the first run after midnight Swedish time, or 12 hours after it was last raised. |

## Using it from a flow

A flow reads the series through its manifest's `series` block, which names the
series as `<install>:price`:

```json
"triggers": { "evening": { "type": "schedule", "schedule": { "at": "16:00" } } },
"series": { "price": { "series": "elpris:price" } },
"targets": { "pushover": { "integration": "pushover", "actions": ["sendNotification"] } }
```

This handler finds the cheapest three-hour block tonight and sends it as a
Pushover notification:

```ts
export default {
  triggers: {
    evening: async ({ series, step, targets, status }) => {
      const cheap = await series.price.view({
        lowest: {
          for: '3h',
          contiguous: true,
          from: { at: '22:00' },
          to: { at: '07:00' },
        },
      });
      if (!cheap.available) return status.skip(`no prices: ${cheap.reason}`);
      const [block] = cheap.spans;
      await step.run('notify', () =>
        targets.pushover.sendNotification({
          message: `Cheapest 3 hours tonight: ${block.from} → ${block.to}`,
        }),
      );
      return status.ok(`cheapest block ${block.from} → ${block.to}`);
    },
  },
} satisfies Flow;
```

`series.price.get({ from, to })` returns the intervals themselves, and
`series.price.view({})` the price now. A layer stack can bind the series too,
for example as a `lowest` selection that is `true` during the cheapest hours.

## Upstream API

`https://www.elprisetjustnu.se/api/v1/prices/<YYYY>/<MM>-<DD>_<ZONE>.json`, one
document per Swedish day and zone. It needs no API key. Credit elprisetjustnu.se
where you show the data. A request sends only the date and the zone, in the URL.

What the API returned when this integration was written (1 November 2026,
`2026/11-01_SE3.json`):

```json
[
  {
    "SEK_per_kWh": 1.42779,
    "EUR_per_kWh": 0.12967,
    "EXR": 11.010935,
    "time_start": "2026-11-01T00:00:00+01:00",
    "time_end": "2026-11-01T00:15:00+01:00"
  },
  …
]
```

- A JSON array, one object per 15-minute period, in order. The periods have been
  15 minutes long since 1 October 2025, when the Nordic day-ahead market moved
  to 15-minute resolution.
- 96 entries on an ordinary day. The recorded DST days have 92 (`2026/03-29`,
  where `01:45+01:00` runs to `03:00+02:00`) and 100 (`2026/10-25`, where the
  02:00–03:00 hour appears once at `+02:00` and once at `+01:00`).
- `SEK_per_kWh` and `EUR_per_kWh` exclude VAT, grid fees and supplier margin.
  `EXR` is the SEK/EUR rate used. Only `SEK_per_kWh` is published.
- A day not yet published answers `404` with an HTML body.
- Cloudflare fronts the API. A `200` came back with
  `cache-control: public, max-age=604800`, and a `404` with `max-age=14400`. If
  the CDN honors that for a 404, a poll can see a cached 404 for a while after
  tomorrow is out. That is why `tomorrowMissing` waits until 15:00 and
  `fetchPrices` keeps asking every three hours.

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

The test suite replays recorded documents from elprisetjustnu.se (SE3, an
ordinary day, the day after, and both 2026 DST days) instead of calling the live
API, so it runs offline.

`manifest.json` is the contract: after you change it, run `npm run types` and
commit the regenerated `types/`. See `AGENTS.md`.
