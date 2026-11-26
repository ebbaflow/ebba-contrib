import { describe, expect, it } from "vitest";
import { harness } from "@ebbaflow/testkit";

import manifest from "../manifest.json";
import integration from "../src/integration";
import type { Occurrence } from "../src/calendar";

// The calendar itself is tested in `calendar.test.ts`. This file checks that
// the manifest and the implementation agree, and that each declared action
// returns what the manifest promises.
const h = harness({ manifest, integration });
h.config({ jurisdiction: "SE" });

describe("almanac", () => {
  it("conforms to its manifest", () => {
    expect(h.conformance()).toEqual([]);
  });

  describe("actions", () => {
    it("classifyDay answers through the manifest surface", async () => {
      await expect(
        h.action("classifyDay", { date: "2026-12-25" }),
      ).resolves.toMatchObject({
        date: "2026-12-25",
        workday: false,
        name: "Juldagen",
        kind: "statutory",
      });
    });

    it("classifyDay carries the almanac fields through", async () => {
      await expect(
        h.action("classifyDay", { date: "2026-05-15" }),
      ).resolves.toMatchObject({
        week: 20,
        isoYear: 2026,
        quarter: 2,
        workday: true,
        bridgeDay: true,
      });
    });

    it("listObservances answers through the manifest surface", async () => {
      const { observances } = (await h.action("listObservances", {
        year: 2026,
      })) as {
        observances: {
          date: string;
          name: string;
          scope: string;
          flagDay: boolean;
        }[];
      };
      // 27 rules (23 named days plus the 4 equinoxes and solstices), all in
      // force in 2026, an election year.
      expect(observances).toHaveLength(27);
      expect(observances.filter((o) => o.flagDay)).toHaveLength(11);
      expect(observances[0]).toEqual({
        date: "2026-01-05",
        name: "Trettondagsafton",
        scope: "national",
        flagDay: false,
      });
    });

    it("listThemeDays answers through the manifest surface", async () => {
      const { themeDays } = (await h.action("listThemeDays", {
        year: 2026,
      })) as {
        themeDays: { date: string; name: string }[];
      };
      expect(themeDays).toHaveLength(878);
      expect(themeDays[0]).toEqual({
        date: "2026-01-01",
        name: "Internationella pizzadagen",
      });
    });

    it("classifyDay carries everything the calendar knows about the date", async () => {
      // 6 June: a Swedish holiday, a flag day, and Sweden's entry in the
      // national-day collection.
      await expect(
        h.action("classifyDay", { date: "2026-06-06" }),
      ).resolves.toMatchObject({
        name: "Sveriges nationaldag",
        dayOff: true,
        weekend: true,
        flagDay: true,
        nationalDays: [{ country: "SE", countryName: "Sverige" }],
      });

      // Equinoxes and solstices are computed for every jurisdiction.
      await expect(
        h.action("classifyDay", { date: "2026-12-21" }),
      ).resolves.toMatchObject({ solarEvent: "decemberSolstice" });

      const pizza = (await h.action("classifyDay", { date: "2026-01-01" })) as {
        themeDays: { name: string }[];
        weekend: boolean;
      };
      expect(pizza.themeDays).toEqual([{ name: "Internationella pizzadagen" }]);
      expect(pizza.weekend).toBe(false);
    });

    it("listNationalDays answers through the manifest surface", async () => {
      const { nationalDays } = (await h.action("listNationalDays", {
        year: 2026,
      })) as {
        nationalDays: {
          date: string;
          country: string;
          countryName: string;
          name?: string;
        }[];
      };
      expect(nationalDays).toHaveLength(229);
      // The install is Swedish, so the country names come back in Swedish.
      expect(nationalDays.find((d) => d.country === "NO")).toEqual({
        date: "2026-05-17",
        country: "NO",
        countryName: "Norge",
      });
      expect(nationalDays.find((d) => d.country === "US")).toEqual({
        date: "2026-07-04",
        country: "US",
        countryName: "USA",
        name: "Independence Day",
        nameLanguage: "en",
      });
    });

    it("listHolidays returns the year, ascending", async () => {
      const { holidays } = (await h.action("listHolidays", { year: 2026 })) as {
        holidays: Occurrence[];
      };
      expect(holidays).toHaveLength(16);
      expect(holidays[0]).toEqual({
        date: "2026-01-01",
        name: "Nyårsdagen",
        kind: "statutory",
        scope: "national",
        flagDay: true,
      });
      expect(holidays.filter((x) => x.kind === "statutory")).toHaveLength(13);
    });
  });
});
