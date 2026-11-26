import {
  parseCountry,
  parseNationalDays,
  type Country,
  type Jurisdiction,
  type NationalDay,
} from "../calendar";
import NATIONAL_DAYS_JSON from "./national-days.json";
import SE from "./SE.json";
import { SE_SPECIALS } from "./SE.specials";

/**
 * Every country this install can answer for, by ISO 3166-1 alpha-2 code.
 *
 * The imports are static so esbuild inlines the JSON into the bundle; a
 * dynamic import would need code splitting, which the sandbox does not run.
 * Adding a country is a file here, a line below, and the matching `enum`
 * entry in `manifest.json`, which makes the choice appear on the install
 * page. A country with its own `special:<slug>` rules also needs a
 * `<code>.specials.ts` (see `SE.specials`) passed in here; one without any
 * omits the third argument.
 *
 * `parseCountry` runs at module load, so a malformed country file fails the
 * whole install with an error naming the entry.
 */
export const COUNTRIES: Record<string, Country> = {
  SE: parseCountry(SE, "SE", SE_SPECIALS),
};

/**
 * Every country's national day, in one table belonging to no jurisdiction.
 * Sweden's national day is 6 June whichever install is asking; the
 * jurisdiction supplies only the language the answer is read in (see
 * `nationalDaysIn`).
 *
 * `SE.json` also lists Sveriges nationaldag in its own `days`: that entry
 * makes 6 June a day off in Sweden, and this one reports it to every install.
 */
export const NATIONAL_DAYS: NationalDay[] =
  parseNationalDays(NATIONAL_DAYS_JSON);

/**
 * Resolves the configured jurisdiction: a country code, or a country code and
 * one of its subdivisions.
 *
 * Both forms read the same country file (`DE` and `DE-BY` differ only in
 * which of its rules are in force), so this splits the code. A subdivision
 * the country file does not declare throws here, listing the ones it does,
 * so an install never answers with the nationwide days alone by mistake.
 */
export function jurisdictionFor(code: string): Jurisdiction {
  const dash = code.indexOf("-");
  const country = dash < 0 ? code : code.slice(0, dash);
  const calendar = COUNTRIES[country];
  if (!calendar) {
    const known = Object.keys(COUNTRIES).sort().join(", ");
    throw new Error(
      `almanac: no calendar for country "${country}" (have: ${known})`,
    );
  }
  if (dash < 0) return { code, country, calendar };

  if (!calendar.regions.some((r) => r.code === code)) {
    const known = calendar.regions.map((r) => r.code).join(", ");
    throw new Error(
      `almanac: ${country} has no region "${code}"` +
        (known === "" ? ", and declares none" : ` (have: ${known})`),
    );
  }
  return { code, country, region: code, calendar };
}
