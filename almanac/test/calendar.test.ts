import { describe, expect, it } from "vitest";

import {
  addWorkdays,
  classify,
  describeJurisdiction,
  easter,
  holidaysIn,
  isoWeek,
  moonPhasesIn,
  namesOn,
  nationalDaysIn,
  observancesIn,
  parseCountry,
  parseNationalDays,
  solarEventsIn,
  resolve,
  themeDaysIn,
  whenIsNameDay,
  weekDates,
  workdayOnOrAfter,
  workdayOnOrBefore,
  workdaysBetween,
  type Jurisdiction,
} from "../src/calendar";
import * as calendar from "../src/calendar";
import * as almanac from "../src/index";
import { COUNTRIES, jurisdictionFor, NATIONAL_DAYS } from "../src/data";
import { SE_SPECIALS } from "../src/data/SE.specials";
import official from "./se-official.json";

// The jurisdiction every query below asks about: Sweden, no subdivision.
// `COUNTRIES.SE` is the country file itself, for tests about the file.
const SE = jurisdictionFor("SE");

/** The names out of a list of named days, for a test about which days. */
const nameList = (days: { name: string }[]): string[] =>
  days.map((d) => d.name);

describe("calendar", () => {
  describe("easter", () => {
    // Published Western Easter dates, which catch a transcription error in
    // the algorithm.
    it.each([
      [2024, "2024-03-31"],
      [2025, "2025-04-20"],
      [2026, "2026-04-05"],
      [2027, "2027-03-28"],
      [2030, "2030-04-21"],
      [2038, "2038-04-25"], // the latest Easter can fall
      [2285, "2285-03-22"], // the earliest
    ])("computes %i", (year, date) => {
      expect(easter(year).toISOString().slice(0, 10)).toBe(date);
    });
  });

  describe("rules", () => {
    it("resolves a fixed date", () => {
      expect(resolve("01-06", 2026).toISOString().slice(0, 10)).toBe(
        "2026-01-06",
      );
    });

    it("resolves an Easter offset in both directions", () => {
      expect(resolve("easter-2", 2026).toISOString().slice(0, 10)).toBe(
        "2026-04-03",
      );
      expect(resolve("easter+39", 2026).toISOString().slice(0, 10)).toBe(
        "2026-05-14",
      );
    });

    it("resolves a weekday on or after an anchor, including the anchor itself", () => {
      // 2026-06-20 *is* a Saturday, so ">=" must not skip a week.
      expect(resolve("saturday>=06-20", 2026).toISOString().slice(0, 10)).toBe(
        "2026-06-20",
      );
      expect(resolve("saturday>=06-20", 2027).toISOString().slice(0, 10)).toBe(
        "2027-06-26",
      );
    });

    it("states nth- and last-weekday-of-month without extra syntax", () => {
      // 4th Thursday of November 2026 (US Thanksgiving) and the last Monday
      // of May 2026 (UK spring bank holiday).
      expect(resolve("thursday>=11-22", 2026).toISOString().slice(0, 10)).toBe(
        "2026-11-26",
      );
      expect(resolve("monday>=05-25", 2026).toISOString().slice(0, 10)).toBe(
        "2026-05-25",
      );
    });

    it("resolves the last such weekday on or before an anchor", () => {
      // 2026-06-20 is a Saturday, so "<=" must not skip a week backward either.
      expect(resolve("saturday<=06-20", 2026).toISOString().slice(0, 10)).toBe(
        "2026-06-20",
      );
      expect(resolve("saturday<=06-20", 2027).toISOString().slice(0, 10)).toBe(
        "2027-06-19",
      );
    });

    it("states last-weekday-of-February leap-year-safely with day 00", () => {
      // Day 00 of March is the day before March 1st: Feb 29 in a leap year,
      // Feb 28 otherwise — Date.UTC's own rollunder, not special-cased here.
      expect(resolve("sunday<=03-00", 2024).toISOString().slice(0, 10)).toBe(
        "2024-02-25",
      ); // leap
      expect(resolve("sunday<=03-00", 2025).toISOString().slice(0, 10)).toBe(
        "2025-02-23",
      );
      expect(resolve("sunday<=03-00", 2026).toISOString().slice(0, 10)).toBe(
        "2026-02-22",
      );
      expect(resolve("sunday<=03-00", 2027).toISOString().slice(0, 10)).toBe(
        "2027-02-28",
      );
    });

    it("resolves the nearest such weekday to an anchor, in either direction", () => {
      // A run of consecutive years walks the anchor's own weekday through
      // every position, exercising both the forward and backward branch.
      expect(resolve("saturday~04-25", 2024).toISOString().slice(0, 10)).toBe(
        "2024-04-27",
      ); // forward
      expect(resolve("saturday~04-25", 2025).toISOString().slice(0, 10)).toBe(
        "2025-04-26",
      ); // forward
      expect(resolve("saturday~04-25", 2026).toISOString().slice(0, 10)).toBe(
        "2026-04-25",
      ); // is one
      expect(resolve("saturday~04-25", 2027).toISOString().slice(0, 10)).toBe(
        "2027-04-24",
      ); // backward
      expect(resolve("saturday~04-25", 2028).toISOString().slice(0, 10)).toBe(
        "2028-04-22",
      ); // backward
    });

    it("rejects an unparsable rule", () => {
      expect(() => resolve("first sunday in March", 2026)).toThrow(
        /unparsable rule/,
      );
      expect(() => resolve("smurfday>=01-01", 2026)).toThrow(/unknown weekday/);
    });

    it("rejects an equinox/solstice combination that doesn't occur", () => {
      expect(() => resolve("equinox:june", 2026)).toThrow(
        /equinox is march\/september, solstice is june\/december/,
      );
      expect(() => resolve("solstice:march", 2026)).toThrow(
        /solstice is june\/december/,
      );
    });
  });

  describe("equinoxes and solstices", () => {
    const day = (rule: string, year: number) =>
      resolve(rule, year).toISOString().slice(0, 10);

    // 2024's June solstice was the earliest since 1796 and was widely reported
    // as falling on 20 June: an independent fixed point for the algorithm.
    it("computes the well-known 2024 dates", () => {
      expect(day("equinox:march", 2024)).toBe("2024-03-20");
      expect(day("solstice:june", 2024)).toBe("2024-06-20");
      expect(day("equinox:september", 2024)).toBe("2024-09-22");
      expect(day("solstice:december", 2024)).toBe("2024-12-21");
    });

    it.each([2020, 2022, 2024, 2026, 2028, 2030])(
      "keeps every event inside its expected calendar window in %i",
      (year) => {
        expect(
          Number(day("equinox:march", year).slice(8)),
        ).toBeGreaterThanOrEqual(19);
        expect(Number(day("equinox:march", year).slice(8))).toBeLessThanOrEqual(
          21,
        );
        expect(
          Number(day("solstice:june", year).slice(8)),
        ).toBeGreaterThanOrEqual(20);
        expect(Number(day("solstice:june", year).slice(8))).toBeLessThanOrEqual(
          22,
        );
        expect(
          Number(day("equinox:september", year).slice(8)),
        ).toBeGreaterThanOrEqual(21);
        expect(
          Number(day("equinox:september", year).slice(8)),
        ).toBeLessThanOrEqual(24);
        expect(
          Number(day("solstice:december", year).slice(8)),
        ).toBeGreaterThanOrEqual(20);
        expect(
          Number(day("solstice:december", year).slice(8)),
        ).toBeLessThanOrEqual(22);
      },
    );

    it("orders the four events correctly within a year, roughly a quarter apart", () => {
      const dates = [
        resolve("equinox:march", 2026),
        resolve("solstice:june", 2026),
        resolve("equinox:september", 2026),
        resolve("solstice:december", 2026),
      ];
      for (let i = 1; i < dates.length; i++) {
        const gapDays =
          (dates[i].getTime() - dates[i - 1].getTime()) / 86_400_000;
        expect(gapDays).toBeGreaterThan(88);
        expect(gapDays).toBeLessThan(95);
      }
    });

    it("classifies them as observances, not holidays", () => {
      const d = classify(
        SE,
        resolve("solstice:december", 2026).toISOString().slice(0, 10),
      );
      expect(nameList(d.observances)).toContain("Vintersolstånd");
      expect(d.name).toBeUndefined();
      expect(d.dayOff).toBe(false);
    });
  });

  describe("moon phases", () => {
    it("cycles new, first quarter, full, last quarter in order", () => {
      const phases = moonPhasesIn(2026);
      const order = ["newMoon", "firstQuarter", "fullMoon", "lastQuarter"];
      // Whichever phase the year starts mid-cycle on, each subsequent entry
      // must be the next one in the cycle.
      const start = order.indexOf(phases[0].phase);
      for (let i = 0; i < phases.length; i++) {
        expect(phases[i].phase).toBe(order[(start + i) % 4]);
      }
    });

    it("finds about 49-50 phases in a year, roughly a week apart", () => {
      const phases = moonPhasesIn(2026);
      expect(phases.length).toBeGreaterThanOrEqual(48);
      expect(phases.length).toBeLessThanOrEqual(51);
      for (let i = 1; i < phases.length; i++) {
        const gapDays =
          (Date.parse(phases[i].date) - Date.parse(phases[i - 1].date)) /
          86_400_000;
        expect(gapDays).toBeGreaterThanOrEqual(6);
        expect(gapDays).toBeLessThanOrEqual(9);
      }
    });

    it("keeps every date within the requested year", () => {
      for (const { date } of moonPhasesIn(2026))
        expect(date.slice(0, 4)).toBe("2026");
    });

    // 8 April 2024 was the new moon behind that year's total solar eclipse
    // across North America. A solar eclipse happens only at new moon, so its
    // widely reported date is an independent check on the algorithm.
    it("places the 8 April 2024 eclipse new moon correctly", () => {
      const newMoons = moonPhasesIn(2024).filter((m) => m.phase === "newMoon");
      expect(newMoons.map((m) => m.date)).toContain("2024-04-08");
    });

    it("surfaces the same fact through classifyDay, only on the days it falls", () => {
      const [first] = moonPhasesIn(2026);
      expect(classify(SE, first.date).moonPhase).toBe(first.phase);

      // The day after a phase event is not itself a phase day (phases are
      // ~7.4 days apart, so the next day is never also one).
      const after = new Date(Date.parse(first.date) + 86_400_000)
        .toISOString()
        .slice(0, 10);
      expect(classify(SE, after).moonPhase).toBeUndefined();
    });
  });

  describe("year bounds", () => {
    const names = (year: number) => holidaysIn(SE, year).map((o) => o.name);

    it("drops annandag pingst after 2004 and adds nationaldagen from 2005", () => {
      expect(names(2004)).toContain("Annandag pingst");
      expect(names(2004)).not.toContain("Sveriges nationaldag");
      expect(names(2005)).not.toContain("Annandag pingst");
      expect(names(2005)).toContain("Sveriges nationaldag");
    });
  });

  describe("classify", () => {
    it("rejects a malformed or non-existent date", () => {
      expect(() => classify(SE, "2026-6-6")).toThrow(/YYYY-MM-DD/);
      expect(() => classify(SE, "2026-02-30")).toThrow(/no such date/);
    });

    it("names a public holiday", () => {
      expect(classify(SE, "2026-06-06")).toMatchObject({
        weekday: 6,
        workday: false,
        dayOff: true,
        eveOfHoliday: false,
        name: "Sveriges nationaldag",
        kind: "statutory",
      });
    });

    it("marks julafton customary, not statutory", () => {
      expect(classify(SE, "2026-12-24")).toMatchObject({
        dayOff: true,
        name: "Julafton",
        kind: "customary",
      });
    });

    it("leaves an ordinary weekday alone", () => {
      const d = classify(SE, "2026-03-11");
      expect(d).toMatchObject({
        workday: true,
        dayOff: false,
        eveOfHoliday: false,
      });
      expect(d.name).toBeUndefined();
      expect(d.kind).toBeUndefined();
    });

    it("derives the eve of a holiday instead of listing it", () => {
      // Skärtorsdagen and valborgsmässoafton are observances in SE.json, not
      // days; eveOfHoliday is derived from the day after.
      expect(classify(SE, "2026-04-02")).toMatchObject({
        workday: true,
        eveOfHoliday: true,
      });
      expect(classify(SE, "2026-04-30")).toMatchObject({
        workday: true,
        eveOfHoliday: true,
      });
    });

    it("does not call a Friday before an ordinary weekend an eve", () => {
      expect(classify(SE, "2026-03-13")).toMatchObject({
        weekday: 5,
        eveOfHoliday: false,
      });
    });

    it("keeps both holidays when two share a date", () => {
      // 1 May 2008 was Första maj *and* Kristi himmelsfärdsdag. `name` is the
      // first of them, for the flow that wants one string; `holidays` is both.
      const d = classify(SE, "2008-05-01");
      expect(d).toMatchObject({ dayOff: true, name: "Första maj" });
      expect(nameList(d.holidays)).toEqual([
        "Första maj",
        "Kristi himmelsfärdsdag",
      ]);
      expect(
        holidaysIn(SE, 2008).filter((o) => o.date === "2008-05-01"),
      ).toHaveLength(2);
    });

    it("keeps both when the collision is decades out", () => {
      // Pingstdagen falls on 6 June — Sveriges nationaldag — in 2049 and 2055.
      for (const year of [2049, 2055]) {
        expect(nameList(classify(SE, `${year}-06-06`).holidays)).toEqual([
          "Pingstdagen",
          "Sveriges nationaldag",
        ]);
      }
    });

    it("looks into the next year to classify 31 December", () => {
      // 2025-12-31 (nyårsafton) is itself a day off, so the case to check is
      // 2025-12-30: a workday whose successor is off.
      expect(classify(SE, "2025-12-30")).toMatchObject({
        workday: true,
        eveOfHoliday: true,
      });
    });
  });

  describe("iso weeks", () => {
    const at = (date: string) => isoWeek(new Date(`${date}T00:00:00Z`));

    it.each([
      ["2026-03-11", 11, 2026],
      ["2026-01-01", 1, 2026],
      // The three days at either end of New Year where the ISO year and the
      // calendar year disagree, which is why isoYear is reported.
      ["2025-12-29", 1, 2026],
      ["2027-01-01", 53, 2026],
      ["2026-12-31", 53, 2026],
    ])("puts %s in week %i of %i", (date, week, isoYear) => {
      expect(at(date)).toEqual({ week, isoYear });
    });

    it("names the Monday and Sunday of a week", () => {
      expect(weekDates(2026, 1)).toEqual({
        start: "2025-12-29",
        end: "2026-01-04",
      });
      expect(weekDates(2026, 53)).toEqual({
        start: "2026-12-28",
        end: "2027-01-03",
      });
    });

    it("refuses a week 53 in a year that has 52", () => {
      // 2026 is a long year, 2025 is not. Without the check this would
      // silently answer with week 1 of 2026.
      expect(() => weekDates(2025, 53)).toThrow(/no week 53/);
      expect(weekDates(2026, 53).start).toBe("2026-12-28");
    });

    it("round-trips every day of a decade", () => {
      for (
        let t = Date.UTC(2020, 0, 1);
        t < Date.UTC(2030, 0, 1);
        t += 86_400_000
      ) {
        const d = new Date(t);
        const date = d.toISOString().slice(0, 10);
        const { week, isoYear } = isoWeek(d);
        const { start, end } = weekDates(isoYear, week);
        expect({ date, in: start <= date && date <= end }).toEqual({
          date,
          in: true,
        });
        expect(new Date(`${start}T00:00:00Z`).getUTCDay()).toBe(1);
      }
    });
  });

  describe("bridge days and runs", () => {
    it("derives a klämdag from its neighbours", () => {
      // Kristi himmelsfärdsdag 2026 is Thursday 14 May, so the Friday is
      // squeezed between it and the weekend. Neither day is listed as such.
      expect(classify(SE, "2026-05-15")).toMatchObject({
        workday: true,
        eveOfHoliday: false,
        bridgeDay: true,
      });
    });

    it("does not call an ordinary Friday a klämdag", () => {
      expect(classify(SE, "2026-03-13")).toMatchObject({
        workday: true,
        bridgeDay: false,
      });
    });

    it("reports the stretch of days off a date belongs to", () => {
      // Julafton through Sunday: four days, because the Monday is back at work.
      expect(classify(SE, "2026-12-24").run).toEqual({
        start: "2026-12-24",
        end: "2026-12-27",
        length: 4,
      });
      // A holiday with working days on both sides is a stretch of one.
      expect(classify(SE, "2026-05-14").run).toEqual({
        start: "2026-05-14",
        end: "2026-05-14",
        length: 1,
      });
      // An ordinary weekend is still a stretch.
      expect(classify(SE, "2026-03-14").run).toEqual({
        start: "2026-03-14",
        end: "2026-03-15",
        length: 2,
      });
    });

    it("leaves run absent on a working day", () => {
      expect(classify(SE, "2026-03-11").run).toBeUndefined();
    });
  });

  describe("working-day arithmetic", () => {
    it("shifts back to a working day, or stays put", () => {
      // The Swedish payday rule: the 25th, or the working day before it.
      expect(workdayOnOrBefore(SE, "2026-04-25")).toEqual({
        date: "2026-04-24",
        shifted: true,
      });
      expect(workdayOnOrBefore(SE, "2026-03-25")).toEqual({
        date: "2026-03-25",
        shifted: false,
      });
      // December 2026: the 25th is juldagen, the 24th julafton, and the 23rd
      // is the last working day before Christmas.
      expect(workdayOnOrBefore(SE, "2026-12-25")).toEqual({
        date: "2026-12-23",
        shifted: true,
      });
    });

    it("shifts forward the same way", () => {
      expect(workdayOnOrAfter(SE, "2026-04-25")).toEqual({
        date: "2026-04-27",
        shifted: true,
      });
      expect(workdayOnOrAfter(SE, "2026-03-25")).toEqual({
        date: "2026-03-25",
        shifted: false,
      });
    });

    it("counts working days over holidays", () => {
      // Thursday before Easter 2026: Friday is långfredagen, Monday is
      // annandag påsk, so one working day later is Tuesday the 7th.
      expect(addWorkdays(SE, "2026-04-02", 1)).toEqual({ date: "2026-04-07" });
      expect(addWorkdays(SE, "2026-04-07", -1)).toEqual({ date: "2026-04-02" });
    });

    it("never counts the starting date, working day or not", () => {
      expect(addWorkdays(SE, "2026-03-11", 1)).toEqual({ date: "2026-03-12" });
      // Juldagen is not a working day, but counting from it is still sensible.
      expect(addWorkdays(SE, "2026-12-25", 1)).toEqual({ date: "2026-12-28" });
    });

    it("hands back the date unchanged for zero, off day or not", () => {
      expect(addWorkdays(SE, "2026-12-25", 0)).toEqual({ date: "2026-12-25" });
      expect(addWorkdays(SE, "2026-03-11", 0)).toEqual({ date: "2026-03-11" });
    });

    it("rejects a fractional count", () => {
      expect(() => addWorkdays(SE, "2026-03-11", 1.5)).toThrow(/whole number/);
    });

    it("walks a long way without losing count", () => {
      // 250 working days is about a year; the point is that it crosses New
      // Year and so needs more than one year's index.
      const { date } = addWorkdays(SE, "2026-06-01", 250);
      expect(workdaysBetween(SE, "2026-06-02", date).workdays).toBe(250);
    });

    it("counts a span with both ends included", () => {
      expect(workdaysBetween(SE, "2026-03-11", "2026-03-11")).toEqual({
        workdays: 1,
        daysOff: 0,
        days: 1,
      });
      // Nyårsdagen alone: one day, no working days.
      expect(workdaysBetween(SE, "2026-01-01", "2026-01-01")).toEqual({
        workdays: 0,
        daysOff: 1,
        days: 1,
      });
      expect(workdaysBetween(SE, "2026-01-01", "2026-12-31")).toMatchObject({
        days: 365,
      });
    });

    it("agrees with listHolidays on how many days off a year has", () => {
      const { workdays, daysOff, days } = workdaysBetween(
        SE,
        "2026-01-01",
        "2026-12-31",
      );
      expect(workdays + daysOff).toBe(days);
      // 104 weekend days in 2026, plus every holiday that misses the weekend.
      const offHolidays = holidaysIn(SE, 2026).filter((o) => {
        const wd = new Date(`${o.date}T00:00:00Z`).getUTCDay();
        return wd !== 0 && wd !== 6;
      });
      expect(daysOff).toBe(104 + new Set(offHolidays.map((o) => o.date)).size);
    });

    it("refuses a backwards span", () => {
      expect(() => workdaysBetween(SE, "2026-03-11", "2026-03-10")).toThrow(
        /is before/,
      );
    });
  });

  describe("name days", () => {
    it("reads the day's names", () => {
      expect(classify(SE, "2026-12-13").names).toEqual(["Lucia"]);
      expect(classify(SE, "2026-06-06").names).toEqual(["Gustav", "Gösta"]);
      expect(classify(SE, "2026-02-14").names).toEqual(["Valentin"]);
    });

    it("leaves the nameless days empty rather than absent", () => {
      // The Swedish list gives no names to the major feasts — the day's own
      // name is the day. A flow joining names must not meet undefined.
      expect(classify(SE, "2026-01-01").names).toEqual([]);
      expect(classify(SE, "2026-12-25").names).toEqual([]);
    });

    it("looks a name up in the other direction", () => {
      expect(whenIsNameDay(SE, "Lucia", 2026)).toEqual(["2026-12-13"]);
      expect(whenIsNameDay(SE, "viktor", 2026)).toEqual(
        whenIsNameDay(SE, "Viktor", 2026),
      );
      expect(whenIsNameDay(SE, "Nobodyshere", 2026)).toEqual([]);
      expect(whenIsNameDay(SE, "  ", 2026)).toEqual([]);
    });

    it("matches a whole name, not a fragment", () => {
      // Susanna has her own day; asking for Anna must not return it.
      const anna = whenIsNameDay(SE, "Anna", 2026);
      const susanna = whenIsNameDay(SE, "Susanna", 2026);
      expect(anna).toHaveLength(1);
      expect(susanna).toHaveLength(1);
      expect(anna).not.toEqual(susanna);
    });

    it("round-trips every name in the list", () => {
      for (const [mmdd, names] of Object.entries(SE.calendar.names)) {
        for (const name of names) {
          expect(whenIsNameDay(SE, name, 2026), name).toContain(`2026-${mmdd}`);
          // 2026 is not a leap year, so 02-29 has no date to be found on.
          if (mmdd !== "02-29")
            expect(classify(SE, `2026-${mmdd}`).names).toContain(name);
        }
      }
    });

    it("drops 29 February in a year that does not have one", () => {
      const leap = {
        ...SE,
        calendar: { ...SE.calendar, names: { "02-29": ["Skottdagen"] } },
      };
      expect(whenIsNameDay(leap, "Skottdagen", 2028)).toEqual(["2028-02-29"]);
      expect(whenIsNameDay(leap, "Skottdagen", 2026)).toEqual([]);
    });

    it("carries the whole list", () => {
      const total = Object.values(SE.calendar.names).reduce(
        (n, x) => n + x.length,
        0,
      );
      expect(Object.keys(SE.calendar.names)).toHaveLength(359);
      expect(total).toBe(619);
    });
  });

  describe("observances and flag days", () => {
    it("names a day that does not stop work", () => {
      const d = classify(SE, "2026-12-10");
      expect(d).toMatchObject({ workday: true, dayOff: false, flagDay: true });
      expect(nameList(d.observances)).toEqual(["Nobeldagen"]);
      expect(d.name).toBeUndefined();
    });

    it("keeps both observances when two share a date", () => {
      // 30 April is Valborgsmässoafton and the King's birthday.
      expect(nameList(classify(SE, "2026-04-30").observances)).toEqual([
        "Valborgsmässoafton",
        "Kung Carl XVI Gustafs födelsedag",
      ]);
    });

    it("flies the flag on a holiday and on a working day alike", () => {
      expect(classify(SE, "2026-01-01")).toMatchObject({
        dayOff: true,
        flagDay: true,
      });
      expect(classify(SE, "2026-11-06")).toMatchObject({
        workday: true,
        flagDay: true,
      });
      // FN-dagen falls on a Saturday in 2026: still a flag day, still a day off.
      expect(classify(SE, "2026-10-24")).toMatchObject({
        dayOff: true,
        flagDay: true,
      });
      // Midsommarafton is a day off that is not a flag day.
      expect(classify(SE, "2026-06-19")).toMatchObject({
        dayOff: true,
        flagDay: false,
      });
    });

    it("keeps observances out of listHolidays", () => {
      expect(holidaysIn(SE, 2026).map((o) => o.name)).not.toContain(
        "Nobeldagen",
      );
      expect(observancesIn(SE, 2026).map((o) => o.name)).not.toContain(
        "Juldagen",
      );
    });

    it("holds the election only every fourth year", () => {
      const election = (year: number) =>
        observancesIn(SE, year).filter(
          (o) => o.name === "Val till Sveriges riksdag",
        );
      expect(election(2026)).toEqual([
        {
          date: "2026-09-13",
          name: "Val till Sveriges riksdag",
          scope: "national",
          flagDay: true,
        },
      ]);
      expect(election(2030)).toHaveLength(1);
      expect(election(2027)).toEqual([]);
      expect(election(2028)).toEqual([]);
      expect(election(2018)).toEqual([]); // before `from`
    });

    it("places mors dag and fars dag on the right Sundays", () => {
      // Last Sunday in May, and the second Sunday in November.
      const on = (year: number, name: string) =>
        observancesIn(SE, year).find((o) => o.name === name)?.date;
      expect(on(2026, "Mors dag")).toBe("2026-05-31");
      expect(on(2027, "Mors dag")).toBe("2027-05-30");
      expect(on(2026, "Fars dag")).toBe("2026-11-08");
      expect(on(2027, "Fars dag")).toBe("2027-11-14");
    });

    it("puts the clock changes on the last Sundays of March and October", () => {
      const on = (year: number, name: string) =>
        observancesIn(SE, year).find((o) => o.name === name)?.date;
      expect(on(2026, "Sommartid börjar")).toBe("2026-03-29");
      expect(on(2026, "Sommartid slutar")).toBe("2026-10-25");
    });
  });

  describe("theme days", () => {
    it("carries the whole list, disjoint from days and observances", () => {
      expect(SE.calendar.themeDays).toHaveLength(878);
      const named = new Set(
        [...SE.calendar.days, ...SE.calendar.observances].map((d) =>
          d.name.toLowerCase(),
        ),
      );
      for (const t of SE.calendar.themeDays) {
        expect(named.has(t.name.toLowerCase()), t.name).toBe(false);
      }
    });

    it("places a fixed-date theme day every year", () => {
      const on = (year: number) =>
        themeDaysIn(SE, year).find(
          (t) => t.name === "Internationella pizzadagen",
        )?.date;
      expect(on(2026)).toBe("2026-01-01");
      expect(on(2027)).toBe("2027-01-01");
    });

    it("places an nth-weekday-of-month theme day correctly", () => {
      const on = (year: number) =>
        themeDaysIn(SE, year).find((t) => t.name === "Blue Monday")?.date;
      expect(on(2026)).toBe("2026-01-19");
      expect(on(2027)).toBe("2027-01-18");
    });

    it("places an Easter-relative theme day correctly", () => {
      const on = (year: number) =>
        themeDaysIn(SE, year).find((t) => t.name === "Fastlagssöndagen")?.date;
      expect(on(2026)).toBe("2026-02-15");
      expect(on(2027)).toBe("2027-02-07");
    });

    it("chains a theme day defined relative to another theme day", () => {
      // Kattens dag ("samma dag som första advent") depends on a rule resolved
      // for a different theme day, not a fixed date of its own.
      const on = (year: number) =>
        themeDaysIn(SE, year).find((t) => t.name === "Kattens dag")?.date;
      expect(on(2026)).toBe("2026-11-29");
      expect(on(2027)).toBe("2027-11-28");
    });

    it("places a theme day anchored to an equinox or solstice", () => {
      // D-vitaminens dag and Trappans dag are "samma som höstdagjämningen";
      // Internationella ALS-dagen is "på sommarsolståndet".
      const on = (year: number, name: string) =>
        themeDaysIn(SE, year).find((t) => t.name === name)?.date;
      expect(on(2026, "D-vitaminens dag")).toBe("2026-09-23");
      expect(on(2027, "D-vitaminens dag")).toBe("2027-09-23");
      expect(on(2026, "Trappans dag")).toBe("2026-09-23");
      expect(on(2027, "Trappans dag")).toBe("2027-09-23");
      expect(on(2026, "Internationella ALS-dagen")).toBe("2026-06-21");
      expect(on(2027, "Internationella ALS-dagen")).toBe("2027-06-21");
    });

    it("places a theme day on the last-or-nearest weekday forms", () => {
      // Kälkåkningens dag ("sista söndagen i februari") and Internationella
      // Marconidagen ("lördagen närmast den 25e april").
      const on = (year: number, name: string) =>
        themeDaysIn(SE, year).find((t) => t.name === name)?.date;
      expect(on(2026, "Kälkåkningens dag")).toBe("2026-02-22");
      expect(on(2027, "Kälkåkningens dag")).toBe("2027-02-28");
      expect(on(2026, "Internationella Marconidagen")).toBe("2026-04-25");
      expect(on(2027, "Internationella Marconidagen")).toBe("2027-04-24");
    });

    describe("special:<slug> theme days", () => {
      // The fifth `on` form: a rule that lives in src/data/SE.specials.ts as
      // real code, referenced from SE.json by slug, rather than a rule string
      // resolve() can parse on its own.
      const on = (year: number, name: string) =>
        themeDaysIn(SE, year).find((t) => t.name === name)?.date;

      it("matches stated dates", () => {
        // Ostronets dag: ("lördagen vecka 37").
        expect(on(2026, "Ostronets dag")).toBe("2026-09-12");
        // Alla chefers dag: ("16 oktober, infaller det på en helg är det närmsta
        // veckodagen").
        expect(on(2026, "Alla chefers dag")).toBe("2026-10-16");
        // Internationella sekreterardagen("onsdagen i den sista fulla veckan i april")
        expect(on(2027, "Internationella sekreterardagen")).toBe("2027-04-21");
        // Världssnödagen: ("söndag i vecka 3")
        expect(on(2027, "Världssnödagen")).toBe("2027-01-24");
        // Programmerarens dag: ("årets 256e dag").
        expect(on(2026, "Programmerarens dag")).toBe("2026-09-13");
      });

      it("counts Programmerarens dag into the year, not off a fixed date", () => {
        // Day 256 is 13 September in a common year and 12 September in a leap
        // one — which is why a fixed "09-13" would be wrong every fourth year.
        expect(on(2026, "Programmerarens dag")).toBe("2026-09-13");
        expect(on(2027, "Programmerarens dag")).toBe("2027-09-13");
        expect(on(2028, "Programmerarens dag")).toBe("2028-09-12");
        expect(on(2100, "Programmerarens dag")).toBe("2100-09-13");
      });

      it("shifts Alla chefers dag off the weekend in either direction", () => {
        // 16 October a Thursday (2026, unchanged), a Friday-shifted Saturday
        // (2027 -> the 15th) and a Monday-shifted Sunday (2033 -> the 17th).
        expect(on(2026, "Alla chefers dag")).toBe("2026-10-16");
        expect(on(2027, "Alla chefers dag")).toBe("2027-10-15");
        expect(on(2033, "Alla chefers dag")).toBe("2033-10-17");
      });

      it("resolves decades out, with no window to run out of", () => {
        for (const name of Object.keys(SE_SPECIALS).map(
          (slug) =>
            SE.calendar.themeDays.find((t) => t.on === `special:${slug}`)!.name,
        )) {
          expect(on(2075, name), name).toBeDefined();
          expect(on(1900, name), name).toBeDefined();
        }
      });

      it("rejects an unregistered special slug at load, not at first use", () => {
        expect(() =>
          parseCountry(
            {
              country: "SE",
              name: "S",
              language: "sv",
              firstDayOfWeek: 1,
              weekend: [0],
              days: [],
              themeDays: [{ on: "special:nonexistent", name: "N" }],
            },
            "SE",
            SE_SPECIALS,
          ),
        ).toThrow(/no special rule registered for "nonexistent"/);
      });
    });

    it("is surfaced by classifyDay, without the redundant date", () => {
      const d = classify(SE, "2026-01-01");
      expect(d.themeDays).toEqual([{ name: "Internationella pizzadagen" }]);
      // The date is the date being classified, so the entries do not repeat it.
      for (const t of d.themeDays!) expect("date" in t).toBe(false);
    });

    it("agrees day for day with listThemeDays", () => {
      const byDate = new Map<string, string[]>();
      for (const t of themeDaysIn(SE, 2026)) {
        byDate.set(t.date, [...(byDate.get(t.date) ?? []), t.name]);
      }
      for (const date of ["2026-01-01", "2026-03-21", "2026-07-04"]) {
        expect(
          classify(SE, date).themeDays?.map((t) => t.name),
          date,
        ).toEqual(byDate.get(date) ?? []);
      }
    });

    it("is absent, not empty, where a country keeps no list", () => {
      const thin = parseCountry(
        {
          country: "US",
          name: "United States",
          language: "en",
          firstDayOfWeek: 0,
          weekend: [6, 0],
          days: [{ on: "07-04", name: "Independence Day", kind: "statutory" }],
        },
        "US",
      );
      const J: Jurisdiction = { code: "US", country: "US", calendar: thin };
      // The same distinction `names` draws: no list here, as against no
      // theme day today.
      expect("themeDays" in classify(J, "2026-01-01")).toBe(false);
      expect(classify(SE, "2026-01-07").themeDays).toEqual([
        { name: "Temadagens dag" },
      ]);
    });
  });

  describe("against Sweden's official calendar", () => {
    // test/se-official.json is sholiday.faboul.se's answer, captured once. It
    // is the only check here against an independent source, and it covers
    // four separate claims.
    it.each(Object.keys(official.years))(
      "agrees for every day of %s",
      (year) => {
        const expected = new Map(
          official.years[year as keyof typeof official.years].map(
            ([date, off, eve, klam, flag]) => [
              date as string,
              {
                off: off === 1,
                eve: eve === 1,
                bridge: klam === 1,
                flag: flag === 1,
              },
            ],
          ),
        );

        const start = Date.UTC(Number(year), 0, 1);
        const end = Date.UTC(Number(year) + 1, 0, 1);
        for (let t = start; t < end; t += 86_400_000) {
          const date = new Date(t).toISOString().slice(0, 10);
          const got = classify(SE, date);
          const want = expected.get(date) ?? {
            off: false,
            eve: false,
            bridge: false,
            flag: false,
          };
          expect({
            date,
            off: got.dayOff,
            eve: got.eveOfHoliday,
            bridge: got.bridgeDay,
            flag: got.flagDay,
          }).toEqual({ date, ...want });
        }
      },
    );

    it("names the same helgdagsaftnar", () => {
      // Trettondagsafton, skärtorsdagen, valborgsmässoafton, pingstafton and
      // allhelgonaafton are rules in SE.json; these are the dates the official
      // calendar puts them on.
      for (const [date, name] of Object.entries(official.helgdagsafton)) {
        expect(nameList(classify(SE, date).observances), date).toContain(name);
      }
    });
  });

  describe("country files", () => {
    /**
     * A minimal valid country file. Each case below breaks it in exactly one
     * way, by overriding one key.
     */
    const file = (extra: Record<string, unknown> = {}) => ({
      country: "SE",
      name: "S",
      language: "sv",
      firstDayOfWeek: 1,
      weekend: [0],
      days: [],
      ...extra,
    });

    it.each([
      [file({ country: "XX" }), /declares country/],
      [file({ weekend: [7] }), /weekday numbers/],
      [file({ weekend: [0, 1, 2, 3, 4, 5, 6] }), /no working days/],
      [file({ language: undefined }), /has no language/],
      [file({ firstDayOfWeek: 7 }), /has no firstDayOfWeek/],
      [file({ firstDayOfWeek: undefined }), /has no firstDayOfWeek/],
      [file({ substitution: "sometimes" }), /has substitution "sometimes"/],
      [file({ validFrom: 2030, validUntil: 2020 }), /validFrom after its/],
      [file({ validUntil: "soon" }), /validUntil that is not a whole year/],
      [
        file({ days: [{ on: "01-01", name: "N", kind: "half" }] }),
        /has kind "half"/,
      ],
      [
        file({
          days: [{ on: "1st sunday in March", name: "N", kind: "statutory" }],
        }),
        /unparsable rule/,
      ],
      [
        file({
          days: [{ on: "smurfday>=01-01", name: "N", kind: "statutory" }],
        }),
        /names no weekday/,
      ],
      [
        file({ observances: [{ on: "01-01", name: "N", every: 4 }] }),
        /every but no from/,
      ],
      [
        file({
          observances: [{ on: "01-01", name: "N", from: 2000, every: 1 }],
        }),
        /expected a whole number of 2 or more/,
      ],
      [
        file({ observances: [{ on: "not a rule", name: "N" }] }),
        /observances\[0\] has an unparsable rule/,
      ],
      [file({ names: { "1-1": ["N"] } }), /names has key "1-1"/],
      [file({ names: { "01-01": "Nils" } }), /is not a list of names/],
      [
        file({
          days: [{ on: "01-01", name: "N", kind: "statutory", flagDay: "yes" }],
        }),
        /flagDay that is not a boolean/,
      ],
      [
        file({
          days: [{ on: "01-01", name: "N", kind: "statutory", englishName: 1 }],
        }),
        /englishName that is not a string/,
      ],
      [
        file({ observances: [{ on: "equinox:june", name: "N" }] }),
        /equinox is march\/september, solstice is june\/december/,
      ],
      [
        file({ observances: [{ on: "solstice:march", name: "N" }] }),
        /equinox is march\/september, solstice is june\/december/,
      ],
      // A region code has to name the country it is under, because that is
      // what lets `DE-BY` be answerable on its own: it says which file to read.
      [
        file({ regions: [{ code: "BY", name: "Bayern" }] }),
        /regions\[0\] has code "BY"/,
      ],
      [file({ regions: [{ code: "SE-AB" }] }), /regions\[0\] has no name/],
      [
        file({
          regions: [
            { code: "SE-AB", name: "A" },
            { code: "SE-AB", name: "B" },
          ],
        }),
        /lists a region twice/,
      ],
      // Without this check, a typo would give a holiday to a subdivision
      // that does not exist.
      [
        file({
          regions: [{ code: "SE-AB", name: "A" }],
          days: [
            { on: "01-01", name: "N", kind: "statutory", regions: ["SE-XX"] },
          ],
        }),
        /days\[0\] names no region "SE-XX"/,
      ],
      [
        file({
          days: [{ on: "01-01", name: "N", kind: "statutory", regions: [] }],
        }),
        /regions that is not a non-empty list/,
      ],
      [
        file({
          days: [
            { on: "01-01", name: "N", kind: "statutory", substitute: "maybe" },
          ],
        }),
        /has substitute "maybe"/,
      ],
    ])("rejects a malformed file (%#)", (raw, message) => {
      expect(() => parseCountry(raw, "SE")).toThrow(message);
    });

    it("defaults the optional country-level fields", () => {
      const country = parseCountry(file(), "SE");
      expect(country.substitution).toBe("none");
      expect(country.regions).toEqual([]);
      expect(country.validFrom).toBeUndefined();
      expect(country.validUntil).toBeUndefined();
    });

    it("accepts an equinox/solstice rule", () => {
      const country = parseCountry(
        file({
          observances: [{ on: "solstice:december", name: "Vintersolstånd" }],
        }),
        "SE",
      );
      expect(country.observances).toEqual([
        { on: "solstice:december", name: "Vintersolstånd" },
      ]);
    });

    it("accepts the <= and ~ weekday operators, and still rejects an unknown weekday on either", () => {
      const country = parseCountry(
        file({
          observances: [
            { on: "sunday<=03-00", name: "A" },
            { on: "saturday~04-25", name: "B" },
          ],
        }),
        "SE",
      );
      expect(country.observances).toEqual([
        { on: "sunday<=03-00", name: "A" },
        { on: "saturday~04-25", name: "B" },
      ]);

      expect(() =>
        parseCountry(
          file({ observances: [{ on: "smurfday<=03-00", name: "N" }] }),
          "SE",
        ),
      ).toThrow(/names no weekday/);
    });
  });

  describe("every country file", () => {
    it.each(Object.keys(COUNTRIES))("%s resolves cleanly", (code) => {
      const j = jurisdictionFor(code);
      const country = j.calendar;
      expect(country.country).toBe(code);
      expect(country.weekend.every((d) => d >= 0 && d <= 6)).toBe(true);

      for (let year = 1990; year <= 2100; year++) {
        for (const table of [
          holidaysIn(j, year),
          observancesIn(j, year),
          themeDaysIn(j, year),
        ]) {
          const dates = table.map((d) => d.date);
          expect(dates, `${code} ${year} is unsorted`).toEqual(
            [...dates].sort(),
          );
          // A *rule* must never resolve outside the year it was asked about.
          // Its closure may: under substitution a New Year's Day holiday is
          // observed on 31 December of the year before, so the invariant is
          // about the nominal date, which is the one the rule produced.
          for (const d of table) {
            const nominal =
              (d as { nominalDate?: string }).nominalDate ?? d.date;
            expect(nominal.startsWith(String(year))).toBe(true);
          }
        }
      }

      // Every name day must sit on a date the country's own calendar has.
      for (const mmdd of Object.keys(country.names)) {
        expect(
          namesOn(j, new Date(`2028-${mmdd}T00:00:00Z`)),
          mmdd,
        ).not.toHaveLength(0);
      }
    });
  });

  describe("substitution", () => {
    /** The United Kingdom's rule, on the three days that exercise it. */
    const gb = parseCountry(
      {
        country: "GB",
        name: "United Kingdom",
        language: "en",
        firstDayOfWeek: 1,
        weekend: [6, 0],
        substitution: "nextWorkday",
        days: [
          { on: "01-01", name: "New Year's Day", kind: "statutory" },
          { on: "12-25", name: "Christmas Day", kind: "statutory" },
          { on: "12-26", name: "Boxing Day", kind: "statutory" },
        ],
      },
      "GB",
    );
    const GB: Jurisdiction = { code: "GB", country: "GB", calendar: gb };

    /** The United States federal rule, which moves in both directions. */
    const us = parseCountry(
      {
        country: "US",
        name: "United States",
        language: "en",
        firstDayOfWeek: 0,
        weekend: [6, 0],
        substitution: "nearestWorkday",
        days: [
          { on: "01-01", name: "New Year's Day", kind: "statutory" },
          { on: "07-04", name: "Independence Day", kind: "statutory" },
          { on: "12-25", name: "Christmas Day", kind: "statutory" },
        ],
      },
      "US",
    );
    const US: Jurisdiction = { code: "US", country: "US", calendar: us };

    const on = (j: Jurisdiction, year: number, name: string) =>
      holidaysIn(j, year).find((h) => h.name === name);

    it("leaves a holiday that already falls on a working day alone", () => {
      expect(on(GB, 2020, "New Year's Day")).toMatchObject({
        date: "2020-01-01",
      });
      expect(on(GB, 2020, "New Year's Day")?.nominalDate).toBeUndefined();
    });

    it("cascades past the holiday a substitute would collide with", () => {
      // Christmas Day 2021 is a Saturday and Boxing Day the Sunday after, so
      // the two closures land on the Monday and the Tuesday — the Monday is
      // taken by the time Boxing Day looks at it.
      expect(on(GB, 2021, "Christmas Day")).toMatchObject({
        date: "2021-12-27",
        nominalDate: "2021-12-25",
      });
      expect(on(GB, 2021, "Boxing Day")).toMatchObject({
        date: "2021-12-28",
        nominalDate: "2021-12-26",
      });
    });

    it("steps over a holiday that kept its own date", () => {
      // 2022 is the other arrangement: Christmas on the Sunday, Boxing Day on
      // the Monday. Boxing Day never moves, so Christmas has to go past it.
      expect(on(GB, 2022, "Boxing Day")).toMatchObject({
        date: "2022-12-26",
      });
      expect(on(GB, 2022, "Boxing Day")?.nominalDate).toBeUndefined();
      expect(on(GB, 2022, "Christmas Day")).toMatchObject({
        date: "2022-12-27",
        nominalDate: "2022-12-25",
      });
    });

    it("walks over the whole weekend, not just one day", () => {
      // 1 January 2022 is a Saturday: the next *working* day is the Monday.
      expect(on(GB, 2022, "New Year's Day")).toMatchObject({
        date: "2022-01-03",
        nominalDate: "2022-01-01",
      });
    });

    it("moves back from a Saturday and forward from a Sunday", () => {
      expect(on(US, 2021, "Christmas Day")).toMatchObject({
        date: "2021-12-24",
        nominalDate: "2021-12-25",
      });
      expect(on(US, 2021, "Independence Day")).toMatchObject({
        date: "2021-07-05",
        nominalDate: "2021-07-04",
      });
    });

    it("lets a closure land in the previous calendar year", () => {
      // The case that makes a year's days off not all resolvable from that
      // year's own rules: 1 January 2022 is a Saturday, so the United States
      // closed on Friday 31 December 2021.
      expect(on(US, 2022, "New Year's Day")).toMatchObject({
        date: "2021-12-31",
        nominalDate: "2022-01-01",
      });
      // ...and the oracle has to have looked into 2022 to know it.
      expect(classify(US, "2021-12-31")).toMatchObject({
        dayOff: true,
        name: "New Year's Day",
      });
      expect(classify(US, "2021-12-30")).toMatchObject({
        workday: true,
        eveOfHoliday: true,
      });
    });

    it("reports the move from both ends", () => {
      const nominal = classify(GB, "2021-12-25");
      expect(nominal.holidays[0]).toMatchObject({
        name: "Christmas Day",
        observedOn: "2021-12-27",
      });
      expect(nominal.holidays[0].substituteFor).toBeUndefined();

      const substitute = classify(GB, "2021-12-27");
      expect(substitute).toMatchObject({ dayOff: true, name: "Christmas Day" });
      expect(substitute.holidays[0]).toMatchObject({
        substituteFor: "2021-12-25",
      });
      expect(substitute.holidays[0].observedOn).toBeUndefined();
    });

    it("obeys a per-day override of the country's own rule", () => {
      // Australia's shape: the national day moves off a weekend, Anzac Day
      // does not.
      const au = parseCountry(
        {
          country: "AU",
          name: "Australia",
          language: "en",
          firstDayOfWeek: 1,
          weekend: [6, 0],
          substitution: "nearestWorkday",
          days: [
            { on: "01-26", name: "Australia Day", kind: "statutory" },
            {
              on: "04-25",
              name: "Anzac Day",
              kind: "statutory",
              substitute: "none",
            },
          ],
        },
        "AU",
      );
      const AU: Jurisdiction = { code: "AU", country: "AU", calendar: au };
      // 25 April 2026 is a Saturday and stays one.
      expect(on(AU, 2026, "Anzac Day")).toMatchObject({ date: "2026-04-25" });
      expect(on(AU, 2026, "Anzac Day")?.nominalDate).toBeUndefined();
    });

    it("never substitutes an optional day, which closes nothing", () => {
      const opt = parseCountry(
        {
          country: "US",
          name: "United States",
          language: "en",
          firstDayOfWeek: 0,
          weekend: [6, 0],
          substitution: "nearestWorkday",
          days: [{ on: "07-04", name: "Fourth", kind: "optional" }],
        },
        "US",
      );
      const J: Jurisdiction = { code: "US", country: "US", calendar: opt };
      expect(on(J, 2021, "Fourth")).toMatchObject({ date: "2021-07-04" });
      // 4 July 2021 is a Sunday, and off for being one — but the holiday
      // closes nothing, so nothing moves to the Monday after it.
      expect(classify(J, "2021-07-04")).toMatchObject({
        dayOff: true,
        name: "Fourth",
      });
      const monday = classify(J, "2021-07-05");
      expect(monday.workday).toBe(true);
      expect(monday.name).toBeUndefined();
    });
  });

  describe("regions", () => {
    const de = parseCountry(
      {
        country: "DE",
        name: "Deutschland",
        language: "de",
        firstDayOfWeek: 1,
        weekend: [6, 0],
        regions: [
          { code: "DE-BY", name: "Bayern" },
          { code: "DE-BE", name: "Berlin" },
        ],
        days: [
          {
            on: "10-03",
            name: "Tag der Deutschen Einheit",
            englishName: "German Unity Day",
            kind: "statutory",
          },
          {
            on: "11-01",
            name: "Allerheiligen",
            englishName: "All Saints' Day",
            kind: "statutory",
            regions: ["DE-BY"],
          },
        ],
        observances: [
          {
            on: "03-08",
            name: "Internationaler Frauentag",
            regions: ["DE-BE"],
          },
        ],
      },
      "DE",
    );
    const DE: Jurisdiction = { code: "DE", country: "DE", calendar: de };
    const BY: Jurisdiction = {
      code: "DE-BY",
      country: "DE",
      region: "DE-BY",
      calendar: de,
    };
    const BE: Jurisdiction = {
      code: "DE-BE",
      country: "DE",
      region: "DE-BE",
      calendar: de,
    };

    it("answers with the nationwide days alone for the country", () => {
      expect(nameList(holidaysIn(DE, 2027))).toEqual([
        "Tag der Deutschen Einheit",
      ]);
      // 1 November 2027 is a Monday, and a working one outside Bayern.
      const d = classify(DE, "2027-11-01");
      expect(d.workday).toBe(true);
      expect(d.name).toBeUndefined();
    });

    it("adds the subdivision's own days for a subdivision", () => {
      expect(nameList(holidaysIn(BY, 2027))).toEqual([
        "Tag der Deutschen Einheit",
        "Allerheiligen",
      ]);
      const d = classify(BY, "2027-11-01");
      expect(d).toMatchObject({ dayOff: true, name: "Allerheiligen" });
      expect(d.holidays[0]).toMatchObject({
        scope: "regional",
        regions: ["DE-BY"],
        englishName: "All Saints' Day",
      });
      // ...and not another subdivision's.
      expect(nameList(holidaysIn(BE, 2027))).toEqual([
        "Tag der Deutschen Einheit",
      ]);
    });

    it("lists the whole country on request, saying where each applies", () => {
      const all = holidaysIn(DE, 2027, { allRegions: true });
      expect(nameList(all)).toEqual([
        "Tag der Deutschen Einheit",
        "Allerheiligen",
      ]);
      expect(all.map((h) => h.scope)).toEqual(["national", "regional"]);
      expect(all[1].regions).toEqual(["DE-BY"]);
    });

    it("filters observances the same way", () => {
      expect(nameList(observancesIn(DE, 2027))).toEqual([]);
      expect(nameList(observancesIn(BE, 2027))).toEqual([
        "Internationaler Frauentag",
      ]);
      expect(nameList(observancesIn(DE, 2027, { allRegions: true }))).toEqual([
        "Internationaler Frauentag",
      ]);
      expect(observancesIn(BE, 2027)[0]).toMatchObject({
        scope: "regional",
        regions: ["DE-BE"],
      });
    });

    it("loses a holiday to a Sunday where the country does not substitute", () => {
      // 3 October 2027 is a Sunday. With `substitution: "none"`, Germany
      // takes nothing in its place.
      expect(holidaysIn(DE, 2027)[0]).toMatchObject({ date: "2027-10-03" });
      expect(holidaysIn(DE, 2027)[0].nominalDate).toBeUndefined();
      expect(classify(DE, "2027-10-04")).toMatchObject({ workday: true });
    });
  });

  describe("describeJurisdiction", () => {
    it("describes the install", () => {
      expect(describeJurisdiction(SE)).toEqual({
        jurisdiction: "SE",
        country: "SE",
        name: "Sweden",
        language: "sv",
        weekend: [6, 0],
        firstDayOfWeek: 1,
        substitution: "none",
        hasNameDays: true,
        hasFlagDays: true,
        hasThemeDays: true,
        regions: [],
      });
    });

    it("takes its name and language from the subdivision when there is one", () => {
      const ch = parseCountry(
        {
          country: "CH",
          name: "Schweiz",
          language: "de",
          firstDayOfWeek: 1,
          weekend: [6, 0],
          regions: [{ code: "CH-GE", name: "Genève", language: "fr" }],
          days: [],
        },
        "CH",
      );
      expect(
        describeJurisdiction({
          code: "CH-GE",
          country: "CH",
          region: "CH-GE",
          calendar: ch,
        }),
      ).toMatchObject({ name: "Genève", language: "fr" });
      expect(
        describeJurisdiction({ code: "CH", country: "CH", calendar: ch }),
      ).toMatchObject({ name: "Schweiz", language: "de" });
    });

    it("reports the tables a thin calendar does not carry", () => {
      const thin = parseCountry(
        {
          country: "US",
          name: "United States",
          language: "en",
          firstDayOfWeek: 0,
          weekend: [6, 0],
          days: [{ on: "07-04", name: "Independence Day", kind: "statutory" }],
        },
        "US",
      );
      const J: Jurisdiction = { code: "US", country: "US", calendar: thin };
      expect(describeJurisdiction(J)).toMatchObject({
        hasNameDays: false,
        hasFlagDays: false,
        hasThemeDays: false,
      });

      // ...and the answers agree with it: absent, not empty and not false.
      const d = classify(J, "2026-07-04");
      expect(d.names).toBeUndefined();
      expect(d.flagDay).toBeUndefined();
      expect(d.holidays[0].flagDay).toBeUndefined();
      expect(holidaysIn(J, 2026)[0].flagDay).toBeUndefined();
      expect(themeDaysIn(J, 2026)).toEqual([]);

      // An empty list means "that name is not celebrated", so a country with
      // no list throws instead.
      expect(() => whenIsNameDay(J, "Anna", 2026)).toThrow(
        /keeps no name-day list/,
      );
    });
  });

  describe("a calendar with a horizon", () => {
    const bounded = parseCountry(
      {
        country: "SE",
        name: "S",
        language: "sv",
        firstDayOfWeek: 1,
        weekend: [6, 0],
        validFrom: 2020,
        validUntil: 2030,
        days: [{ on: "01-01", name: "N", kind: "statutory" }],
      },
      "SE",
    );
    const B: Jurisdiction = { code: "SE", country: "SE", calendar: bounded };

    it("answers inside the range, including at its edges", () => {
      expect(holidaysIn(B, 2020)).toHaveLength(1);
      // The last covered day still answers, even though saying whether it is
      // an eve means peeking at a date the file does not cover.
      expect(classify(B, "2030-12-31")).toMatchObject({ eveOfHoliday: false });
    });

    it("refuses a date or a year outside it", () => {
      expect(() => holidaysIn(B, 2031)).toThrow(/cannot answer for 2031/);
      expect(() => observancesIn(B, 2019)).toThrow(/cannot answer for 2019/);
      expect(() => classify(B, "2031-01-02")).toThrow(/cannot answer for 2031/);
      expect(() => workdaysBetween(B, "2029-01-01", "2031-01-01")).toThrow(
        /cannot answer for 2031/,
      );
    });

    it("refuses a walk that leaves it, not just a start outside it", () => {
      expect(() => addWorkdays(B, "2030-12-01", 60)).toThrow(
        /cannot answer for 2031/,
      );
      expect(addWorkdays(B, "2030-12-01", 5)).toEqual({ date: "2030-12-06" });
    });
  });

  describe("national days", () => {
    // The collection belongs to no jurisdiction, so every test here passes a
    // language rather than a `Jurisdiction`.
    const on = (code: string, year: number, language = "en") =>
      nationalDaysIn(NATIONAL_DAYS, year, language)
        .filter((d) => d.country === code)
        .map((d) => d.date);

    it("places the fixed-date national days", () => {
      expect(on("SE", 2026)).toEqual(["2026-06-06"]);
      expect(on("NO", 2026)).toEqual(["2026-05-17"]);
      expect(on("US", 2026)).toEqual(["2026-07-04"]);
      expect(on("FR", 2027)).toEqual(["2027-07-14"]);
      expect(on("DE", 2027)).toEqual(["2027-10-03"]);
    });

    it("resolves the one entry stated as a weekday rule", () => {
      // The King's Official Birthday: the third Saturday in June.
      expect(on("GB", 2026)).toEqual(["2026-06-20"]);
      expect(on("GB", 2027)).toEqual(["2027-06-19"]);
    });

    it("keeps every day of a country that has several", () => {
      expect(on("MT", 2026)).toEqual([
        "2026-03-31",
        "2026-06-07",
        "2026-09-08",
        "2026-09-21",
        "2026-12-13",
      ]);
    });

    it("keeps every country sharing a date", () => {
      const first = nationalDaysIn(NATIONAL_DAYS, 2026, "en").filter(
        (d) => d.date === "2026-01-01",
      );
      expect(first.map((d) => d.country)).toEqual(["CU", "HT", "SD", "TW"]);
    });

    it("localises the country name and falls back to English", () => {
      const sv = nationalDaysIn(NATIONAL_DAYS, 2026, "sv");
      const name = (code: string) =>
        sv.find((d) => d.country === code)?.countryName;
      expect(name("SE")).toBe("Sverige");
      expect(name("NO")).toBe("Norge");
      expect(name("GB")).toBe("Storbritannien");
      // A language no runtime localizes into still answers, in English, not
      // in the host machine's locale.
      for (const unknown of ["zz-ZZ", "qqq", "!"]) {
        const days = nationalDaysIn(NATIONAL_DAYS, 2026, unknown);
        expect(days.find((d) => d.country === "SE")?.countryName, unknown).toBe(
          "Sweden",
        );
      }
    });

    it("reports which language a name came back in", () => {
      const se = nationalDaysIn(NATIONAL_DAYS, 2026, "sv").find(
        (d) => d.country === "US",
      );
      // The collection carries English names only, so a Swedish install gets
      // the English one, and nameLanguage says so.
      expect(se).toMatchObject({
        name: "Independence Day",
        nameLanguage: "en",
      });
    });

    it("falls back through the primary subtag before English", () => {
      const table = parseNationalDays({
        days: [
          {
            country: "NO",
            countryName: "Norway",
            on: "05-17",
            names: { en: "Constitution Day", nb: "Grunnlovsdagen" },
          },
        ],
      });
      const name = (language: string) =>
        nationalDaysIn(table, 2026, language)[0];
      expect(name("nb")).toMatchObject({
        name: "Grunnlovsdagen",
        nameLanguage: "nb",
      });
      expect(name("nb-NO")).toMatchObject({
        name: "Grunnlovsdagen",
        nameLanguage: "nb",
      });
      expect(name("sv")).toMatchObject({
        name: "Constitution Day",
        nameLanguage: "en",
      });
    });

    it("leaves name absent where the collection carries none", () => {
      const se = nationalDaysIn(NATIONAL_DAYS, 2026, "en").find(
        (d) => d.country === "SE",
      )!;
      // Absent, not empty: the source names no day for Sweden beyond "the
      // national day", and a flow builds that from `countryName`.
      expect("name" in se).toBe(false);
      expect("nameLanguage" in se).toBe(false);
      expect(se.countryName).toBe("Sweden");
    });

    it("marks limited recognition rather than dropping the entry", () => {
      const days = nationalDaysIn(NATIONAL_DAYS, 2026, "en");
      const limited = new Set(
        days.filter((d) => d.recognition === "limited").map((d) => d.country),
      );
      expect([...limited].sort()).toEqual(["CK", "NU", "TW", "XK"]);
      // Everything else says nothing about recognition at all.
      expect(days.find((d) => d.country === "SE")?.recognition).toBeUndefined();
    });

    it("is a well-formed table of two-letter codes, ascending", () => {
      const days = nationalDaysIn(NATIONAL_DAYS, 2026, "en");
      expect(days).toHaveLength(229);
      expect(new Set(days.map((d) => d.country)).size).toBe(195);
      for (const d of days) expect(d.country).toMatch(/^[A-Z]{2}$/);
      expect(days.map((d) => d.date)).toEqual(
        [...days.map((d) => d.date)].sort(),
      );
    });

    it("carries no country whose national day follows a non-Gregorian calendar", () => {
      // Israel (5 Iyar), the Maldives (1 Rabi' al-Awwal) and Myanmar (10
      // Tazaungmon) are left out: `on` cannot state those calendars, and a
      // fixed Gregorian date would be wrong in most years.
      const codes = new Set(NATIONAL_DAYS.map((d) => d.country));
      for (const code of ["IL", "MV", "MM"]) {
        expect(codes.has(code), code).toBe(false);
      }
    });

    it("does not duplicate what a country file says about its own day", () => {
      // Sveriges nationaldag is in SE.json, which makes 6 June a day off in
      // Sweden, and in the collection, which reports it to every install.
      expect(
        holidaysIn(SE, 2026).find((h) => h.date === "2026-06-06")?.name,
      ).toBe("Sveriges nationaldag");
      expect(on("SE", 2026)).toEqual(["2026-06-06"]);
    });

    it("bounds an entry by year the same way a country file does", () => {
      const table = parseNationalDays({
        days: [
          { country: "XX", countryName: "Nowhere", on: "01-02", until: 2026 },
        ],
      });
      expect(nationalDaysIn(table, 2026)).toHaveLength(1);
      expect(nationalDaysIn(table, 2027)).toEqual([]);
    });

    describe("parseNationalDays", () => {
      const bad = (day: unknown) => () => parseNationalDays({ days: [day] });
      const ok = { country: "NO", countryName: "Norway", on: "05-17" };

      it("accepts the shipped collection", () => {
        expect(parseNationalDays({ days: [ok] })).toEqual([ok]);
      });

      it("refuses a code that is not ISO 3166-1 alpha-2", () => {
        expect(bad({ ...ok, country: "no" })).toThrow(/expected ISO 3166-1/);
        expect(bad({ ...ok, country: "NOR" })).toThrow(/expected ISO 3166-1/);
      });

      it("refuses an unparsable rule", () => {
        expect(bad({ ...ok, on: "the 17th of May" })).toThrow(/unparsable/);
        expect(bad({ ...ok, on: "sunnday>=05-17" })).toThrow(/no weekday/);
      });

      it("refuses special:, which belongs to a country's own code", () => {
        expect(bad({ ...ok, on: "special:anything" })).toThrow(
          /no special rule registered/,
        );
      });

      it("refuses names without the English fallback every lookup ends at", () => {
        expect(bad({ ...ok, names: { nb: "Grunnlovsdagen" } })).toThrow(
          /no "en"/,
        );
      });

      it("refuses the same country's day stated twice", () => {
        expect(() =>
          parseNationalDays({ days: [ok, { ...ok, countryName: "Norge" }] }),
        ).toThrow(/repeats NO 05-17/);
      });

      it("refuses a recognition it does not define", () => {
        expect(bad({ ...ok, recognition: "disputed" })).toThrow(
          /expected "limited"/,
        );
      });
    });
  });

  describe("what classifyDay reports beyond the jurisdiction", () => {
    it("separates a weekend from a holiday closure", () => {
      // A statutory holiday on a Saturday is a weekend *and* carries a
      // holiday, so neither `dayOff` nor an empty `holidays` tells the two
      // apart.
      const boxing = classify(SE, "2026-12-26");
      expect(boxing).toMatchObject({ dayOff: true, weekend: true });
      expect(boxing.holidays.map((h) => h.name)).toEqual(["Annandag jul"]);

      // A weekday holiday: off, not a weekend.
      expect(classify(SE, "2026-12-25")).toMatchObject({
        dayOff: true,
        weekend: false,
      });
      // An ordinary Saturday: a weekend, no holiday.
      const sat = classify(SE, "2026-11-14");
      expect(sat).toMatchObject({ dayOff: true, weekend: true });
      expect(sat.holidays).toEqual([]);
      // An ordinary weekday.
      expect(classify(SE, "2026-11-13")).toMatchObject({
        workday: true,
        weekend: false,
      });
    });

    it("reports the equinoxes and solstices for every country", () => {
      const event = (j: Jurisdiction, date: string) =>
        classify(j, date).solarEvent;
      expect(event(SE, "2026-03-20")).toBe("marchEquinox");
      expect(event(SE, "2026-06-21")).toBe("juneSolstice");
      expect(event(SE, "2026-09-23")).toBe("septemberEquinox");
      expect(event(SE, "2026-12-21")).toBe("decemberSolstice");
      expect(event(SE, "2026-03-19")).toBeUndefined();

      // A country file that lists none of the four in its observances still
      // gets them.
      const thin = parseCountry(
        {
          country: "US",
          name: "United States",
          language: "en",
          firstDayOfWeek: 0,
          weekend: [6, 0],
          days: [{ on: "07-04", name: "Independence Day", kind: "statutory" }],
        },
        "US",
      );
      const J: Jurisdiction = { code: "US", country: "US", calendar: thin };
      expect(J.calendar.observances).toEqual([]);
      expect(event(J, "2026-03-20")).toBe("marchEquinox");
    });

    it("agrees with solarEventsIn, and with SE's own observances", () => {
      for (const e of solarEventsIn(2026)) {
        expect(classify(SE, e.date).solarEvent, e.date).toBe(e.event);
      }
      // SE.json still names them in Swedish; the enum is the machine form.
      expect(
        classify(SE, "2026-03-20").observances.map((o) => o.name),
      ).toContain("Vårdagjämning");
    });

    it("reports the national days falling on the date", () => {
      const may17 = classify(SE, "2026-05-17", NATIONAL_DAYS);
      expect(may17.nationalDays).toEqual([
        { country: "NO", countryName: "Norge" },
      ]);
      // Several on one date, and the date itself is not repeated.
      const jan1 = classify(SE, "2026-01-01", NATIONAL_DAYS);
      expect(jan1.nationalDays?.map((n) => n.country)).toEqual([
        "CU",
        "HT",
        "SD",
        "TW",
      ]);
      for (const n of jan1.nationalDays!) expect("date" in n).toBe(false);
      // Empty on the 57% of dates carrying none.
      expect(classify(SE, "2026-01-02", NATIONAL_DAYS).nationalDays).toEqual(
        [],
      );
    });

    it("names the countries in the jurisdiction's own language", () => {
      // The collection is jurisdiction-independent; the language is not.
      expect(classify(SE, "2026-07-04", NATIONAL_DAYS).nationalDays).toEqual([
        {
          country: "US",
          countryName: "USA",
          name: "Independence Day",
          nameLanguage: "en",
        },
      ]);
    });

    it("leaves nationalDays absent when the collection is not supplied", () => {
      // Absent means no collection was given; empty means no country
      // celebrates today.
      expect("nationalDays" in classify(SE, "2026-05-17")).toBe(false);
      expect(classify(SE, "2026-05-17", []).nationalDays).toEqual([]);
    });

    it("agrees day for day with listNationalDays", () => {
      const byDate = new Map<string, string[]>();
      for (const n of nationalDaysIn(NATIONAL_DAYS, 2026, "sv")) {
        byDate.set(n.date, [...(byDate.get(n.date) ?? []), n.country]);
      }
      for (const date of [
        "2026-01-01",
        "2026-05-17",
        "2026-06-06",
        "2026-08-15",
      ]) {
        expect(
          classify(SE, date, NATIONAL_DAYS).nationalDays?.map((n) => n.country),
          date,
        ).toEqual(byDate.get(date) ?? []);
      }
    });
  });

  describe("public surface", () => {
    // `src/index.ts` is written out by hand so that adding an export is a
    // deliberate act, which means it can fall behind: nothing the engine
    // exports may go missing from it. Types are erased before this runs, so
    // only `tsc` checks those.
    it("re-exports every runtime export of the calendar", () => {
      const missing = Object.keys(calendar)
        .filter((name) => !(name in almanac))
        .sort();
      expect(missing).toEqual([]);
    });

    it("carries the country data the engine itself does not", () => {
      expect(almanac.jurisdictionFor("SE").calendar.country).toBe("SE");
      expect(Object.keys(almanac.COUNTRIES)).toContain("SE");
    });
  });
});
