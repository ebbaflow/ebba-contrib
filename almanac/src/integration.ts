import type { Integration } from "../types/integration-env";
import {
  classify,
  holidaysIn,
  jurisdictionFor,
  jurisdictionLanguage,
  NATIONAL_DAYS,
  nationalDaysIn,
  observancesIn,
  themeDaysIn,
} from "./index";

export default {
  actions: {
    classifyDay: async (params, ctx) =>
      classify(
        jurisdictionFor(ctx.config.jurisdiction),
        params.date,
        NATIONAL_DAYS,
      ),

    listHolidays: async (params, ctx) => ({
      holidays: holidaysIn(
        jurisdictionFor(ctx.config.jurisdiction),
        params.year,
        { allRegions: params.allRegions },
      ),
    }),

    listObservances: async (params, ctx) => ({
      observances: observancesIn(
        jurisdictionFor(ctx.config.jurisdiction),
        params.year,
        { allRegions: params.allRegions },
      ),
    }),

    listThemeDays: async (params, ctx) => ({
      themeDays: themeDaysIn(
        jurisdictionFor(ctx.config.jurisdiction),
        params.year,
      ),
    }),

    // The jurisdiction sets only the language of the answer: Norway's 17 May
    // is the same date whichever install asks.
    listNationalDays: async (params, ctx) => ({
      nationalDays: nationalDaysIn(
        NATIONAL_DAYS,
        params.year,
        jurisdictionLanguage(jurisdictionFor(ctx.config.jurisdiction)),
      ),
    }),
  },
} satisfies Integration;
