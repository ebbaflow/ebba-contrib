/**
 * The calendar engine: turns a country's rule list into concrete dates and
 * classifies a single day. Pure — no clock, no network, no host calls — so a
 * flow gets the same answer on a replay as it did on the original run.
 */

/**
 * What a day does to working hours.
 *
 * - `statutory` — a legal day off: a Swedish *röd dag*, a German *gesetzlicher
 *   Feiertag*, a British bank holiday.
 * - `customary` — no law protects it, but the country stops anyway. Julafton,
 *   midsommarafton, nyårsafton; 24 and 31 December in Germany.
 * - `optional` — recognized, but generally worked. A restricted holiday an
 *   employee may take one of, or a day only part of the labor market keeps.
 *   It does *not* make `dayOff` true.
 *
 * Half-days are not a kind. Every Swedish half-day is the day before a day
 * off, so it is derived rather than listed — see `eveOfHoliday`.
 */
export type Kind = "statutory" | "customary" | "optional";

/** Whether the whole country observes a day, or only some subdivisions. */
export type Scope = "national" | "regional";

/**
 * What a jurisdiction does when a day off lands on a day that is already off.
 *
 * - `none` — nothing; the holiday is simply lost. Sweden and Germany.
 * - `nextWorkday` — the closure moves forward to the next working day, and
 *   *cascades*: with Christmas Day on a Saturday the United Kingdom takes the
 *   Monday for it and the Tuesday for Boxing Day.
 * - `nearestWorkday` — back to the Friday from a Saturday, forward to the
 *   Monday from a Sunday. The United States federal rule, which is why a New
 *   Year's Day closure can land in the previous calendar year.
 *
 * Only a day that closes anything moves: an `optional` day has no closure to
 * shift, so it stays on its own date whatever this says.
 */
export type Substitution = "none" | "nextWorkday" | "nearestWorkday";

/** One dated rule in a country file, whatever table it appears in. */
export interface DatedRule {
  /**
   * A rule in one of the five forms `resolve` accepts: `MM-DD`, `easter±N`,
   * `<weekday><op>MM-DD`, `equinox:<month>` / `solstice:<month>`, or
   * `special:<slug>`.
   */
  on: string;
  /** The day's name in the jurisdiction's own language. */
  name: string;
  /**
   * Its name in English, where the country file carries one. Never
   * machine-translated; a flow that finds nothing here falls back to `name`.
   */
  englishName?: string;
  /**
   * The ISO 3166-2 subdivisions that observe it. Absent means the whole
   * country does. Every code here must appear in the file's own `regions`
   * table; `parseCountry` checks, so a typo fails at load rather than giving
   * a holiday to nobody.
   */
  regions?: string[];
  /** First year the rule applies, inclusive. Omit for "always". */
  from?: number;
  /** Last year the rule applies, inclusive. Omit for "always". */
  until?: number;
  /**
   * Applies only every N years, counting from `from` — which `every` therefore
   * requires. It exists for elections: Sweden's riksdagsval is an official
   * flag day, held on the second Sunday of September every fourth year.
   *
   * This narrows *which years a rule applies to*; it is not a form of `on`,
   * which still resolves a rule within one year.
   */
  every?: number;
  /**
   * An official flag-flying day. Orthogonal to whether the day is off: 1 January
   * is both, FN-dagen is only a flag day, and midsommarafton is neither.
   */
  flagDay?: boolean;
}

/** A rule in the `days` table: one that says what the day does to work. */
export interface CountryDay extends DatedRule {
  kind: Kind;
  /**
   * Overrides the country's own `substitution` for this one day. Australia
   * moves Australia Day off a weekend and leaves Anzac Day where it falls, so
   * `"none"` is a meaningful value here.
   */
  substitute?: Substitution;
}

/** One subdivision a country file can answer for. */
export interface Region {
  /** ISO 3166-2, e.g. `DE-BY`. Must start with the country's own code. */
  code: string;
  name: string;
  /**
   * BCP 47, for a subdivision that does not speak the country's default
   * language, as in Switzerland and Belgium.
   */
  language?: string;
}

export interface Country {
  /** ISO 3166-1 alpha-2, matching the file name. */
  country: string;
  name: string;
  /**
   * BCP 47 tag of the language every `name` in this file is written in. A
   * country with several official languages states its default here and lets
   * a `regions` entry override it.
   */
  language: string;
  /**
   * The weekday a printed calendar starts on, 0 = Sunday. Declared rather
   * than derived from `weekend`, because Sweden and the United States both
   * rest on `[6, 0]` and disagree about this.
   */
  firstDayOfWeek: number;
  /** Weekday numbers that are not working days, 0 = Sunday. */
  weekend: number[];
  /** What this country does with a day off that lands on a day already off. */
  substitution: Substitution;
  /**
   * The subdivisions this file can answer for; empty for a country whose
   * calendar is uniform. This is also the format's finest granularity: a day
   * observed *below* subdivision level, such as Fronleichnam in individual
   * Gemeinden of Sachsen or a Scottish council's local holiday, is out of
   * scope.
   */
  regions: Region[];
  /** First year this file is claimed correct for. Absent means "any". */
  validFrom?: number;
  /**
   * Last year this file is claimed correct for, beyond which every dated
   * question throws. Absent for a calendar stated as rules, which computes
   * forever. Present for one that has to tabulate its dates, as anything
   * following the Hijri calendar does, where an empty answer past the end of
   * the table would be wrong.
   */
  validUntil?: number;
  /** The working-hours calendar: days that are off. */
  days: CountryDay[];
  /**
   * Named days that do *not* change working hours — Valborgsmässoafton,
   * Nobeldagen, mors dag. Kept out of `days` so they stay out of
   * `listHolidays` and never affect `dayOff`.
   */
  observances: DatedRule[];
  /**
   * Named days celebrated but not officially observed, declared by no
   * authority.
   */
  themeDays: DatedRule[];
  /**
   * Name days, keyed by `MM-DD`. Fixed dates only: every name day in every
   * country shipped here is a fixed date. Supporting a list whose name days
   * move with Easter, as the Orthodox lists do, means changing this lookup.
   */
  names: Record<string, string[]>;
  /**
   * The country's own `special:<slug>` functions, keyed by slug — see
   * `Specials` and the fifth `on` form in `resolve`. Not part of the JSON:
   * attached alongside it when the country is loaded, since a function isn't
   * something `parseCountry` can validate out of raw JSON.
   */
  specials: Specials;
}

/**
 * A country's one-off rules that don't fit the other four `on` forms: ISO
 * week numbers, moving a date off a weekend, "last full week". Keyed by the
 * slug a `special:<slug>` rule names. Each function must be pure in `year`
 * (same input, same output), since nothing bounds which years it may be
 * asked about.
 */
export type Specials = Record<string, (year: number) => Date>;

/**
 * What one install answers for: a country file, plus at most one subdivision
 * of it.
 *
 * `DE` and `DE-BY` read the same country file and give different answers,
 * so every query below takes a jurisdiction rather than a `Country`: a bare
 * country file cannot say whether Fronleichnam is a day off.
 */
export interface Jurisdiction {
  /** The configured code: `SE`, or `DE-BY`. */
  code: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
  /**
   * ISO 3166-2. Absent when the install answers for the country as a whole,
   * which means its nationwide days and no subdivision's own.
   */
  region?: string;
  /** The country file this jurisdiction reads. */
  calendar: Country;
}

/** A resolved holiday: a rule applied to a specific year. */
export interface Occurrence {
  /**
   * The date the jurisdiction is actually closed, `YYYY-MM-DD`: the
   * substitute day wherever one moved. Everything that asks whether a date is
   * off reads this one.
   */
  date: string;
  /**
   * The holiday's own date, present only when substitution moved the closure
   * off it: Christmas Day 2027 falls on a Saturday, so the United Kingdom has
   * `date` 2027-12-27 and `nominalDate` 2027-12-25.
   */
  nominalDate?: string;
  name: string;
  englishName?: string;
  kind: Kind;
  scope: Scope;
  /** The subdivisions observing it. Present only when `scope` is `regional`. */
  regions?: string[];
  /**
   * True when the date is also an official flag day. Absent, not false, in a
   * country with no official flag-flying calendar, so a flow can tell "the
   * flag is not flown today" from "this country has no flag days".
   */
  flagDay?: boolean;
}

/** A resolved observance: a named day that does not change working hours. */
export interface ObservanceOn {
  /** `YYYY-MM-DD`. */
  date: string;
  name: string;
  englishName?: string;
  scope: Scope;
  /** The subdivisions marking it. Present only when `scope` is `regional`. */
  regions?: string[];
  /** See `Occurrence.flagDay`. */
  flagDay?: boolean;
}

/** A resolved theme day: a named day that is celebrated but not officially observed. */
export interface ThemeDayOn {
  /** `YYYY-MM-DD`. */
  date: string;
  name: string;
  englishName?: string;
}

/**
 * One country's national day, as the shared collection states it.
 *
 * Not a `DatedRule`, because it is not a fact about the jurisdiction asking:
 * Norway's 17 May is the same date whichever install asks. One collection
 * serves every country file.
 */
export interface NationalDay {
  /** The country whose day it is. ISO 3166-1 alpha-2. */
  country: string;
  /**
   * That country's name in English: the fallback for a display language the
   * runtime cannot localize into, so the table gives a usable answer without
   * ICU data.
   */
  countryName: string;
  /** A rule, in the forms every other table uses except `special:<slug>`. */
  on: string;
  /**
   * The day's own name, keyed by BCP 47 tag: `{ "en": "Constitution Day" }`.
   *
   * Keyed by language, since a German and an Austrian install both read
   * `de`. `en` is required when the field is present; every other tag is
   * optional and never machine-translated. Absent for the entries whose day
   * has no name beyond "the national day".
   */
  names?: Record<string, string>;
  /**
   * Present on an entry the source marks as not a broadly recognized
   * sovereign state. The entry is kept, and a flow that should not show it
   * filters on this field.
   */
  recognition?: "limited";
  /** First year the day is observed, inclusive. Omit for "always". */
  from?: number;
  /** Last year it was observed, inclusive. Omit for "always". */
  until?: number;
}

/** A resolved national day: an entry applied to a specific year. */
export interface NationalDayOn {
  /** `YYYY-MM-DD`. */
  date: string;
  /** ISO 3166-1 alpha-2 of the country whose day it is. */
  country: string;
  /**
   * Its name, in the asking jurisdiction's language where the runtime can
   * localize it and in English otherwise. Build a greeting from this:
   * "Norges nationaldag" is `countryName` plus a word the flow already knows,
   * so it works whether or not the entry has a `name`.
   */
  countryName: string;
  /** The day's own name. Absent where the collection carries none. */
  name?: string;
  /**
   * The BCP 47 tag `name` is written in — not always the one asked for, since
   * most entries carry English only. Absent exactly when `name` is.
   */
  nameLanguage?: string;
  /** See `NationalDay.recognition`. */
  recognition?: "limited";
}

/**
 * The four points of the moon's synodic cycle. English literal values, not
 * the country's own language, matching `Kind` — this is machine-readable, and
 * a flow that wants to display "Nymåne" translates the value itself.
 */
export type MoonPhase = "newMoon" | "firstQuarter" | "fullMoon" | "lastQuarter";

/** A resolved moon phase: the moment one of the four falls on a date. */
export interface MoonPhaseOn {
  /** `YYYY-MM-DD`. */
  date: string;
  phase: MoonPhase;
}

/** A resolved equinox or solstice: the date one of the four falls on. */
export interface SolarEventOn {
  /** `YYYY-MM-DD`. */
  date: string;
  event: SolarEvent;
}

const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

const DAY_MS = 86_400_000;

/**
 * Every date here is a UTC midnight standing for a civil date, never an
 * instant. The caller passes `YYYY-MM-DD` and gets `YYYY-MM-DD` back, so no
 * timezone enters the calculation and day arithmetic can be a plain
 * millisecond add.
 */
function utc(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * DAY_MS);
}

/**
 * Gregorian Easter Sunday, by the Anonymous Gregorian algorithm (Meeus/Jones/
 * Butcher), exact for every year in the Gregorian calendar.
 *
 * Western Easter only. A country on the Julian computus (Orthodox Easter)
 * needs a second rule prefix: the two dates differ by up to five weeks.
 */
export function easter(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return utc(year, Math.floor(n / 31), (n % 31) + 1);
}

const DEG = Math.PI / 180;
const sinDeg = (x: number): number => Math.sin(x * DEG);
const cosDeg = (x: number): number => Math.cos(x * DEG);

/**
 * Converts a Julian (Ephemeris) Day to the UTC calendar date it falls on.
 * Terrestrial Time currently runs under a minute ahead of UT, which this
 * ignores: negligible next to the whole-day precision every date in this
 * format is reported at. Meeus, "Astronomical Algorithms" (2nd ed.), ch. 7,
 * run in reverse.
 */
function julianDayToUTCDate(jde: number): Date {
  const z = Math.floor(jde + 0.5);
  const alpha = Math.floor((z - 1867216.25) / 36524.25);
  const a = z < 2299161 ? z : z + 1 + alpha - Math.floor(alpha / 4);
  const b = a + 1524;
  const c = Math.floor((b - 122.1) / 365.25);
  const d = Math.floor(365.25 * c);
  const e = Math.floor((b - d) / 30.6001);
  const day = Math.floor(b - d - Math.floor(30.6001 * e));
  const month = e < 14 ? e - 1 : e - 13;
  const year = month > 2 ? c - 4716 : c - 4715;
  return utc(year, month, day);
}

/**
 * The four turning points of the solar year, named by *month* rather than by
 * season: the spring equinox is in March in Stockholm and in September in
 * Santiago. Machine-readable English literals, like `MoonPhase` and `Kind`;
 * a flow that wants "Vårdagjämning" translates the value itself.
 */
export type SolarEvent =
  | "marchEquinox"
  | "juneSolstice"
  | "septemberEquinox"
  | "decemberSolstice";

/**
 * Maps the two rule words to the one of four events they name. The keys are
 * exactly the rule strings a country file may write; anything else — like
 * "equinox:june", which does not occur — is refused by both `resolve` and
 * `parseCountry` against this same table.
 */
const SOLAR_EVENTS: Record<string, SolarEvent> = {
  "equinox:march": "marchEquinox",
  "equinox:september": "septemberEquinox",
  "solstice:june": "juneSolstice",
  "solstice:december": "decemberSolstice",
};

const SOLAR_EVENT_RULE =
  /^(?:equinox|solstice):(?:march|june|september|december)$/;

/**
 * Periodic correction terms for the equinoxes and solstices — Meeus table
 * 27.A. The sum is in units of 0.00001°, divided by `deltaLambda` before being
 * added to the mean JDE.
 */
const EQUINOX_TERMS: readonly [number, number, number][] = [
  [485, 324.96, 1934.136],
  [203, 337.23, 32964.467],
  [199, 342.08, 20.186],
  [182, 27.85, 445267.112],
  [156, 73.14, 45036.886],
  [136, 171.52, 22518.443],
  [77, 222.54, 65928.934],
  [74, 296.72, 3034.906],
  [70, 243.58, 9037.513],
  [58, 119.81, 33718.147],
  [52, 297.17, 150.678],
  [50, 21.02, 2281.226],
  [45, 247.54, 29929.562],
  [44, 325.15, 31555.956],
  [29, 60.93, 4443.417],
  [18, 155.12, 67555.328],
  [17, 288.79, 4562.452],
  [16, 198.04, 62894.029],
  [14, 199.76, 31436.921],
  [12, 95.39, 14577.848],
  [12, 287.11, 31931.756],
  [12, 320.81, 34777.259],
  [9, 227.73, 1222.114],
  [8, 15.45, 16859.074],
];

/**
 * The instant of an equinox or solstice in `year`, as a UTC calendar date.
 * Meeus's low-precision method (ch. 27), accurate to under a minute from
 * 1000 to 3000 CE.
 */
function solarEvent(event: SolarEvent, year: number): Date {
  const y = (year - 2000) / 1000;
  const jde0 =
    event === "marchEquinox"
      ? 2451623.80984 +
        365242.37404 * y +
        0.05169 * y ** 2 -
        0.00411 * y ** 3 -
        0.00057 * y ** 4
      : event === "juneSolstice"
        ? 2451716.56767 +
          365241.62603 * y +
          0.00325 * y ** 2 +
          0.00888 * y ** 3 -
          0.0003 * y ** 4
        : event === "septemberEquinox"
          ? 2451810.21715 +
            365242.01767 * y -
            0.11575 * y ** 2 +
            0.00337 * y ** 3 +
            0.00078 * y ** 4
          : 2451900.05952 +
            365242.74049 * y -
            0.06223 * y ** 2 -
            0.00823 * y ** 3 +
            0.00032 * y ** 4;

  const t = (jde0 - 2451545.0) / 36525;
  const w = 35999.373 * t - 2.47;
  const deltaLambda = 1 + 0.0334 * cosDeg(w) + 0.0007 * cosDeg(2 * w);
  const s = EQUINOX_TERMS.reduce(
    (sum, [amp, phase, rate]) => sum + amp * cosDeg(phase + rate * t),
    0,
  );

  return julianDayToUTCDate(jde0 + (0.00001 * s) / deltaLambda);
}

/**
 * One quarter-lunation's worth of periodic corrections to the mean phase
 * time, and the planetary terms common to all four phases — Meeus ch. 49.
 * `k` is the lunation number counted from the New Moon of 2000-01-06; its
 * fractional part (0, .25, .5, .75) says which of the four phases this is.
 */
function moonPhaseAt(k: number): { jde: number; phase: MoonPhase } {
  const t = k / 1236.85;
  const jde0 =
    2451550.09766 +
    29.530588861 * k +
    0.00015437 * t ** 2 -
    0.00000015 * t ** 3 +
    0.00000000073 * t ** 4;

  const e = 1 - 0.002516 * t - 0.0000074 * t ** 2;
  const m = 2.5534 + 29.1053567 * k - 0.0000014 * t ** 2 - 0.00000011 * t ** 3;
  const mPrime =
    201.5643 +
    385.81693528 * k +
    0.0107582 * t ** 2 +
    0.00001238 * t ** 3 -
    0.000000058 * t ** 4;
  const f =
    160.7108 +
    390.67050284 * k -
    0.0016118 * t ** 2 -
    0.00000227 * t ** 3 +
    0.000000011 * t ** 4;
  const omega =
    124.7746 - 1.56375588 * k + 0.0020672 * t ** 2 + 0.00000215 * t ** 3;

  const planetary =
    0.000325 * sinDeg(299.77 + 0.107408 * k - 0.009173 * t ** 2) +
    0.000165 * sinDeg(251.88 + 0.016321 * k) +
    0.000164 * sinDeg(251.83 + 26.651886 * k) +
    0.000126 * sinDeg(349.42 + 36.412478 * k) +
    0.00011 * sinDeg(84.66 + 18.206239 * k) +
    0.000062 * sinDeg(141.74 + 53.303771 * k) +
    0.00006 * sinDeg(207.14 + 2.453732 * k) +
    0.000056 * sinDeg(154.84 + 7.30686 * k) +
    0.000047 * sinDeg(34.52 + 27.261239 * k) +
    0.000042 * sinDeg(207.19 + 0.121824 * k) +
    0.00004 * sinDeg(291.34 + 1.844379 * k) +
    0.000037 * sinDeg(161.72 + 24.198154 * k) +
    0.000035 * sinDeg(239.56 + 25.513099 * k) +
    0.000023 * sinDeg(331.55 + 3.592518 * k);

  const cycle = k - Math.floor(k);
  const near = (target: number) => Math.abs(cycle - target) < 1e-6;

  if (near(0) || near(1)) {
    const correction =
      -0.4072 * sinDeg(mPrime) +
      0.17241 * e * sinDeg(m) +
      0.01608 * sinDeg(2 * mPrime) +
      0.01039 * sinDeg(2 * f) +
      0.00739 * e * sinDeg(mPrime - m) -
      0.00514 * e * sinDeg(mPrime + m) +
      0.00208 * e ** 2 * sinDeg(2 * m) -
      0.00111 * sinDeg(mPrime - 2 * f) -
      0.00057 * sinDeg(mPrime + 2 * f) +
      0.00056 * e * sinDeg(2 * mPrime + m) -
      0.00042 * sinDeg(3 * mPrime) +
      0.00042 * e * sinDeg(m + 2 * f) +
      0.00038 * e * sinDeg(m - 2 * f) -
      0.00024 * e * sinDeg(2 * mPrime - m) -
      0.00017 * sinDeg(omega) -
      0.00007 * sinDeg(mPrime + 2 * m) +
      0.00004 * sinDeg(2 * mPrime - 2 * f) +
      0.00004 * sinDeg(3 * m) +
      0.00003 * sinDeg(mPrime + m - 2 * f) +
      0.00003 * sinDeg(2 * mPrime + 2 * f) -
      0.00003 * sinDeg(mPrime + m + 2 * f) +
      0.00003 * sinDeg(mPrime - m + 2 * f) -
      0.00002 * sinDeg(mPrime - m - 2 * f) -
      0.00002 * sinDeg(3 * mPrime + m) +
      0.00002 * sinDeg(4 * mPrime);
    return { jde: jde0 + correction + planetary, phase: "newMoon" };
  }

  if (near(0.5)) {
    const correction =
      -0.40614 * sinDeg(mPrime) +
      0.17302 * e * sinDeg(m) +
      0.01614 * sinDeg(2 * mPrime) +
      0.01043 * sinDeg(2 * f) +
      0.00734 * e * sinDeg(mPrime - m) -
      0.00515 * e * sinDeg(mPrime + m) +
      0.00209 * e ** 2 * sinDeg(2 * m) -
      0.00111 * sinDeg(mPrime - 2 * f) -
      0.00057 * sinDeg(mPrime + 2 * f) +
      0.00056 * e * sinDeg(2 * mPrime + m) -
      0.00042 * sinDeg(3 * mPrime) +
      0.00042 * e * sinDeg(m + 2 * f) +
      0.00038 * e * sinDeg(m - 2 * f) -
      0.00024 * e * sinDeg(2 * mPrime - m) -
      0.00017 * sinDeg(omega) -
      0.00007 * sinDeg(mPrime + 2 * m) +
      0.00004 * sinDeg(2 * mPrime - 2 * f) +
      0.00004 * sinDeg(3 * m) +
      0.00003 * sinDeg(mPrime + m - 2 * f) +
      0.00003 * sinDeg(2 * mPrime + 2 * f) -
      0.00003 * sinDeg(mPrime + m + 2 * f) +
      0.00003 * sinDeg(mPrime - m + 2 * f) -
      0.00002 * sinDeg(mPrime - m - 2 * f) -
      0.00002 * sinDeg(3 * mPrime + m) +
      0.00002 * sinDeg(4 * mPrime);
    return { jde: jde0 + correction + planetary, phase: "fullMoon" };
  }

  // Quarters (cycle .25 or .75) carry their own term set plus a signed `w`
  // that breaks the symmetry between the first and the last.
  const correction =
    -0.62801 * sinDeg(mPrime) +
    0.17172 * e * sinDeg(m) -
    0.01183 * e * sinDeg(mPrime + m) +
    0.00862 * sinDeg(2 * mPrime) +
    0.00804 * sinDeg(2 * f) +
    0.00454 * e * sinDeg(mPrime - m) +
    0.00204 * e ** 2 * sinDeg(2 * m) -
    0.0018 * sinDeg(mPrime - 2 * f) -
    0.0007 * sinDeg(mPrime + 2 * f) -
    0.0004 * sinDeg(3 * mPrime) -
    0.00034 * e * sinDeg(2 * mPrime - m) +
    0.00032 * e * sinDeg(m + 2 * f) +
    0.00032 * e * sinDeg(m - 2 * f) -
    0.00028 * e ** 2 * sinDeg(mPrime + 2 * m) +
    0.00027 * e * sinDeg(2 * mPrime + m) -
    0.00017 * sinDeg(omega) -
    0.00005 * sinDeg(mPrime - m - 2 * f) +
    0.00004 * sinDeg(2 * mPrime + 2 * f) -
    0.00004 * sinDeg(mPrime + m + 2 * f) +
    0.00004 * sinDeg(mPrime - 2 * m) +
    0.00003 * sinDeg(mPrime + m - 2 * f) +
    0.00003 * sinDeg(3 * m) +
    0.00002 * sinDeg(2 * mPrime - 2 * f) +
    0.00002 * sinDeg(mPrime - m + 2 * f) -
    0.00002 * sinDeg(3 * mPrime + m);

  const w =
    0.00306 -
    0.00038 * e * cosDeg(m) +
    0.00026 * cosDeg(mPrime) -
    0.00002 * cosDeg(mPrime - m) +
    0.00002 * cosDeg(mPrime + m) +
    0.00002 * cosDeg(2 * f);

  const firstQuarter = near(0.25);
  return {
    jde: jde0 + correction + (firstQuarter ? w : -w) + planetary,
    phase: firstQuarter ? "firstQuarter" : "lastQuarter",
  };
}

/**
 * Every moon phase falling within `year`, ascending — about 12.4 synodic
 * months' worth, so around 49–50 entries of new, first-quarter, full and
 * last-quarter mixed together. The same for every country, so it takes no
 * `Country`.
 *
 * `k0` starts 3 lunations before the year and the walk runs 70 quarter-steps
 * (~17.5 lunations, ~1.4 years) forward, which brackets any calendar year;
 * phases outside the year are filtered out.
 */
export function moonPhasesIn(year: number): MoonPhaseOn[] {
  const k0 = Math.floor((year - 2000) * 12.3685) - 3;
  const results: MoonPhaseOn[] = [];
  for (let i = 0; i < 70; i++) {
    const { jde, phase } = moonPhaseAt(k0 + i * 0.25);
    const date = iso(julianDayToUTCDate(jde));
    if (date.slice(0, 4) === String(year)) results.push({ date, phase });
  }
  return results.sort(byDate);
}

/**
 * The four equinoxes and solstices of `year`, ascending.
 *
 * The solar counterpart of `moonPhasesIn`, and country-independent for the
 * same reason: every jurisdiction shares the March equinox. `resolve` also
 * accepts `equinox:march` as an `on` form, so a country can put a holiday or
 * observance on the equinox (Japan's Vernal Equinox Day, Nowruz).
 */
export function solarEventsIn(year: number): SolarEventOn[] {
  return Object.values(SOLAR_EVENTS)
    .map((event) => ({ date: iso(solarEvent(event, year)), event }))
    .sort(byDate);
}

const FIXED = /^(\d{2})-(\d{2})$/;
const EASTER = /^easter(?:([+-]\d+))?$/;

/**
 * `>=` first such weekday on or after the anchor, `<=` last on or before it,
 * `~` whichever of those two is nearer (never a tie: the two distances always
 * sum to 7, which is odd). `00` is a valid anchor day, meaning the last day
 * of the *previous* month — `Date.UTC`'s own rollunder, not special-cased
 * here — which is how `sunday<=03-00` states "the last Sunday of February"
 * without knowing whether the year is a leap year.
 */
const WEEKDAY_RULE = /^([a-z]+)(>=|<=|~)(\d{2})-(\d{2})$/;
const SPECIAL_RULE = /^special:([a-z0-9-]+)$/;

/**
 * Applies one rule to one year.
 *
 * Five forms: a fixed `MM-DD`, an Easter offset, a weekday relative to an
 * anchor date, `equinox:<month>` / `solstice:<month>`, and `special:<slug>`.
 *
 * The weekday form has three operators. "nth weekday of a month" and "last
 * weekday of a month" are both `>=`: the 4th Thursday of November is
 * `thursday>=11-22`, the last Monday of May is `monday>=05-25`. `<=` searches
 * backward, for "last Sunday of February" (`sunday<=03-00`, where day `00`
 * is the last day of February in any year). `~` picks whichever of the two
 * is closer, for "the Saturday nearest 25 April".
 *
 * `special:<slug>` calls a pure function from the country's own `Specials`,
 * for a rule that needs its own logic: an ISO week number, moving a date off
 * a weekend, "last full week". `specials` comes from the caller because
 * `resolve` is country-agnostic.
 */
export function resolve(
  rule: string,
  year: number,
  specials: Specials = {},
): Date {
  const fixed = FIXED.exec(rule);
  if (fixed) return utc(year, Number(fixed[1]), Number(fixed[2]));

  const off = EASTER.exec(rule);
  if (off) return addDays(easter(year), off[1] ? Number(off[1]) : 0);

  const wd = WEEKDAY_RULE.exec(rule);
  if (wd) {
    const [, name, op, mm, dd] = wd;
    const target = WEEKDAYS.indexOf(name);
    if (target < 0)
      throw new Error(`almanac: unknown weekday in rule "${rule}"`);
    const anchor = utc(year, Number(mm), Number(dd));
    const forward = addDays(anchor, (target - anchor.getUTCDay() + 7) % 7);
    if (op === ">=") return forward;
    const backward = addDays(anchor, -((anchor.getUTCDay() - target + 7) % 7));
    if (op === "<=") return backward;
    const anchorTime = anchor.getTime();
    return anchorTime - backward.getTime() <= forward.getTime() - anchorTime
      ? backward
      : forward;
  }

  if (SOLAR_EVENT_RULE.test(rule)) {
    const event = SOLAR_EVENTS[rule];
    if (!event)
      throw new Error(
        `almanac: "${rule}"; equinox is march/september, solstice is june/december`,
      );
    return solarEvent(event, year);
  }

  const special = SPECIAL_RULE.exec(rule);
  if (special) {
    const fn = specials[special[1]];
    if (!fn)
      throw new Error(`almanac: no special rule registered for "${rule}"`);
    return fn(year);
  }

  throw new Error(`almanac: unparsable rule "${rule}"`);
}

/**
 * What is wrong with an `on` value, or `undefined` when nothing is.
 *
 * Shared by `parseCountry` and `parseNationalDays` so both tables accept
 * exactly the same forms.
 */
function ruleFormProblem(on: string, specials: Specials): string | undefined {
  const wd = WEEKDAY_RULE.exec(on);
  if (wd) {
    return WEEKDAYS.includes(wd[1]) ? undefined : `names no weekday "${wd[1]}"`;
  }
  if (SOLAR_EVENT_RULE.test(on)) {
    return on in SOLAR_EVENTS
      ? undefined
      : `has "${on}"; equinox is march/september, solstice is june/december`;
  }
  const special = SPECIAL_RULE.exec(on);
  if (special) {
    return special[1] in specials
      ? undefined
      : `has "${on}"; no special rule registered for "${special[1]}"`;
  }
  if (FIXED.test(on) || EASTER.test(on)) return undefined;
  return `has an unparsable rule "${on}"`;
}

const KINDS: readonly string[] = ["statutory", "customary", "optional"];
const SUBSTITUTIONS: readonly string[] = [
  "none",
  "nextWorkday",
  "nearestWorkday",
];

/**
 * Validates a country file and hands back the typed value.
 *
 * `resolveJsonModule` types an imported `SE.json` structurally (`kind` comes
 * out as `string`, not `Kind`), so this checks every field and turns a typo
 * into an error naming the offending entry. It is the country format's
 * schema, and the one place that states it.
 *
 * `specials` cannot live in JSON, so it comes from the caller (see
 * `src/data/index.ts`) and is attached to the result. Every
 * `special:<slug>` rule is checked against it here, so a slug with no
 * matching function fails at load, not at first use.
 */
export function parseCountry(
  raw: unknown,
  code: string,
  specials: Specials = {},
): Country {
  const at = (msg: string): never => {
    throw new Error(`almanac: ${code}.json ${msg}`);
  };
  if (typeof raw !== "object" || raw === null) return at("is not an object");

  const c = raw as Record<string, unknown>;
  if (c.country !== code) at(`declares country "${String(c.country)}"`);
  if (typeof c.name !== "string") at("has no name");
  if (
    !Array.isArray(c.weekend) ||
    !c.weekend.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
  ) {
    at("has a weekend that is not a list of weekday numbers 0-6");
  }
  // Every walk in this file terminates because some weekday is workable.
  if (new Set(c.weekend as number[]).size > 6) {
    at("has every weekday in its weekend, so it has no working days");
  }
  if (typeof c.language !== "string" || c.language === "") {
    at('has no language; expected a BCP 47 tag such as "sv"');
  }
  if (
    !Number.isInteger(c.firstDayOfWeek) ||
    (c.firstDayOfWeek as number) < 0 ||
    (c.firstDayOfWeek as number) > 6
  ) {
    at("has no firstDayOfWeek; expected 0 = Sunday through 6 = Saturday");
  }
  if (
    c.substitution !== undefined &&
    !SUBSTITUTIONS.includes(c.substitution as string)
  ) {
    at(
      `has substitution "${String(c.substitution)}"; expected ${SUBSTITUTIONS.join(", ")}`,
    );
  }
  const substitution = (c.substitution as Substitution | undefined) ?? "none";

  for (const key of ["validFrom", "validUntil"] as const) {
    if (c[key] !== undefined && !Number.isInteger(c[key])) {
      at(`has a ${key} that is not a whole year`);
    }
  }
  if (
    typeof c.validFrom === "number" &&
    typeof c.validUntil === "number" &&
    c.validFrom > c.validUntil
  ) {
    at("has a validFrom after its validUntil");
  }

  if (c.regions !== undefined && !Array.isArray(c.regions)) {
    at("has a regions that is not a list");
  }
  const regions = ((c.regions as unknown[]) ?? []).map((r, i): Region => {
    const where = `regions[${i}]`;
    if (typeof r !== "object" || r === null) at(`${where} is not an object`);
    const e = r as Record<string, unknown>;
    // Prefixed with the country's own code, because that is what makes a
    // region code answerable on its own: `DE-BY` names the file to read.
    if (typeof e.code !== "string" || !e.code.startsWith(`${code}-`)) {
      at(
        `${where} has code "${String(e.code)}"; expected ISO 3166-2 under ${code}, e.g. ${code}-XX`,
      );
    }
    if (typeof e.name !== "string") at(`${where} has no name`);
    if (e.language !== undefined && typeof e.language !== "string") {
      at(`${where} has a language that is not a string`);
    }
    return {
      code: e.code as string,
      name: e.name as string,
      ...(typeof e.language === "string" ? { language: e.language } : {}),
    };
  });
  const regionCodes = new Set(regions.map((r) => r.code));
  if (regionCodes.size !== regions.length) at("lists a region twice");

  if (!Array.isArray(c.days)) return at("has no days");

  /** The part every dated rule has, whichever table it came from. */
  const rule = (d: unknown, where: string): DatedRule => {
    const e = d as Record<string, unknown>;
    if (typeof e.on !== "string") at(`${where} has no rule`);
    if (typeof e.name !== "string") at(`${where} has no name`);

    const on = e.on as string;
    const problem = ruleFormProblem(on, specials);
    if (problem) at(`${where} ${problem}`);
    if (e.every !== undefined) {
      if (!Number.isInteger(e.every) || (e.every as number) < 2) {
        at(
          `${where} has every "${String(e.every)}"; expected a whole number of 2 or more`,
        );
      }
      // Without an anchor year, "every fourth year" names no particular years.
      if (typeof e.from !== "number")
        at(`${where} has every but no from to count it from`);
    }
    if (e.flagDay !== undefined && typeof e.flagDay !== "boolean") {
      at(`${where} has a flagDay that is not a boolean`);
    }
    if (e.englishName !== undefined && typeof e.englishName !== "string") {
      at(`${where} has an englishName that is not a string`);
    }
    if (e.regions !== undefined) {
      if (!Array.isArray(e.regions) || e.regions.length === 0) {
        at(`${where} has a regions that is not a non-empty list`);
      }
      for (const r of e.regions as unknown[]) {
        if (typeof r !== "string" || !regionCodes.has(r)) {
          at(`${where} names no region "${String(r)}" of this country`);
        }
      }
    }
    return {
      on,
      name: e.name as string,
      ...(typeof e.from === "number" ? { from: e.from } : {}),
      ...(typeof e.until === "number" ? { until: e.until } : {}),
      ...(typeof e.every === "number" ? { every: e.every } : {}),
      ...(e.flagDay === true ? { flagDay: true } : {}),
      ...(typeof e.englishName === "string"
        ? { englishName: e.englishName }
        : {}),
      ...(Array.isArray(e.regions) ? { regions: e.regions as string[] } : {}),
    };
  };

  const days = c.days.map((d: unknown, i: number): CountryDay => {
    const e = d as Record<string, unknown>;
    const where = `days[${i}]`;
    if (typeof e.kind !== "string" || !KINDS.includes(e.kind)) {
      at(
        `${where} has kind "${String(e.kind)}"; expected ${KINDS.join(" or ")}`,
      );
    }
    if (
      e.substitute !== undefined &&
      !SUBSTITUTIONS.includes(e.substitute as string)
    ) {
      at(
        `${where} has substitute "${String(e.substitute)}"; expected ${SUBSTITUTIONS.join(", ")}`,
      );
    }
    return {
      ...rule(d, where),
      kind: e.kind as Kind,
      ...(typeof e.substitute === "string"
        ? { substitute: e.substitute as Substitution }
        : {}),
    };
  });

  // `observances`, `themeDays` and `names` are optional: a country file
  // without them is valid.
  if (c.observances !== undefined && !Array.isArray(c.observances)) {
    at("has an observances that is not a list");
  }
  const observances = ((c.observances as unknown[]) ?? []).map((d, i) =>
    rule(d, `observances[${i}]`),
  );

  if (c.themeDays !== undefined && !Array.isArray(c.themeDays)) {
    at("has a themeDays that is not a list");
  }
  const themeDays = ((c.themeDays as unknown[]) ?? []).map((d, i) =>
    rule(d, `themeDays[${i}]`),
  );

  const rawNames = c.names ?? {};
  if (
    typeof rawNames !== "object" ||
    rawNames === null ||
    Array.isArray(rawNames)
  ) {
    return at("has a names that is not an object");
  }
  const names: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(
    rawNames as Record<string, unknown>,
  )) {
    if (!FIXED.test(key)) at(`names has key "${key}"; expected MM-DD`);
    if (
      !Array.isArray(value) ||
      !value.every((n) => typeof n === "string" && n !== "")
    ) {
      at(`names["${key}"] is not a list of names`);
    }
    names[key] = value as string[];
  }

  return {
    country: code,
    name: c.name as string,
    language: c.language as string,
    firstDayOfWeek: c.firstDayOfWeek as number,
    weekend: c.weekend as number[],
    substitution,
    regions,
    ...(typeof c.validFrom === "number" ? { validFrom: c.validFrom } : {}),
    ...(typeof c.validUntil === "number" ? { validUntil: c.validUntil } : {}),
    days,
    observances,
    themeDays,
    names,
    specials,
  };
}

/**
 * Whether a rule is in force in `year`.
 *
 * Typed on the three fields it reads rather than on `DatedRule`, so it also
 * serves the national-day collection.
 */
function applies(
  r: { from?: number; until?: number; every?: number },
  year: number,
): boolean {
  if (year < (r.from ?? -Infinity) || year > (r.until ?? Infinity))
    return false;
  // `from` is guaranteed present alongside `every` by parseCountry.
  return r.every === undefined || (year - (r.from as number)) % r.every === 0;
}

const byDate = (a: { date: string }, b: { date: string }) =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : 0;

/**
 * Whether a rule is in force *here* rather than merely somewhere in the
 * country. A rule with no `regions` is nationwide; a rule with them applies
 * only to an install configured for one of those subdivisions. `allRegions`
 * includes every rule.
 */
function here(r: DatedRule, j: Jurisdiction, allRegions: boolean): boolean {
  if (allRegions || r.regions === undefined) return true;
  return j.region !== undefined && r.regions.includes(j.region);
}

const scopeOf = (r: DatedRule): Scope =>
  r.regions === undefined ? "national" : "regional";

/**
 * Whether the country keeps a name-day list at all, and the same question for
 * flag days and theme days.
 *
 * Derived from the tables, so a country file cannot claim a list it does not
 * carry. They let `classify` tell "no name day today" (an empty list) from
 * "no name-day list here" (the field left out).
 */
export function hasNameDays(c: Country): boolean {
  return Object.keys(c.names).length > 0;
}

export function hasThemeDays(c: Country): boolean {
  return c.themeDays.length > 0;
}

export function hasFlagDays(c: Country): boolean {
  return (
    c.days.some((d) => d.flagDay === true) ||
    c.observances.some((o) => o.flagDay === true)
  );
}

/** The name this jurisdiction goes by: the subdivision's, or the country's. */
export function jurisdictionName(j: Jurisdiction): string {
  return regionOf(j)?.name ?? j.calendar.name;
}

/** The language its names are written in — a subdivision may differ. */
export function jurisdictionLanguage(j: Jurisdiction): string {
  return regionOf(j)?.language ?? j.calendar.language;
}

function regionOf(j: Jurisdiction): Region | undefined {
  return j.region === undefined
    ? undefined
    : j.calendar.regions.find((r) => r.code === j.region);
}

/** Refuses a date outside the range the country file claims to cover. */
function assertDate(j: Jurisdiction, date: string): void {
  assertYear(j, Number(date.slice(0, 4)));
}

/**
 * Refuses a year the country file does not claim to cover.
 *
 * A calendar stated as rules declares no bounds, so this never refuses a
 * year for one. It applies to a calendar that has to tabulate its dates, such
 * as a Hijri one whose holidays are announced rather than derived, where "no
 * holidays that year" past the end of the table would be wrong.
 */
function covers(j: Jurisdiction, year: number): boolean {
  const { validFrom, validUntil } = j.calendar;
  return !(
    (validFrom !== undefined && year < validFrom) ||
    (validUntil !== undefined && year > validUntil)
  );
}

function assertYear(j: Jurisdiction, year: number): void {
  const { validFrom, validUntil } = j.calendar;
  if (!covers(j, year)) {
    throw new Error(
      `almanac: ${j.code}'s calendar covers ${validFrom ?? "any year"} to ${validUntil ?? "any year"}, so it cannot answer for ${year}`,
    );
  }
}

/**
 * How far a substitute day may be pushed before it is treated as an error in
 * the country file. Two adjacent holidays over a weekend push one four days;
 * a fortnight means the file is wrong.
 */
const SUBSTITUTE_WALK = 14;

/**
 * The year's holidays, with substitution applied.
 *
 * The United Kingdom's rule *cascades*: Christmas Day on a Saturday takes
 * the Monday, which pushes Boxing Day to the Tuesday, so where a day lands
 * depends on where every other day landed. Hence two passes. Everything that
 * keeps its own date claims it first, then the displaced days are placed in
 * calendar order into whatever is left.
 *
 * Only a day that *closes* something moves, so an `optional` day stays put
 * and occupies nothing. Displacement is resolved within one year: a
 * substitute may land in the neighboring year (the United States observes
 * New Year's Day on 31 December when the 1st is a Saturday), but it does not
 * see that year's own holidays when choosing.
 */
function occurrencesIn(
  j: Jurisdiction,
  year: number,
  allRegions: boolean,
): Occurrence[] {
  const country = j.calendar;
  const flags = hasFlagDays(country);
  const off = (d: Date): boolean => country.weekend.includes(d.getUTCDay());

  const make = (r: CountryDay, date: string, nominal?: string): Occurrence => ({
    date,
    ...(nominal !== undefined && nominal !== date
      ? { nominalDate: nominal }
      : {}),
    name: r.name,
    ...(r.englishName !== undefined ? { englishName: r.englishName } : {}),
    kind: r.kind,
    scope: scopeOf(r),
    ...(r.regions !== undefined ? { regions: r.regions } : {}),
    ...(flags ? { flagDay: r.flagDay === true } : {}),
  });

  const resolved = country.days
    .filter((d) => applies(d, year) && here(d, j, allRegions))
    .map((rule) => ({
      rule,
      nominal: resolve(rule.on, year, country.specials),
    }))
    .sort((a, b) => a.nominal.getTime() - b.nominal.getTime());

  const taken = new Set<string>();
  const out: Occurrence[] = [];
  const displaced: typeof resolved = [];

  for (const r of resolved) {
    const policy = r.rule.substitute ?? country.substitution;
    const closes = r.rule.kind !== "optional";
    if (!closes || policy === "none" || !off(r.nominal)) {
      const date = iso(r.nominal);
      if (closes) taken.add(date);
      out.push(make(r.rule, date));
    } else {
      displaced.push(r);
    }
  }

  for (const r of displaced) {
    const policy = r.rule.substitute ?? country.substitution;
    // `nearestWorkday` reads its direction off the calendar rather than off
    // the weekday: back when the day before is a working weekday (from a
    // Saturday), forward otherwise (from a Sunday). That keeps it right for a
    // country whose weekend is not Saturday and Sunday.
    const step =
      policy === "nextWorkday" || off(addDays(r.nominal, -1)) ? 1 : -1;
    let d = addDays(r.nominal, step);
    for (let i = 0; off(d) || taken.has(iso(d)); i++) {
      if (i >= SUBSTITUTE_WALK) {
        throw new Error(
          `almanac: no substitute day within ${SUBSTITUTE_WALK} days of ${iso(r.nominal)}`,
        );
      }
      d = addDays(d, step);
    }
    taken.add(iso(d));
    out.push(make(r.rule, iso(d), iso(r.nominal)));
  }

  return out.sort(byDate);
}

/** What a call may ask for beyond the jurisdiction it is configured for. */
export interface Reach {
  /**
   * Answer for the whole country rather than this jurisdiction alone. Each
   * entry still says, in `scope` and `regions`, where it actually applies.
   */
  allRegions?: boolean;
}

/**
 * Every holiday the jurisdiction observes in `year`, ascending by the date it
 * is actually closed — see `Occurrence.date`.
 */
export function holidaysIn(
  j: Jurisdiction,
  year: number,
  reach: Reach = {},
): Occurrence[] {
  assertYear(j, year);
  return occurrencesIn(j, year, reach.allRegions === true);
}

/**
 * Every observance in `year`, ascending. Two can share a date and both are
 * kept: 30 April is Valborgsmässoafton *and* the King's birthday.
 */
export function observancesIn(
  j: Jurisdiction,
  year: number,
  reach: Reach = {},
): ObservanceOn[] {
  assertYear(j, year);
  const country = j.calendar;
  const flags = hasFlagDays(country);
  return country.observances
    .filter((o) => applies(o, year) && here(o, j, reach.allRegions === true))
    .map((o) => ({
      date: iso(resolve(o.on, year, country.specials)),
      name: o.name,
      ...(o.englishName !== undefined ? { englishName: o.englishName } : {}),
      scope: scopeOf(o),
      ...(o.regions !== undefined ? { regions: o.regions } : {}),
      ...(flags ? { flagDay: o.flagDay === true } : {}),
    }))
    .sort(byDate);
}

/**
 * Every theme day in force here in `year`, ascending. Takes no `Reach`.
 */
export function themeDaysIn(j: Jurisdiction, year: number): ThemeDayOn[] {
  assertYear(j, year);
  const country = j.calendar;
  return country.themeDays
    .filter((t) => applies(t, year) && here(t, j, false))
    .map((t) => ({
      date: iso(resolve(t.on, year, country.specials)),
      name: t.name,
      ...(t.englishName !== undefined ? { englishName: t.englishName } : {}),
    }))
    .sort(byDate);
}

/**
 * Validates the national-day collection and hands back the typed value.
 *
 * The counterpart of `parseCountry`, and the collection's schema in the same
 * way: a new field needs a check here and a row in the README. It takes no
 * country code, because the file belongs to no country.
 */
export function parseNationalDays(raw: unknown): NationalDay[] {
  const at = (msg: string): never => {
    throw new Error(`almanac: national-days.json ${msg}`);
  };
  if (typeof raw !== "object" || raw === null) return at("is not an object");
  const table = (raw as Record<string, unknown>).days;
  if (!Array.isArray(table)) return at("has no days");

  const seen = new Set<string>();
  return table.map((d: unknown, i: number): NationalDay => {
    const where = `days[${i}]`;
    if (typeof d !== "object" || d === null)
      return at(`${where} is not an object`);
    const e = d as Record<string, unknown>;

    // Two letters, uppercase: the key a flow joins against, and the argument
    // `Intl.DisplayNames` is handed. A lowercase code would localize to
    // nothing and fail as a missing translation rather than as a typo.
    if (typeof e.country !== "string" || !/^[A-Z]{2}$/.test(e.country)) {
      at(
        `${where} has country "${String(e.country)}"; expected ISO 3166-1 alpha-2`,
      );
    }
    if (typeof e.countryName !== "string" || e.countryName === "") {
      at(`${where} has no countryName`);
    }
    if (typeof e.on !== "string") at(`${where} has no rule`);
    const on = e.on as string;
    // No `specials`: the collection belongs to no country, so
    // `special:<slug>` is refused here.
    const problem = ruleFormProblem(on, {});
    if (problem) at(`${where} ${problem}`);

    // One country may have several national days — Malta has five — but not
    // the same one twice, which is what a merge of two sources leaves behind.
    const key = `${String(e.country)} ${on}`;
    if (seen.has(key)) at(`${where} repeats ${key}`);
    seen.add(key);

    let names: Record<string, string> | undefined;
    if (e.names !== undefined) {
      if (
        typeof e.names !== "object" ||
        e.names === null ||
        Array.isArray(e.names)
      ) {
        at(`${where} has a names that is not an object`);
      }
      const entries = Object.entries(e.names as Record<string, unknown>);
      for (const [tag, value] of entries) {
        if (typeof value !== "string" || value === "") {
          at(`${where} names["${tag}"] is not a name`);
        }
      }
      // `en` is the fallback every lookup ends at, so an entry carrying only
      // a local-language name would be unreadable to every other install.
      // Absent `names` is fine; a `names` without `en` is refused.
      if (!entries.some(([tag]) => tag === "en")) {
        at(`${where} has names but no "en", which every lookup falls back to`);
      }
      names = e.names as Record<string, string>;
    }

    if (e.recognition !== undefined && e.recognition !== "limited") {
      at(
        `${where} has recognition "${String(e.recognition)}"; expected "limited"`,
      );
    }
    for (const key of ["from", "until"] as const) {
      if (e[key] !== undefined && !Number.isInteger(e[key])) {
        at(`${where} has a ${key} that is not a whole year`);
      }
    }

    return {
      country: e.country as string,
      countryName: e.countryName as string,
      on,
      ...(names !== undefined ? { names } : {}),
      ...(e.recognition === "limited"
        ? { recognition: "limited" as const }
        : {}),
      ...(typeof e.from === "number" ? { from: e.from } : {}),
      ...(typeof e.until === "number" ? { until: e.until } : {}),
    };
  });
}

/**
 * The name for `code` in `language`, falling back to the collection's own
 * English string.
 *
 * `Intl.DisplayNames` supplies the localized country names, so the data file
 * carries only English. It is the one thing here that depends on the
 * runtime's ICU data, so every way it can come up short falls back rather
 * than throws: a runtime built without it, a language tag it does not know,
 * and an unknown region code, for which it returns the code itself (`XK` on
 * most runtimes).
 *
 * The `"en"` after `language` is required. A tag ICU does not carry falls
 * through to the next entry in the list, and an exhausted list falls back to
 * the **host's** default locale, which would make the answer depend on the
 * machine the sandbox runs on. Ending the list with `"en"` keeps this
 * deterministic: an unrecognized language yields English.
 */
function regionName(code: string, language: string, fallback: string): string {
  try {
    const localised = new Intl.DisplayNames([language, "en"], {
      type: "region",
    }).of(code);
    return localised === undefined || localised === code ? fallback : localised;
  } catch {
    return fallback;
  }
}

/**
 * The day's own name in the closest language the entry carries, as
 * `[name, tag]`, or `undefined` when it carries none.
 *
 * Three steps, narrowing: the exact tag, then its primary subtag so that a
 * `nb-NO` install still reads an `nb` name, then `en`, which `parseNationalDays`
 * guarantees is present whenever `names` is.
 */
function nameIn(
  names: Record<string, string> | undefined,
  language: string,
): [string, string] | undefined {
  if (names === undefined) return undefined;
  const primary = language.split("-")[0];
  for (const tag of [language, primary, "en"]) {
    const found = names[tag];
    if (found !== undefined) return [found, tag];
  }
  return undefined;
}

/**
 * Every national day in `year`, ascending, named in `language` where the
 * collection and the runtime can manage it.
 *
 * Takes the table and a bare language rather than a `Jurisdiction`: the
 * asking jurisdiction decides only which language the answer is in.
 * Countries sharing a date all appear; 1 January is Cuba's, Haiti's, Sudan's
 * and Taiwan's.
 */
export function nationalDaysIn(
  table: NationalDay[],
  year: number,
  language = "en",
): NationalDayOn[] {
  return table
    .filter((d) => applies(d, year))
    .map((d) => {
      const named = nameIn(d.names, language);
      return {
        date: iso(resolve(d.on, year)),
        country: d.country,
        countryName: regionName(d.country, language, d.countryName),
        ...(named !== undefined
          ? { name: named[0], nameLanguage: named[1] }
          : {}),
        ...(d.recognition !== undefined ? { recognition: d.recognition } : {}),
      };
    })
    .sort((a, b) => byDate(a, b) || a.country.localeCompare(b.country));
}

/**
 * The name days falling on a date, by its `MM-DD`. Empty on the handful of
 * days the Swedish list leaves nameless — 1 January, 25 December and the other
 * major feasts, whose own name is the day.
 */
export function namesOn(j: Jurisdiction, date: Date): string[] {
  return j.calendar.names[iso(date).slice(5)] ?? [];
}

/**
 * Every date in `year` on which `name` is celebrated, ascending. Matched
 * case-insensitively but whole: "anna" finds Anna and not Susanna.
 *
 * A country that keeps no name-day list throws. An empty list means "that
 * name is not in the list", so a misconfigured install fails loudly instead
 * of never greeting anyone.
 */
export function whenIsNameDay(
  j: Jurisdiction,
  name: string,
  year: number,
): string[] {
  if (!hasNameDays(j.calendar)) {
    throw new Error(`almanac: ${j.code} keeps no name-day list`);
  }
  assertYear(j, year);
  const want = name.trim().toLowerCase();
  if (want === "") return [];
  return (
    Object.entries(j.calendar.names)
      .filter(([, names]) => names.some((n) => n.toLowerCase() === want))
      .map(([mmdd]) => `${year}-${mmdd}`)
      // 29 February is a real key in a country whose list names it, and not a
      // real date in three years out of four.
      .filter(
        (date) =>
          iso(utc(year, Number(date.slice(5, 7)), Number(date.slice(8)))) ===
          date,
      )
      .sort()
  );
}

/**
 * A day-off oracle over any span of years.
 *
 * Working-day arithmetic walks across years: "30 working days from 20
 * December" leaves the year, and a negative count leaves it the other way.
 * So the index is keyed by the year of the date being asked about, built on
 * demand and memoized for the life of one call. A country year is a few
 * dozen entries and a call touches one or two years, so nothing is cached
 * across calls, and a replay gets the same answer.
 *
 * Two holidays can fall on one date (1 May 2008 was both Första maj and
 * Kristi himmelsfärdsdag, and 6 June is both Sveriges nationaldag and
 * Pingstdagen in 2049), so every lookup here returns a *list*.
 */
export interface Oracle {
  /**
   * Every holiday closed on this date, most significant first — statutory
   * before customary before optional, national before regional, then the
   * country file's own order.
   */
  holidays(d: Date): Occurrence[];
  /**
   * Holidays whose own date is this one but whose closure was moved off it.
   * The mirror of `holidays`: it is why 25 December still answers
   * "Christmas Day" in a country that took the Monday off for it.
   */
  movedFrom(d: Date): Occurrence[];
  /** The observances falling on this date, possibly none, possibly several. */
  observances(d: Date): ObservanceOn[];
  /** The theme days falling on this date. Several is the normal case. */
  themeDays(d: Date): ThemeDayOn[];
  /** Weekend, or a holiday that closes something. */
  dayOff(d: Date): boolean;
  /** The negation of `dayOff`. */
  workday(d: Date): boolean;
  /** True when a holiday closes this date, weekend or not. */
  closed(d: Date): boolean;
}

const KIND_RANK: Record<Kind, number> = {
  statutory: 0,
  customary: 1,
  optional: 2,
};

type Ranked = { kind: Kind; scope: Scope };

const bySignificance = (a: Ranked, b: Ranked): number =>
  KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
  (a.scope === b.scope ? 0 : a.scope === "national" ? -1 : 1);

const push = <T>(m: Map<string, T[]>, key: string, value: T): void => {
  const at = m.get(key);
  if (at) at.push(value);
  else m.set(key, [value]);
};

export function oracle(j: Jurisdiction): Oracle {
  const country = j.calendar;
  // A calendar that never substitutes cannot have a day off land in the
  // neighboring year, so it skips resolving those years.
  const substitutes =
    country.substitution !== "none" ||
    country.days.some(
      (d) => d.substitute !== undefined && d.substitute !== "none",
    );

  const years = new Map<
    number,
    { closed: Map<string, Occurrence[]>; moved: Map<string, Occurrence[]> }
  >();
  const obsYears = new Map<number, Map<string, ObservanceOn[]>>();
  const themeYears = new Map<number, Map<string, ThemeDayOn[]>>();

  const forYear = (year: number) => {
    let index = years.get(year);
    if (!index) {
      const closed = new Map<string, Occurrence[]>();
      const moved = new Map<string, Occurrence[]>();
      // The United States observes New Year's Day on 31 December when the 1st
      // is a Saturday, so under substitution a year's days off are not all
      // resolved from that year's own rules.
      for (const y of substitutes ? [year - 1, year, year + 1] : [year]) {
        if (!covers(j, y)) continue;
        for (const o of occurrencesIn(j, y, false)) {
          push(closed, o.date, o);
          if (o.nominalDate !== undefined) push(moved, o.nominalDate, o);
        }
      }
      for (const list of closed.values()) list.sort(bySignificance);
      index = { closed, moved };
      years.set(year, index);
    }
    return index;
  };

  // Built separately and lazily: the working-day walks never ask for it, and
  // they are the calls that touch many years.
  const obsForYear = (year: number): Map<string, ObservanceOn[]> => {
    let m = obsYears.get(year);
    if (!m) {
      m = new Map();
      for (const o of observancesIn(j, year)) push(m, o.date, o);
      obsYears.set(year, m);
    }
    return m;
  };

  // Built lazily for the same reason as `obsForYear`. This is the largest
  // table a country file carries: 878 entries for SE.
  const themeForYear = (year: number): Map<string, ThemeDayOn[]> => {
    let m = themeYears.get(year);
    if (!m) {
      m = new Map();
      for (const t of themeDaysIn(j, year)) push(m, t.date, t);
      themeYears.set(year, m);
    }
    return m;
  };

  const holidays = (d: Date) =>
    forYear(d.getUTCFullYear()).closed.get(iso(d)) ?? [];
  const closed = (d: Date) => holidays(d).some((o) => o.kind !== "optional");
  const dayOff = (d: Date) =>
    country.weekend.includes(d.getUTCDay()) || closed(d);
  return {
    holidays,
    movedFrom: (d) => forYear(d.getUTCFullYear()).moved.get(iso(d)) ?? [],
    observances: (d) => obsForYear(d.getUTCFullYear()).get(iso(d)) ?? [],
    themeDays: (d) => themeForYear(d.getUTCFullYear()).get(iso(d)) ?? [],
    dayOff,
    workday: (d) => !dayOff(d),
    closed,
  };
}

/**
 * How far a search walks before it treats the country file as wrong.
 * `parseCountry` already refuses a country with no working weekday, so only
 * a file declaring a year and a half of holidays can exhaust this, and it
 * throws instead of hanging.
 */
const MAX_WALK = 550;

function walk(from: Date, step: number, until: (d: Date) => boolean): Date {
  let d = from;
  for (let i = 0; i <= MAX_WALK; i++) {
    if (until(d)) return d;
    d = addDays(d, step);
  }
  throw new Error(
    `almanac: no such day within ${MAX_WALK} days of ${iso(from)}`,
  );
}

/**
 * ISO 8601 week number, and the year that week belongs to.
 *
 * The two are reported together because the ISO year differs from the
 * calendar year for up to three days either side of New Year: 2027-01-01 is
 * week 53 of 2026. A week belongs to the year containing its Thursday, which
 * is what the first step here finds.
 */
export function isoWeek(d: Date): { week: number; isoYear: number } {
  const thursday = addDays(d, 4 - (d.getUTCDay() || 7));
  const isoYear = thursday.getUTCFullYear();
  const jan1 = utc(isoYear, 1, 1);
  return {
    week: Math.floor((thursday.getTime() - jan1.getTime()) / (7 * DAY_MS)) + 1,
    isoYear,
  };
}

/**
 * The Monday and Sunday of an ISO week — the reverse of `isoWeek`, for a
 * flow handed a week number and needing dates.
 *
 * Week 1 is the week containing 4 January, by definition, so that date's own
 * Monday is the origin every other week counts from.
 */
export function weekDates(
  isoYear: number,
  week: number,
): { start: string; end: string } {
  const jan4 = utc(isoYear, 1, 4);
  const week1Monday = addDays(jan4, 1 - (jan4.getUTCDay() || 7));
  const start = addDays(week1Monday, (week - 1) * 7);
  // 53 exists only in a long year; asking for it in a short one would
  // silently answer with week 1 of the next.
  if (isoWeek(start).isoYear !== isoYear) {
    throw new Error(`almanac: ${isoYear} has no week ${week}`);
  }
  return { start: iso(start), end: iso(addDays(start, 6)) };
}

/** The unbroken stretch of days off that a date belongs to. */
export interface Run {
  /** First day off of the stretch, `YYYY-MM-DD`. */
  start: string;
  /** Last day off of the stretch, `YYYY-MM-DD`. */
  end: string;
  /** How many days it lasts. */
  length: number;
}

/** A holiday as seen from a date that already knows which date it is. */
export interface HolidayOnDay {
  name: string;
  englishName?: string;
  kind: Kind;
  scope: Scope;
  regions?: string[];
  flagDay?: boolean;
  /**
   * The nominal date this closure stands in for, present only on a substitute
   * day. The United Kingdom closes on Monday 27 December 2027 with
   * `substituteFor` 2027-12-25.
   */
  substituteFor?: string;
  /**
   * Where the closure went, present only on a nominal date it was moved off.
   * The date is still the holiday — nothing is shut for it.
   */
  observedOn?: string;
}

/** An observance, likewise. */
export interface ObservanceOnDay {
  name: string;
  englishName?: string;
  flagDay?: boolean;
}

export interface DayInfo {
  /** `YYYY-MM-DD`, echoed back. */
  date: string;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
  /** ISO 8601 week number, 1–53. */
  week: number;
  /** The year that week belongs to, which is not always the date's year. */
  isoYear: number;
  /** Calendar quarter, 1–4. */
  quarter: number;
  /** True when the jurisdiction is generally not working: weekend or holiday. */
  dayOff: boolean;
  /**
   * True when the weekday itself is not worked here, holidays aside.
   *
   * `dayOff` covers both weekends and holidays, and `dayOff &&
   * holidays.length === 0` is wrong for a holiday on a weekend: Christmas Day
   * on a Saturday is a weekend *and* carries a holiday. A flow cannot derive
   * this from `weekday`, since it does not know the country's `weekend`.
   */
  weekend: boolean;
  /** The negation of `dayOff`. */
  workday: boolean;
  /**
   * True when this is a working day whose next day is closed for a holiday —
   * the shape of every Swedish half-day (trettondagsafton, skärtorsdagen,
   * valborgsmässoafton, allhelgonaafton) and of Sweden's official
   * *dag före arbetsfri helgdag*. Whether it is actually shortened is a matter
   * of the local collective agreement, so this reports the calendar fact and
   * lets the flow decide.
   */
  eveOfHoliday: boolean;
  /**
   * True when this is a working day with a day off on either side of it — a
   * Swedish *klämdag*, a Norwegian *inneklemt dag*, a German *Brückentag*.
   * Derived from the neighboring days, like `eveOfHoliday`.
   */
  bridgeDay: boolean;
  /** The name of `holidays[0]`, the whole answer on a date carrying one. */
  name?: string;
  kind?: Kind;
  /**
   * Every holiday on this date, closing it or moved off it, most significant
   * first. Empty on an ordinary day.
   */
  holidays: HolidayOnDay[];
  /**
   * Name days falling on this date. Empty on a date the list leaves nameless;
   * *absent* in a country that keeps no name-day list at all.
   */
  names?: string[];
  /**
   * Named days that do not change working hours — Valborgsmässoafton,
   * Nobeldagen, mors dag. Empty on most dates; two on 30 April.
   */
  observances: ObservanceOnDay[];
  /**
   * Days celebrated by tradition or internet consensus rather than by any
   * authority. Empty on a date carrying none; *absent* in a country that
   * keeps no theme-day list at all, the same distinction `names` draws.
   *
   * Non-empty on about 90% of dates in Sweden, 2.4 a day on average, so this
   * is a field to read, not one to branch on.
   */
  themeDays?: ThemeDayOnDay[];
  /**
   * The countries whose national day falls on this date, empty on 57% of
   * dates.
   *
   * *Absent* rather than empty when the caller did not supply the collection
   * (`classify`'s third argument), so "no country celebrates today" and "no
   * collection given" stay distinct.
   */
  nationalDays?: NationalDayOnDay[];
  /**
   * True when the flag is officially flown, whether the day is off
   * (nyårsdagen) or a working day (FN-dagen). Absent in a country with no
   * official flag-flying calendar.
   */
  flagDay?: boolean;
  /** The stretch of days off this date belongs to. Absent on a working day. */
  run?: Run;
  /**
   * The moon phase falling on this date — new, first quarter, full, or last
   * quarter. Absent on the ~25 days a month none of the four occurs. Only
   * the four phases a printed calendar marks are reported, not an
   * illumination percentage.
   */
  moonPhase?: MoonPhase;
  /**
   * The equinox or solstice falling on this date, absent on the other ~361
   * days. Computed for every jurisdiction, like `moonPhase`.
   */
  solarEvent?: SolarEvent;
}

/**
 * The on-a-date forms of the two collections `classify` reports. Both drop
 * `date`, which is the date being classified, exactly as `ObservanceOnDay`
 * drops it from `ObservanceOn`.
 */
export type ThemeDayOnDay = Omit<ThemeDayOn, "date">;
export type NationalDayOnDay = Omit<NationalDayOn, "date">;

const RE_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parses `YYYY-MM-DD`, rejecting anything that is not exactly that. */
export function parseDate(date: string): Date {
  const m = RE_DATE.exec(date);
  if (!m) throw new Error(`almanac: date must be YYYY-MM-DD, got "${date}"`);
  const d = utc(Number(m[1]), Number(m[2]), Number(m[3]));
  // Date.UTC rolls 2026-02-30 forward to March rather than failing.
  if (iso(d) !== date) throw new Error(`almanac: no such date "${date}"`);
  return d;
}

/** The stretch of days off containing `d`, which must itself be a day off. */
function runAround(o: Oracle, d: Date): Run {
  const start = addDays(
    walk(d, -1, (x) => !o.dayOff(x)),
    1,
  );
  const end = addDays(
    walk(d, 1, (x) => !o.dayOff(x)),
    -1,
  );
  return {
    start: iso(start),
    end: iso(end),
    length: Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1,
  };
}

/** A holiday, stripped of the date the caller already knows. */
function onDay(
  o: Occurrence,
  extra: Pick<HolidayOnDay, "substituteFor" | "observedOn">,
): HolidayOnDay {
  return {
    name: o.name,
    ...(o.englishName !== undefined ? { englishName: o.englishName } : {}),
    kind: o.kind,
    scope: o.scope,
    ...(o.regions !== undefined ? { regions: o.regions } : {}),
    ...(o.flagDay !== undefined ? { flagDay: o.flagDay } : {}),
    ...extra,
  };
}

export function classify(
  j: Jurisdiction,
  date: string,
  nationalDays?: NationalDay[],
): DayInfo {
  const d = parseDate(date);
  assertDate(j, date);
  const country = j.calendar;
  const o = oracle(j);
  const weekday = d.getUTCDay();
  const year = d.getUTCFullYear();

  const closing = o.holidays(d);
  const movedAway = o.movedFrom(d);
  const observances = o.observances(d);
  const dayOff = o.dayOff(d);
  const { week, isoYear } = isoWeek(d);
  const moonPhase = moonPhasesIn(year).find((m) => m.date === date)?.phase;
  const solar = solarEventsIn(year).find((e) => e.date === date)?.event;
  // Resolved in the jurisdiction's language, then narrowed to this date.
  const national =
    nationalDays &&
    nationalDaysIn(nationalDays, year, jurisdictionLanguage(j))
      .filter((n) => n.date === date)
      .map(({ date: _date, ...rest }) => rest);

  const holidays = [
    ...closing.map((h) =>
      onDay(
        h,
        h.nominalDate !== undefined ? { substituteFor: h.nominalDate } : {},
      ),
    ),
    ...movedAway.map((h) => onDay(h, { observedOn: h.date })),
  ].sort(bySignificance);
  const primary = holidays[0];

  // The flag follows the holiday, not the closure: a country that takes the
  // Monday off for a Saturday Christmas still flies it on the Saturday. So a
  // substitute day is skipped here and the nominal date it stands in for is
  // the one that counts.
  const flagDay =
    closing.some((h) => h.nominalDate === undefined && h.flagDay === true) ||
    movedAway.some((h) => h.flagDay === true) ||
    observances.some((x) => x.flagDay === true);

  return {
    date,
    weekday,
    week,
    isoYear,
    quarter: Math.floor(d.getUTCMonth() / 3) + 1,
    dayOff,
    weekend: country.weekend.includes(weekday),
    workday: !dayOff,
    eveOfHoliday: !dayOff && o.closed(addDays(d, 1)),
    bridgeDay: !dayOff && o.dayOff(addDays(d, -1)) && o.dayOff(addDays(d, 1)),
    ...(primary ? { name: primary.name, kind: primary.kind } : {}),
    holidays,
    ...(hasNameDays(country) ? { names: namesOn(j, d) } : {}),
    observances: observances.map((x) => ({
      name: x.name,
      ...(x.englishName !== undefined ? { englishName: x.englishName } : {}),
      ...(x.flagDay !== undefined ? { flagDay: x.flagDay } : {}),
    })),
    ...(hasThemeDays(country)
      ? {
          themeDays: o.themeDays(d).map(({ date: _date, ...rest }) => rest),
        }
      : {}),
    ...(national !== undefined ? { nationalDays: national } : {}),
    ...(hasFlagDays(country) ? { flagDay } : {}),
    ...(dayOff ? { run: runAround(o, d) } : {}),
    ...(moonPhase ? { moonPhase } : {}),
    ...(solar ? { solarEvent: solar } : {}),
  };
}

/** Everything an install can say about itself. */
export interface JurisdictionInfo {
  jurisdiction: string;
  country: string;
  name: string;
  language: string;
  weekend: number[];
  firstDayOfWeek: number;
  substitution: Substitution;
  hasNameDays: boolean;
  hasFlagDays: boolean;
  hasThemeDays: boolean;
  regions: { code: string; name: string }[];
  validFrom?: number;
  validUntil?: number;
}

/**
 * What this install answers, and for whom.
 *
 * Every field is read or derived from the country file, so an install cannot
 * claim a name-day list it does not carry. Useful for code that works against
 * several jurisdictions and needs to know what each one carries.
 */
export function describeJurisdiction(j: Jurisdiction): JurisdictionInfo {
  const c = j.calendar;
  return {
    jurisdiction: j.code,
    country: c.country,
    name: jurisdictionName(j),
    language: jurisdictionLanguage(j),
    weekend: c.weekend,
    firstDayOfWeek: c.firstDayOfWeek,
    substitution: c.substitution,
    hasNameDays: hasNameDays(c),
    hasFlagDays: hasFlagDays(c),
    hasThemeDays: hasThemeDays(c),
    regions: c.regions.map((r) => ({ code: r.code, name: r.name })),
    ...(c.validFrom !== undefined ? { validFrom: c.validFrom } : {}),
    ...(c.validUntil !== undefined ? { validUntil: c.validUntil } : {}),
  };
}

/**
 * The first working day on or after `date` — and `shifted`, saying whether it
 * had to move at all.
 *
 * The pair (`workdayOnOrBefore`, `workdayOnOrAfter`) answers deadline rules
 * that `addWorkdays(…, 0)` cannot: Swedish salary is paid on the 25th, or the
 * working day before it when the 25th is off, so the date itself counts when
 * it is a working day.
 */
export function workdayOnOrAfter(
  j: Jurisdiction,
  date: string,
): { date: string; shifted: boolean } {
  assertDate(j, date);
  const o = oracle(j);
  const found = walk(parseDate(date), 1, o.workday);
  assertDate(j, iso(found));
  return { date: iso(found), shifted: iso(found) !== date };
}

/** The last working day on or before `date`. See `workdayOnOrAfter`. */
export function workdayOnOrBefore(
  j: Jurisdiction,
  date: string,
): { date: string; shifted: boolean } {
  assertDate(j, date);
  const o = oracle(j);
  const found = walk(parseDate(date), -1, o.workday);
  assertDate(j, iso(found));
  return { date: iso(found), shifted: iso(found) !== date };
}

/**
 * `date` moved by `days` working days, weekends and holidays skipped.
 *
 * Counting starts the day *after* `date` (or before it, for a negative
 * count), so the starting date is never itself counted and need not be a
 * working day — "five working days from Christmas Day" is a sensible
 * question. `days` of 0 hands back `date` unchanged; use `workdayOnOrAfter`
 * when what you want is "this date, or the next working day if it is off".
 */
export function addWorkdays(
  j: Jurisdiction,
  date: string,
  days: number,
): { date: string } {
  if (!Number.isInteger(days))
    throw new Error(`almanac: days must be a whole number`);
  assertDate(j, date);
  const o = oracle(j);
  const step = days < 0 ? -1 : 1;

  let d = parseDate(date);
  for (let left = Math.abs(days); left > 0; ) {
    d = addDays(d, step);
    if (o.workday(d)) left--;
  }
  // Asserted on the way out as well as in: a count long enough to leave the
  // calendar's range must throw rather than answer from an empty table.
  assertDate(j, iso(d));
  return { date: iso(d) };
}

/** A span of days, counted. */
export interface Span {
  workdays: number;
  daysOff: number;
  /** Total days in the span, `workdays + daysOff`. */
  days: number;
}

/**
 * Counts the days from `from` to `to`, **both ends included**.
 *
 * Inclusive because that is what "how many working days are there between the
 * 1st and the 31st" means to the person asking.
 */
export function workdaysBetween(
  j: Jurisdiction,
  from: string,
  to: string,
): Span {
  const start = parseDate(from);
  const end = parseDate(to);
  assertDate(j, from);
  assertDate(j, to);
  if (end.getTime() < start.getTime()) {
    throw new Error(`almanac: "${to}" is before "${from}"`);
  }
  const days = Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1;
  if (days > 36_600)
    throw new Error(`almanac: span of ${days} days is too long to count`);

  const o = oracle(j);
  let workdays = 0;
  for (let t = start.getTime(); t <= end.getTime(); t += DAY_MS) {
    if (o.workday(new Date(t))) workdays++;
  }
  return { workdays, daysOff: days - workdays, days };
}
