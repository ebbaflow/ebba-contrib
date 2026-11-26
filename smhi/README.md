# smhi

Fetches the weather forecast for one geographic point from SMHI (Sveriges
meteorologiska och hydrologiska institut). Each fetch publishes temperature,
wind, cloud cover, precipitation, snow and the overall condition as forecast
[series](#series), and keeps the whole forecast for the `getForecast` action.
Besides temperature, wind, cloud and pressure, every interval gives the
predominant kind of precipitation at the surface and how much of it falls as
snow.

A schedule fetches once an hour, publishes the series and stores the result. The
action reads that stored copy, so a call to `getForecast` makes no network
request.

One install answers for **one location**. Add a second install for a second
location.

An [Ebba](https://github.com/ebbaflow/ebba) integration.

## Install

Pick `smhi` under **Integrations → Install**. To install it by URL instead, copy
the `url`, `ref` and `path` of its entry in
[`registry.json`](https://github.com/ebbaflow/ebba-registry/blob/main/registry.json).

Then set `latitude` and `longitude`. The first forecast appears within the hour,
when the `fetchForecast` schedule first runs.

## Config

| Slot        | Type     | Required | Meaning                                                                         |
| ----------- | -------- | -------- | ------------------------------------------------------------------------------- |
| `latitude`  | `number` | yes      | Latitude of the forecast point, decimal degrees, WGS84. `59.33` for Stockholm.  |
| `longitude` | `number` | yes      | Longitude of the forecast point, decimal degrees, WGS84. `18.07` for Stockholm. |

SMHI answers for the nearest point of its own model grid, so the `latitude` and
`longitude` in the response are usually a little different from the ones you
configure. The grid covers the Nordic region. A point outside it makes the
hourly fetch fail and raises the `fetchFailed` finding.

## Actions

### `getForecast()`

Returns the most recently fetched forecast. Every value is in °C, m/s, hPa, mm,
km or percent.

```ts
{
  fetchedAt: '2026-08-23T16:31:02.184Z',
  referenceTime: '2026-08-23T16:15:00Z',
  latitude: 59.33036,        // the grid point SMHI answered for
  longitude: 18.077207,
  current: {
    time: '2026-08-23T17:00:00Z',
    intervalHours: 1,
    condition: 'partlycloudy',
    temperature: 19.1,
    humidity: 60,
    pressure: 1012.7,
    windSpeed: 3.4,
    windGustSpeed: 7.9,
    windBearing: 334,
    cloudCoverage: 75,
    visibility: 25.3,
    precipitation: 0,
    precipitationProbability: 0,
    precipitationType: 'none',
    snow: 0,
  },
  forecast: [ /* the same shape, chronological, about 10 days */ ],
}
```

| Field                   | Type   | Meaning                                                                                                        |
| ----------------------- | ------ | -------------------------------------------------------------------------------------------------------------- |
| `fetchedAt`             | string | When this integration last fetched from SMHI, ISO 8601. See [Freshness](#freshness).                           |
| `referenceTime`         | string | The SMHI model run the forecast comes from. It is older than `fetchedAt`, and it is what dates the prediction. |
| `latitude`, `longitude` | number | The grid point SMHI answered for, not the configured point.                                                    |
| `current`               | object | The first entry of `forecast`, so a flow can read the near term without indexing an array.                     |
| `forecast`              | array  | Every interval in chronological order. Hourly for roughly the first day, then coarser, out to about ten days.  |

Each entry of `forecast`, and `current` itself:

| Field                        | Type   | Meaning                                                                                                                                                    |
| ---------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `time`                       | string | ISO 8601 UTC timestamp the entry is valid for. It is the **end** of the interval the accumulated fields cover.                                             |
| `intervalHours`              | number | How long that interval is: 1 near the start of the range, up to 12 at the far end. See [Instants and intervals](#instants-and-intervals).                  |
| `condition`                  | string | One of nine overall conditions, derived from the SMHI weather symbol. See below.                                                                           |
| `temperature`                | number | Air temperature at 2 m, °C.                                                                                                                                |
| `humidity`                   | number | Relative humidity, percent.                                                                                                                                |
| `pressure`                   | number | Air pressure at mean sea level, hPa.                                                                                                                       |
| `windSpeed`, `windGustSpeed` | number | Mean and gust wind speed at 10 m, m/s.                                                                                                                     |
| `windBearing`                | number | The direction the wind blows **from**, degrees clockwise from north. 0 is a northerly.                                                                     |
| `cloudCoverage`              | number | Total cloud cover, percent, converted from the octas SMHI reports and rounded to a whole percent.                                                          |
| `visibility`                 | number | Horizontal visibility, km.                                                                                                                                 |
| `precipitation`              | number | Mean total precipitation over the interval, mm. This is SMHI's ensemble mean.                                                                              |
| `precipitationProbability`   | number | Probability that any precipitation falls during the interval, percent.                                                                                     |
| `precipitationType`          | string | The predominant kind at the surface. Thirteen values, listed below.                                                                                        |
| `snow`                       | number | The frozen share of `precipitation` over the interval, in mm of water equivalent, rounded to 0.1 mm. 0 when nothing frozen is expected. See [Snow](#snow). |

`condition` groups SMHI's 27 `Wsymb2` symbols into nine values:

| `condition`    | Symbols                                                                                              |
| -------------- | ---------------------------------------------------------------------------------------------------- |
| `sunny`        | Clear and nearly clear sky. SMHI draws no day/night distinction, so a clear midnight is `sunny` too. |
| `partlycloudy` | Variable cloudiness, halfclear sky.                                                                  |
| `cloudy`       | Cloudy sky, overcast.                                                                                |
| `fog`          | Fog.                                                                                                 |
| `rainy`        | Light and moderate rain, showers or steady.                                                          |
| `pouring`      | Heavy rain, showers or steady.                                                                       |
| `lightning`    | Thunderstorm, thunder.                                                                               |
| `snowy-rainy`  | Sleet at any of the three intensities.                                                               |
| `snowy`        | Snow at any of the three intensities.                                                                |

`precipitationType` is SMHI's code with a name in place of the number: `none`,
`rain`, `thunderstorm`, `freezing-rain`, `mixed-ice`, `snow`, `wet-snow`,
`snow-and-rain`, `ice-pellets`, `graupel`, `hail`, `drizzle`,
`freezing-drizzle`. These are the ECMWF/WMO `ptype` categories that SMHI's
`snow1g` forecast category reports.

A weather symbol or precipitation code outside these tables makes the fetch fail
and raises `fetchFailed`, so the stored forecast never carries a guessed value.

| What happened                                        | Result                                        |
| ---------------------------------------------------- | --------------------------------------------- |
| No fetch has completed since the install was created | Throws `smhi: no forecast available yet …`    |
| The stored forecast is older than 24 hours           | Throws `smhi: the stored forecast is stale …` |

#### Freshness

`getForecast` never fetches, and both failures above come from the stored copy.
A missing forecast resolves itself once the first hourly fetch completes. A
forecast older than 24 hours means the fetch has been failing, so check the
`fetchFailed` finding.

Otherwise `fetchedAt` gives the age of the answer, and a flow that cares can
check it. `current` is the first entry SMHI returned at fetch time, so it can be
up to an hour behind the wall clock.

#### Instants and intervals

An entry carries two kinds of field, because SMHI's entries do.

`temperature`, `humidity`, `pressure`, the wind fields, `cloudCoverage`,
`visibility` and `condition` are the state **at** `time`.

`precipitation`, `precipitationProbability`, `precipitationType` and `snow`
cover the `intervalHours` hours **ending** at `time`. This matters once the
intervals stop being hourly. An entry with `intervalHours: 12` and
`precipitation: 1.8` means 1.8 mm across those twelve hours, so treating every
entry at the far end of `forecast` as one hour undercounts by an order of
magnitude.

To total precipitation over a span, add `precipitation` across the entries. To
average an instantaneous field, weight it by `intervalHours`.

#### Snow

`snow` is `precipitation` multiplied by SMHI's `precipitation_frozen_part`,
which is a percentage. It is millimeters of **water equivalent**. 1 mm is
roughly a centimeter of fresh snow on the ground, but the ratio ranges from
about 5:1 for wet snow near 0 °C to 20:1 for cold dry snow, so treat any depth
you derive from it as an estimate.

Where there is no precipitation to split, SMHI reports the frozen part as `-9`
and this integration reports `snow: 0`.

`snow` and `precipitationType` answer different questions. `precipitationType`
is the _predominant_ kind at the surface, so an interval that is mostly rain
with some sleet mixed in is `rain` with a non-zero `snow`. Branch on `snow > 0`
for "is anything frozen falling", and on `precipitationType` for "what is it
mostly doing".

## Series

Every successful fetch publishes one batch of eight forecast series, dated by
the model run (`referenceTime`) rather than by the fetch. A new model run
replaces the previous one from its first interval onward. A failed fetch
publishes nothing, so the last good run stays current and keeps its date.

| Series                      | Kind                                     | Unit | Interval                       |
| --------------------------- | ---------------------------------------- | ---- | ------------------------------ |
| `temperature`               | number                                   | °C   | valid time → next valid time   |
| `wind-speed`                | number                                   | m/s  | valid time → next valid time   |
| `wind-gust`                 | number                                   | m/s  | valid time → next valid time   |
| `cloud-coverage`            | number                                   | %    | valid time → next valid time   |
| `condition`                 | enum, the nine `condition` values        |      | valid time → next valid time   |
| `precipitation-probability` | number                                   | %    | SMHI's window ending at `time` |
| `precipitation`             | number, accumulates                      | mm   | SMHI's window ending at `time` |
| `snow`                      | number, accumulates, mm water equivalent | mm   | SMHI's window ending at `time` |

The split follows [Instants and intervals](#instants-and-intervals). An
instantaneous field holds from its entry's `time` until the next entry's. An
interval field covers the window SMHI names, from `intervalParametersStartTime`
up to `time`. Those windows are contiguous, so the first one starts an hour
before the first instantaneous value does. `precipitation` and `snow` are
amounts per window, so a `sum` view adds them up. `precipitation-probability` is
a probability for its window, not an amount, so it does not accumulate.

The last entry has no next one. Its instantaneous values hold for the step that
led up to it, which is 12 hours at the far end of the range.

## Schedules and hooks

| Surface         | When       | What it does                                                                                 |
| --------------- | ---------- | -------------------------------------------------------------------------------------------- |
| `fetchForecast` | every hour | Fetches the forecast, stores it for `getForecast`, publishes the series and sets the status. |

The catch-up policy is `coalesce` over a one-hour window, so an install that was
down for a while does one fetch when it comes back rather than one per missed
hour.

The fetch converts and checks the whole response before it stores anything. A
response this integration cannot read raises `fetchFailed` at fetch time, and
`getForecast` keeps returning the last good forecast until it is 24 hours old.

The install's status shows the temperature, condition and wind now, and today's
temperature range and precipitation, with today taken in Swedish time. Its
details give when the forecast was fetched, the time it is valid for, the model
run and the end of the forecast range.

## Findings

| Finding       | Severity | Raised when                                                                                                                         | Cleared when                                                    |
| ------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `fetchFailed` | `warn`   | The hourly fetch could not reach SMHI, got a non-200 status, got a response that was not JSON, or got a forecast it could not read. | The next successful fetch, or 3 hours after it was last raised. |

The finding's text says what went wrong and gives the configured coordinates,
because bad coordinates and an outage look the same from a flow.

## Using it from a flow

Declare a target for the action, and the series the flow reads, in the flow's
manifest:

```json
"targets": {
  "smhi": { "integration": "smhi", "actions": ["getForecast"] },
  "pushover": { "integration": "pushover", "actions": ["sendNotification"] },
  "drivewayHeating": {
    "integration": "homeassistant",
    "homeassistant": { "entity_id": "switch.driveway_heating" },
    "actions": ["switch.turn_on"]
  }
},
"series": {
  "temperature": { "series": "smhi:temperature" },
  "snow": { "series": "smhi:snow" }
}
```

A handler that reads the forecast through the action:

```ts
hourly: async ({ step, targets, status }) => {
  const { current } = await targets.smhi.getForecast();

  // Instantaneous fields read straight off `current`.
  if (current.temperature < 0 && current.precipitationType === 'freezing-rain') {
    await step.run('heat', () => targets.drivewayHeating.switchTurnOn());
    return status.ok('freezing rain, heating the driveway');
  }
  return status.skip('no freezing rain');
},
```

A handler that reads the series through
[views](https://docs.ebbaflow.com/state/series/#views):

```ts
evening: async ({ step, targets, series, status }) => {
  const snow = await series.snow.view({ sum: { day: 'tomorrow' } });
  const coldest = await series.temperature.view({ min: { day: 'tomorrow' } });
  if (!snow.available || !coldest.available) {
    return status.skip('no forecast for tomorrow');
  }
  if (snow.value === 0) return status.skip('no snow tomorrow');

  await step.run('notify', () =>
    targets.pushover.sendNotification({
      message: `Snö i morgon: ${snow.value.toFixed(1)} mm vatten, ned till ${coldest.value} °C.`,
    }),
  );
  return status.ok('snow warning sent');
},
```

Every `time` in `getForecast` is UTC. Sweden is one or two hours ahead of UTC
depending on the season, so format times for display with an explicit
`timeZone`.

## Upstream API

SMHI's open forecast API, `opendata-download-metfcst`, category `snow1g`,
version 1, point geotype. Each fetch sends the configured coordinates in the
request URL. It needs no API key. SMHI publishes the data under Creative Commons
Erkännande 4.0 SE, which asks that you credit SMHI where you show the data.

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

The test suite replays entries from a recorded SMHI `snow1g` reply instead of
calling the live API, so it runs offline.

`manifest.json` is the contract: after you change it, run `npm run types` and
commit the regenerated `types/`. See `AGENTS.md`.
