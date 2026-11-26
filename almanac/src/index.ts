// Country files: the shape of the data, and how a file becomes usable.

export {
  parseCountry,
  parseNationalDays,
  type Kind,
  type Scope,
  type Substitution,
  type DatedRule,
  type CountryDay,
  type Region,
  type Country,
  type NationalDay,
  type Specials,
} from "./calendar";

/** The country files compiled into this build, and the way to pick one. */
export { COUNTRIES, jurisdictionFor, NATIONAL_DAYS } from "./data";

// Jurisdictions: the country-plus-subdivision a question is asked about.

export {
  describeJurisdiction,
  hasFlagDays,
  hasNameDays,
  hasThemeDays,
  jurisdictionLanguage,
  jurisdictionName,
  type Jurisdiction,
  type JurisdictionInfo,
  type Reach,
} from "./calendar";

// Rules: turning a rule string into a date in a given year.

export { easter, parseDate, resolve } from "./calendar";

// The year's named days.

export {
  holidaysIn,
  moonPhasesIn,
  namesOn,
  nationalDaysIn,
  observancesIn,
  solarEventsIn,
  themeDaysIn,
  whenIsNameDay,
  type MoonPhase,
  type MoonPhaseOn,
  type NationalDayOn,
  type ObservanceOn,
  type Occurrence,
  type SolarEvent,
  type SolarEventOn,
  type ThemeDayOn,
} from "./calendar";

// What one date is, and the repeated-lookup form of the same question.

export {
  classify,
  oracle,
  type DayInfo,
  type HolidayOnDay,
  type NationalDayOnDay,
  type ObservanceOnDay,
  type ThemeDayOnDay,
  type Oracle,
  type Run,
} from "./calendar";

// ISO weeks and working-day arithmetic.

export {
  addWorkdays,
  isoWeek,
  weekDates,
  workdayOnOrAfter,
  workdayOnOrBefore,
  workdaysBetween,
  type Span,
} from "./calendar";
