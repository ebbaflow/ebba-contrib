# almanac

Tells you what a date means in one jurisdiction: whether it is a working day, a
public holiday, the eve of one, or a bridge day (a Swedish _klämdag_). It also
gives the ISO week, the quarter, the name days, the flag days, the observances,
the moon phase, and the stretch of days off a date belongs to. When a holiday
falls on a weekend, it tells you which day the closure lands on. The calendar is
compiled into the bundle, so every answer is computed locally and the
integration makes no network requests.

It also carries every country's national day. That collection is the same for
every install; the jurisdiction sets only the language the country names come
back in. See [The national-day collection](#the-national-day-collection).

One install answers for **one jurisdiction**: a country, or one subdivision of
it. Add a second install for a second jurisdiction. Sweden (`SE`) is the only
calendar shipped today. The format already supports subdivisions, substitute
days and bounded calendars for the countries that need them; see
[One install, one jurisdiction](#one-install-one-jurisdiction).

An [Ebba](https://github.com/ebbaflow/ebba) integration.

## Install

Pick `almanac` under **Integrations → Install**. To install it by URL instead,
copy the `url`, `ref` and `path` of its entry in
[`registry.json`](https://github.com/ebbaflow/ebba-registry/blob/main/registry.json).

Set the `jurisdiction` slot. The integration has no schedules or hooks; it
answers when a flow calls one of its actions.

## Config

| Slot           | Type   | Required | Meaning                                                                                                                                                               |
| -------------- | ------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `jurisdiction` | `enum` | yes      | The calendar this install answers for: an ISO 3166-1 alpha-2 code for a country's nationwide days, or an ISO 3166-2 code to add a subdivision's own. One value: `SE`. |

## Actions

All five actions are read-only and give the same answer for the same input.

### `classifyDay({ date })`

`date` is a civil date, `YYYY-MM-DD`, in the jurisdiction's own calendar.

| Param  | Type     | Required | Meaning                                                                           |
| ------ | -------- | -------- | --------------------------------------------------------------------------------- |
| `date` | `string` | yes      | The date to classify, `YYYY-MM-DD`. A date outside the calendar's horizon throws. |

```ts
{
  date: '2026-04-30',
  weekday: 4,              // 0 = Sunday
  week: 18,                // ISO 8601
  isoYear: 2026,
  quarter: 2,
  workday: true,
  dayOff: false,
  weekend: false,
  eveOfHoliday: true,      // 1 May is a holiday
  bridgeDay: false,
  holidays: [],
  names: ['Mariana'],
  observances: [
    { name: 'Valborgsmässoafton', flagDay: false },
    { name: 'Kung Carl XVI Gustafs födelsedag', flagDay: true },
  ],
  themeDays: [{ name: 'Internationella jazzdagen' }],
  nationalDays: [],        // 17 May would carry { country: 'NO', … }
  flagDay: true,
  // on a holiday, additionally:
  // name: 'Juldagen', kind: 'statutory',
  // holidays: [{ name: 'Juldagen', kind: 'statutory', scope: 'national', flagDay: true }],
  // on any day off:
  // run: { start: '2026-12-24', end: '2026-12-27', length: 4 },
  // on the four days a month a phase falls:
  // moonPhase: 'fullMoon',
  // on four days a year:
  // solarEvent: 'marchEquinox',
}
```

| Field          | Type      | Meaning                                                                                                                                                         |
| -------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `date`         | `string`  | The date classified, echoed back.                                                                                                                               |
| `weekday`      | `number`  | 0 = Sunday through 6 = Saturday.                                                                                                                                |
| `week`         | `number`  | ISO 8601 week number, 1–53. ISO weeks start on Monday.                                                                                                          |
| `isoYear`      | `number`  | The year that ISO week belongs to. See [ISO week and year](#iso-week-and-year).                                                                                 |
| `quarter`      | `number`  | 1–4.                                                                                                                                                            |
| `workday`      | `boolean` | True when the jurisdiction generally works this date. The negation of `dayOff`.                                                                                 |
| `dayOff`       | `boolean` | True on a weekend day or a day off for a holiday.                                                                                                               |
| `weekend`      | `boolean` | True when the weekday itself is not worked here, holidays aside. See [Weekend or holiday](#weekend-or-holiday).                                                 |
| `eveOfHoliday` | `boolean` | A working day whose next day is a day off for a holiday.                                                                                                        |
| `bridgeDay`    | `boolean` | A working day with a day off on either side: a klämdag.                                                                                                         |
| `name`, `kind` | `string`  | The first entry of `holidays`, for the common case of a date carrying one. Absent when the date is not a holiday.                                               |
| `holidays`     | `array`   | Every holiday on the date, most significant first. See [Holidays on a date](#holidays-on-a-date).                                                               |
| `names`        | `array`   | The date's name days, Sweden's _namnsdagar_. Usually one or two. Empty on the six dates the Swedish list leaves nameless; absent where no list is kept.         |
| `observances`  | `array`   | Named days that do not stop work, as `{ name, englishName?, flagDay? }`. Empty on most dates; 30 April carries two.                                             |
| `themeDays`    | `array`   | Unofficial celebrated days, as `{ name, englishName? }`. Non-empty on about 90% of dates, so read it rather than branching on it. Absent where no list is kept. |
| `nationalDays` | `array`   | The countries celebrating their national day, as `{ country, countryName, name?, … }`. Empty on 57% of dates. See [`listNationalDays`](#listnationaldays-year). |
| `flagDay`      | `boolean` | Whether the flag is officially flown. Absent where the jurisdiction has no official flag days.                                                                  |
| `run`          | `object`  | `{ start, end, length }`: the unbroken stretch of days off this date belongs to. Absent on a working day. A `length` of 4 or more is a long weekend.            |
| `moonPhase`    | `string`  | `newMoon`, `firstQuarter`, `fullMoon` or `lastQuarter`. Present only on the day one falls. See [Sun and moon](#sun-and-moon).                                   |
| `solarEvent`   | `string`  | `marchEquinox`, `juneSolstice`, `septemberEquinox` or `decemberSolstice`. Present on four dates a year. See [Sun and moon](#sun-and-moon).                      |

| What happened                            | Result                            |
| ---------------------------------------- | --------------------------------- |
| `date` is not a real `YYYY-MM-DD` date   | Throws: `no such date "…"`.       |
| `date` is outside the calendar's horizon | Throws, naming the covered years. |

#### Holidays on a date

Each `holidays` entry carries:

| Field           | Type      | Meaning                                                                                        |
| --------------- | --------- | ---------------------------------------------------------------------------------------------- |
| `name`          | `string`  | The holiday's name in the jurisdiction's own language.                                         |
| `englishName`   | `string`  | Its name in English, when the calendar carries one. Never machine-translated.                  |
| `kind`          | `string`  | `statutory`, `customary` or `optional`; see below.                                             |
| `scope`         | `string`  | `national`, or `regional` when only some subdivisions observe it.                              |
| `regions`       | `array`   | The ISO 3166-2 subdivisions that observe it. Present only when `scope` is `regional`.          |
| `flagDay`       | `boolean` | Whether the flag is officially flown. Absent where the jurisdiction has no official flag days. |
| `substituteFor` | `string`  | On a substitute day, the holiday's own date. See [Substitution](#substitution).                |
| `observedOn`    | `string`  | On a holiday's own date, the date its closure moved to.                                        |

`kind` is one of three:

| `kind`      | Meaning                                                                                                           |
| ----------- | ----------------------------------------------------------------------------------------------------------------- |
| `statutory` | A legal day off: a Swedish _röd dag_, a German _gesetzlicher Feiertag_, a British bank holiday.                   |
| `customary` | No law protects it, but the country stops anyway: julafton, midsommarafton, nyårsafton, 24 December in Germany.   |
| `optional`  | Recognized but generally worked, such as a restricted holiday an employee may pick one of. Leaves `dayOff` false. |

A date can carry two holidays. 1 May 2008 was both Första maj and Kristi
himmelsfärdsdag, and 6 June is both Sveriges nationaldag and Pingstdagen in 2049
and 2055. In a country with substitution it happens most years, when a
substitute day lands on the next holiday. `name` and `kind` give you the first
entry when a flow wants one string.

#### What the four tables hold

A country file keeps four independent kinds of named day, and `classifyDay`
reports each separately:

- **Holidays** (`days` in the file) say what the date does to working hours.
  Only these feed `dayOff` and `listHolidays`.
- **Observances** are named days the country recognizes that change nothing
  about work: Valborgsmässoafton, Nobeldagen, mors dag, the clock changes.
- **Theme days** are celebrated by tradition or internet consensus rather than
  by any authority: International Pizza Day, Blue Monday, Ostronets dag. Sweden
  has 878 a year, about 2.4 per date.
- **Name days** come from the name-day list.

`flagDay` can be set on a holiday or an observance. Nyårsdagen is a holiday and
a flag day, FN-dagen is only a flag day, midsommarafton is neither, and
Nobeldagen is a flag day nobody gets off. Theme days are never flag days.

National days are not one of the four tables. They come from a separate
collection shared by every jurisdiction; see
[The national-day collection](#the-national-day-collection). Sveriges
nationaldag appears in both: `SE.json` lists it as a holiday, which makes 6 June
a day off in Sweden, and the collection reports it as Sweden's national day to
every install.

#### Weekend or holiday

`dayOff` is true for both reasons a date can be off. Read `weekend` to tell them
apart. `dayOff` with an empty `holidays` is the wrong test, because it misses a
holiday that falls on a weekend:

```ts
// 26 December 2026 is a Saturday *and* annandag jul.
{ dayOff: true, weekend: true, holidays: [{ name: 'Annandag jul', … }] }
// 25 December 2026 is a Friday.
{ dayOff: true, weekend: false, holidays: [{ name: 'Juldagen', … }] }
// An ordinary Saturday.
{ dayOff: true, weekend: true, holidays: [] }
```

#### ISO week and year

`isoYear` is the year the ISO week belongs to, and for up to three days either
side of New Year it differs from the date's own year: 2027-01-01 is in week 53
of **2026**. When you file anything by week number, store `week` and `isoYear`
together, never `week` with the calendar year.

#### Eves, bridge days and runs

`eveOfHoliday`, `bridgeDay` and `run` are computed from the neighboring days, so
no country file lists them:

- Sweden's half-days (trettondagsafton, skärtorsdagen, valborgsmässoafton,
  allhelgonaafton) are all the day before a holiday, which is `eveOfHoliday`.
  This is also Sweden's official _dag före arbetsfri helgdag_. They are named in
  `observances` too.
- A klämdag (Norwegian _inneklemt dag_, German _Brückentag_) is a working day
  with a day off on both sides, which is `bridgeDay`. For the years the test
  suite covers, it agrees day for day with the klämdag data of
  [sholiday.faboul.se](https://sholiday.faboul.se).

Whether hours are actually shortened on any of these depends on the local
collective agreement, so the flow decides.

#### Sun and moon

Equinoxes, solstices and moon phases are computed for every jurisdiction.

`solarEvent` uses Meeus's low-precision method ("Astronomical Algorithms", 2nd
ed., ch. 27), accurate to under a minute from 1000 to 3000 CE. The values are
named by month, not season, because the spring equinox is in March in Stockholm
and in September in Santiago. A flow that wants "Vårdagjämning" translates the
value itself. `SE.json` also lists the four in its `observances` (Vårdagjämning,
Sommarsolstånd, Höstdagjämning, Vintersolstånd), so a Swedish install gets the
Swedish names as well.

`moonPhase` uses Meeus ch. 49. It is present only on the day one of the four
phases falls; there is no illumination percentage.

Both report the UTC calendar date of the event. An event within a few minutes of
UTC midnight can fall on a different local date.

### `listHolidays({ year, allRegions? })`

Lists every holiday the jurisdiction observes in a year, ascending by date. Two
holidays can share a date, and both are listed.

| Param        | Type      | Required | Meaning                                                                                             |
| ------------ | --------- | -------- | --------------------------------------------------------------------------------------------------- |
| `year`       | `number`  | yes      | The calendar year, 1583–4099. A year outside the calendar's horizon throws.                         |
| `allRegions` | `boolean` |          | List every holiday observed anywhere in the country, not only those in force here. Default `false`. |

| Field                                                                   | Type     | Meaning                                                                     |
| ----------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------- |
| `holidays[].date`                                                       | `string` | The date the jurisdiction is closed. Compare against this date.             |
| `holidays[].nominalDate`                                                | `string` | The holiday's own date, present only when a substitution moved the closure. |
| `holidays[].name`, `englishName`, `kind`, `scope`, `regions`, `flagDay` |          | As in [Holidays on a date](#holidays-on-a-date).                            |

`allRegions` lets one install serve staff in several subdivisions. Each entry's
`scope` and `regions` say where it applies.

### `listObservances({ year, allRegions? })`

Lists the year's observances, ascending, as `{ observances }`: every named day
that does not stop work, including every official flag day that is not already a
holiday. Each entry carries `date`, `name`, `englishName?`, `scope`, `regions?`
and `flagDay?`. `year` and `allRegions` work as they do for `listHolidays`.

### `listThemeDays({ year })`

Lists the year's theme days, ascending, as `{ themeDays }`, each
`{ date, name, englishName? }`. `classifyDay` reports the ones on a single date;
use this when a flow wants the whole year.

### `listNationalDays({ year })`

Lists every country's national day in a year, ascending by date and then by
country code, as `{ nationalDays }`: 229 entries across 195 countries. The list
is the same for every jurisdiction; the configured one sets only the language of
`countryName`.

```ts
await targets.almanac.listNationalDays({ year: 2026 });
// {
//   nationalDays: [
//     { date: '2026-01-01', country: 'CU', countryName: 'Kuba',
//       name: 'Liberation Day', nameLanguage: 'en' },
//     …
//     { date: '2026-05-17', country: 'NO', countryName: 'Norge' },
//     …
//   ],
// }
```

| Field          | Type     | Meaning                                                                                                                                     |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `date`         | `string` | `YYYY-MM-DD`. Several countries can share one: 1 January is Cuba's, Haiti's, Sudan's and Taiwan's.                                          |
| `country`      | `string` | ISO 3166-1 alpha-2 of the country whose day it is.                                                                                          |
| `countryName`  | `string` | Its name, localized into the jurisdiction's language where the runtime can, and in English otherwise. Build a greeting from this.           |
| `name`         | `string` | The day's own name, such as Constitution Day or Bastille Day. Absent on the 79 entries whose day has no name beyond "the national day".     |
| `nameLanguage` | `string` | The BCP 47 tag `name` is written in, usually `en`. Absent exactly when `name` is.                                                           |
| `recognition`  | `string` | `"limited"` on an entry the source marks as not a broadly recognized sovereign state. Absent otherwise. Filter on it to hide those entries. |

Build a greeting from `countryName`, which every entry has. For example, on 17
May a Swedish install gets `countryName: 'Norge'`, and the flow sends
`Grattis på nationaldagen, Norge!`.

## One install, one jurisdiction

Three parts of the format matter for countries other than Sweden: subdivisions,
substitute days and bounded calendars.

### Subdivisions

Many countries have holidays that only some subdivisions observe. Germany has
nine nationwide days and leaves the rest to each Land: Fronleichnam in six of
them, Buß- und Bettag in Sachsen alone. The United Kingdom has no single set:
Scotland takes 2 January and St Andrew's Day, has no Easter Monday, and puts its
summer bank holiday on the first Monday of August where England puts it on the
last.

A rule may carry `regions`, and the configured jurisdiction decides whether it
is in force:

| Configured          | In force                                           |
| ------------------- | -------------------------------------------------- |
| `DE`                | Rules with no `regions`: the nationwide set.       |
| `DE-BY`             | Those, plus rules whose `regions` include `DE-BY`. |
| `DE` + `allRegions` | Everything, each entry saying where it applies.    |

A subdivision is the finest level the format describes. A day observed by
individual towns, such as Fronleichnam in parts of Sachsen and Thüringen or
Augsburg's Friedensfest, is out of scope.

### Substitution

When a holiday falls on a day that is already off, Sweden and Germany lose it.
The United Kingdom moves the closure to the next working day. The United States
moves a Saturday holiday back to the Friday and a Sunday holiday forward to the
Monday. A country states its rule once in `substitution`, and a single day can
override it with `substitute`: Australia moves Australia Day off a weekend and
leaves Anzac Day where it falls.

The British rule cascades. With Christmas Day on a Saturday, the Monday is taken
for it and the Tuesday for Boxing Day, so where one day lands depends on where
the others landed. Days that keep their own date are placed first; the displaced
days then go, in calendar order, onto the next free working day.

`classifyDay` reports both ends:

```ts
await targets.almanac.classifyDay({ date: '2027-12-25' }); // a Saturday
// name: 'Christmas Day', dayOff: true (it is a Saturday),
// holidays: [{ …, observedOn: '2027-12-27' }]   ← the closure is elsewhere

await targets.almanac.classifyDay({ date: '2027-12-27' });
// name: 'Christmas Day', dayOff: true,
// holidays: [{ …, substituteFor: '2027-12-25' }]  ← why this day is off
```

`listHolidays` dates each entry on the closure and adds `nominalDate` when the
two differ. Keep two things in mind:

- Only a day that closes something moves, so an `optional` day never does.
- A closure can land in the neighboring calendar year. The United States
  observes New Year's Day on 31 December when the 1st is a Saturday, so that
  closure appears in the previous year's days off.

The flag follows the holiday, not the closure. A country that takes the Monday
off for a Saturday Christmas still flies the flag on the Saturday.

### A data horizon

A calendar stated as rules computes for any year, so `SE.json` declares no
bounds. A calendar that has to tabulate its dates declares `validFrom` and
`validUntil`, and every dated action throws for a date or year outside them.
This applies to holidays on the Hijri calendar, which are announced by
observation rather than computed.

## Adding a country

Add one JSON file under `src/data/`, one line in `src/data/index.ts`, and one
entry in the `jurisdiction` enum in `manifest.json`.

```json
{
  "country": "SE",
  "name": "Sweden",
  "language": "sv",
  "firstDayOfWeek": 1,
  "weekend": [6, 0],
  "days": [
    {
      "on": "01-01",
      "name": "Nyårsdagen",
      "kind": "statutory",
      "flagDay": true
    },
    {
      "on": "easter+39",
      "name": "Kristi himmelsfärdsdag",
      "kind": "statutory"
    },
    {
      "on": "saturday>=06-20",
      "name": "Midsommardagen",
      "kind": "statutory",
      "flagDay": true
    },
    { "on": "12-24", "name": "Julafton", "kind": "customary" },
    {
      "on": "06-06",
      "name": "Sveriges nationaldag",
      "kind": "statutory",
      "from": 2005
    }
  ],
  "observances": [
    { "on": "04-30", "name": "Valborgsmässoafton" },
    { "on": "sunday>=05-25", "name": "Mors dag" },
    { "on": "12-10", "name": "Nobeldagen", "flagDay": true },
    {
      "on": "sunday>=09-08",
      "name": "Val till Sveriges riksdag",
      "from": 2022,
      "every": 4
    }
  ],
  "names": {
    "01-02": ["Svea"],
    "12-13": ["Lucia"]
  }
}
```

The file's own fields:

| Field                      | Meaning                                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `country`, `name`          | ISO 3166-1 alpha-2 matching the file name, and the country's name.                                                        |
| `language`                 | BCP 47 tag of the language every `name` in the file is written in. Required.                                              |
| `firstDayOfWeek`           | 0 = Sunday. Required: Sweden and the United States both rest on `[6, 0]` but start their printed weeks on different days. |
| `weekend`                  | Weekday numbers that are not worked, 0 = Sunday. It must leave at least one weekday worked.                               |
| `substitution`             | `none` (default), `nextWorkday` or `nearestWorkday`.                                                                      |
| `regions`                  | `[{ code, name, language? }]`, each `code` prefixed with the country's own (`DE-BY`). Defaults to none.                   |
| `validFrom`, `validUntil`  | The years the file is correct for. Omit for a calendar stated as rules.                                                   |
| `days`                     | Holidays: what a date does to working hours. Only this table feeds `dayOff` and `listHolidays`.                           |
| `observances`, `themeDays` | The other two tables. See [What the four tables hold](#what-the-four-tables-hold). Optional.                              |
| `names`                    | Name days keyed by `MM-DD`. Omit in a country that keeps no list. Name days are fixed dates only.                         |

Besides `on` and `name`, a rule in any of the three tables may carry:

| Field                    | Meaning                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `englishName`            | Its name in English, where one is known. Never machine-translated.                                                  |
| `regions`                | The subdivisions observing it. Absent means the whole country does. Every code must appear in the file's `regions`. |
| `flagDay`                | An official flag-flying day.                                                                                        |
| `from`, `until`, `every` | Which years the rule is in force. See [Bounding a rule by year](#bounding-a-rule-by-year).                          |
| `kind`                   | `days` only, required: `statutory`, `customary` or `optional`.                                                      |
| `substitute`             | `days` only: overrides the country's `substitution` for this one day.                                               |

`parseCountry` in `src/calendar.ts` is the format's schema. It validates every
file when the bundle loads, so a typo throws an error naming the entry.

### Rule forms

An `on` value takes one of five forms, in `days`, `observances` or `themeDays`:

| Form                                   | Example                                              | Meaning                                                                                                        |
| -------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `MM-DD`                                | `12-25`                                              | A fixed date.                                                                                                  |
| `easter±N`                             | `easter-2`, `easter+39`, `easter`                    | Days from Western Easter Sunday, which is computed.                                                            |
| `<weekday><op>MM-DD`                   | `saturday>=06-20`, `sunday<=03-00`, `saturday~04-25` | A weekday relative to an anchor date. Three operators, below.                                                  |
| `equinox:<month>` / `solstice:<month>` | `equinox:march`, `solstice:december`                 | The date of the computed event. `equinox` takes `march` or `september`, `solstice` takes `june` or `december`. |
| `special:<slug>`                       | `special:ostronets-dag`                              | Calls a function in the country's own `Specials`. See below.                                                   |

The weekday form takes three operators:

| Operator | Meaning                                                                                  |
| -------- | ---------------------------------------------------------------------------------------- |
| `>=`     | The first such weekday on or after the anchor.                                           |
| `<=`     | The last such weekday on or before the anchor.                                           |
| `~`      | Whichever of the two is closer to the anchor. There is never a tie, since a week is odd. |

Both "nth weekday of a month" and "last weekday of a month" use `>=`. US
Thanksgiving is `thursday>=11-22`, the UK spring bank holiday is
`monday>=05-25`, and the EU's clock changes are `sunday>=03-25` and
`sunday>=10-25`.

Use `<=` for "last weekday of February", whose last day moves between the 28th
and the 29th. Write it against `03-00`: day `00` of a month is the last day of
the previous one, so "the last Sunday of February" is `sunday<=03-00` in every
year, leap years included.

Use `~` for "the Saturday nearest 25 April": `saturday~04-25`.

To move a fixed date off a weekend ("16 October, or the nearest weekday when it
falls on a weekend"), use the country's `substitution` policy for a holiday. For
an observance or theme day, write a `special:<slug>`; Sweden's Alla chefers dag
is one.

### `special:<slug>`

Some rules need real logic: an ISO week number, the nearest weekday to a fixed
date, the last full week of a month, the 256th day of the year. Write such a
rule as a pure `(year: number) => Date` function in the country's
`<code>.specials.ts` and reference it by slug from `days`, `observances` or
`themeDays`. Sweden's five are in
[`src/data/SE.specials.ts`](src/data/SE.specials.ts).

```json
{ "on": "special:ostronets-dag", "name": "Ostronets dag" }
```

Pass the country's `Specials`, a `Record<string, (year: number) => Date>`, as
the third argument to `parseCountry` in `src/data/index.ts`. `parseCountry`
checks every `special:<slug>` rule against it, so an unregistered slug throws
when the bundle loads. A country's one-off rules live in its own file and need
no change to `calendar.ts`.

### Bounding a rule by year

Three optional fields narrow which years a rule is in force:

| Field           | Meaning                                                                                                                                                        |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `from`, `until` | Inclusive year bounds. Sweden's nationaldag became a red day in 2005, and annandag pingst stopped being one after 2004. Both are in `SE.json`.                 |
| `every`         | Applies only every N years (2 or more), counted from `from`, which it therefore requires. Sweden's riksdagsval is a flag day held every fourth year from 2022. |

## The national-day collection

`src/data/national-days.json` is one flat table keyed by the country whose day
it is. It belongs to no jurisdiction.

```json
{
  "days": [
    { "country": "NO", "countryName": "Norway", "on": "05-17" },
    {
      "country": "FR",
      "countryName": "France",
      "on": "07-14",
      "names": { "en": "Bastille Day" }
    },
    {
      "country": "GB",
      "countryName": "United Kingdom",
      "on": "saturday>=06-15",
      "names": { "en": "King's Official Birthday" }
    },
    {
      "country": "TW",
      "countryName": "Taiwan",
      "on": "10-10",
      "names": { "en": "National Day" },
      "recognition": "limited"
    }
  ]
}
```

| Field           | Meaning                                                                                                                 |
| --------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `country`       | ISO 3166-1 alpha-2, uppercase. Required. Also what `Intl.DisplayNames` localizes.                                       |
| `countryName`   | The country's name in English. Required: it is the fallback wherever the runtime cannot localize.                       |
| `on`            | Required. Any rule form except `special:<slug>`, since the collection has no country's `Specials`.                      |
| `names`         | The day's own name, keyed by BCP 47 tag. Optional; when present, `en` is required, since every lookup falls back to it. |
| `recognition`   | `"limited"`, or absent. See below.                                                                                      |
| `from`, `until` | Inclusive year bounds, as in a country file.                                                                            |

`parseNationalDays` is the file's schema and runs when the bundle loads. A bad
code, an unparsable rule, a `names` without `en`, or the same country's day
stated twice throws an error naming the entry.

A name is looked up in three steps: the exact tag, then its primary subtag (so
an `nb-NO` install reads an `nb` name), then `en`. The tag that answered comes
back as `nameLanguage`. Every name in the collection is in English today, so
`nameLanguage` is `en`.

### Which places are in it

Sovereign states: the UN members, the two observer states, and a handful of
widely used entries with an ISO 3166-1 code that are neither. That makes 195
countries and 229 entries. Malta has five days, and 26 other countries have more
than one.

Dependencies and sub-national entities are not included. Åland, Guam, Bermuda,
Catalonia, Québec and Scotland each have a day, and none of them is a country's
national day. Ascension, Saint Helena and Tristan da Cunha also share the code
`SH` while observing three different days.

`recognition: "limited"` marks `CK`, `NU`, `TW` and `XK`, which the source flags
as not broadly recognized sovereign states. They are included; filter on the
field if an install should not show them.

### Gaps in the collection

- **Israel, the Maldives and Myanmar** are missing. Their national days follow
  the Hebrew, Hijri and Burmese calendars (5 Iyar, 1 Rabi' al-Awwal and 10
  Tazaungmon), which no `on` form states, and a fixed Gregorian date would be
  wrong in most years.
- **Bosnia and Herzegovina** is missing. Its two entities observe different days
  and the state has no agreed one, so the source lists the entities rather than
  the country.
- **No `sv` names.** Every `names` entry is English. A Swedish name can be added
  under the `sv` key as a data change.
- **79 entries have no name.** Their day has no name beyond "the national day"
  (Sweden's is "Sveriges nationaldag"), so they carry no `names` and a flow
  builds its text from `countryName`.

## Using it from a flow

Declare a target for the install, plus anything the flow drives. This flow runs
every morning, flies the flag on flag days, and sends name-day greetings and a
heads-up before a holiday through `pushover`:

```json
// manifest.json
"triggers": { "morning": { "type": "schedule", "schedule": { "at": "07:00" } } },
"targets": {
  "almanac": { "integration": "almanac", "actions": ["classifyDay"] },
  "pushover": { "integration": "pushover", "actions": ["sendNotification"] },
  "flagpole": {
    "integration": "homeassistant",
    "homeassistant": { "entity_id": "switch.flagpole" },
    "actions": ["switch.turn_on", "switch.turn_off"]
  }
}
```

```ts
export default {
  triggers: {
    morning: async ({ now, step, targets, status }) => {
      // now() gives month and day in the site timezone but no year, and its
      // `iso` is UTC, so near midnight the two can name different days.
      // Formatting the instant in the site timezone gives year, month and day
      // from one source.
      const date = await step.run('today', () => {
        const { iso, timezone } = now();
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone: timezone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).formatToParts(new Date(iso));
        const p = (t: string) => parts.find((x) => x.type === t)!.value;
        return `${p('year')}-${p('month')}-${p('day')}`;
      });

      const today = await targets.almanac.classifyDay({ date });

      await step.run('flag', () =>
        today.flagDay
          ? targets.flagpole.switchTurnOn()
          : targets.flagpole.switchTurnOff(),
      );

      // `names` is absent where the jurisdiction keeps no name-day list.
      const names = today.names ?? [];
      if (names.length > 0) {
        await step.run('names', () =>
          targets.pushover.sendNotification({
            message: `Grattis ${names.join(' och ')}!`,
          }),
        );
      }

      if (today.eveOfHoliday) {
        await step.run('eve', () =>
          targets.pushover.sendNotification({
            message: 'Ledigt imorgon: sista chansen att boka.',
          }),
        );
      }

      return status.ok(today.workday ? 'workday' : 'day off');
    },
  },
} satisfies Flow;
```

`classifyDay` takes the date as a parameter rather than reading a clock. The
flow computes the date inside `step.run`, so a replay asks about the same date.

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

The test suite runs the calendar engine directly. It checks every day of the
recorded years against `test/se-official.json`, a captured answer from the
sholiday.faboul.se Swedish holiday API covering days off, eves, bridge days and
flag days, so it runs offline.

`manifest.json` is the contract: after you change it, run `npm run types` and
commit the regenerated `types/`. See `AGENTS.md`.
