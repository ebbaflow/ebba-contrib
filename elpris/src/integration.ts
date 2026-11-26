import type { Integration, IntegrationContext } from "../types/integration-env";

/** What every surface here needs; the schedule and hook contexts both have it. */
type Ctx = Pick<
  IntegrationContext,
  "config" | "findings" | "series" | "signal" | "status" | "store"
>;

/** One interval of the price series: `[from, to)` at `value` SEK/kWh. */
type PriceInterval = { from: string; to: string; value: number };

/**
 * Prices are published per Swedish calendar day, whatever the site's zone, so
 * "today" and "tomorrow" are always days in Stockholm.
 */
const TIME_ZONE = "Europe/Stockholm";

/** Tomorrow's prices normally appear soon after 13:00; by 15:00 they are late. */
const TOMORROW_LATE_HOUR = 15;

/** ctx.store key: the Stockholm date (YYYY-MM-DD) of the last day published. */
const COVERED_KEY = "coveredThrough";

/** The Stockholm calendar date of `now` plus `days`, as YYYY-MM-DD. */
function stockholmDate(now: Date, days = 0): string {
  // en-CA formats as YYYY-MM-DD.
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
  }).format(now);
  if (days === 0) return today;
  // Calendar arithmetic on the date alone, at UTC noon so no offset can move it.
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The hour (0-23) of `now` on the Stockholm clock. */
function stockholmHour(now: Date): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: TIME_ZONE,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now),
  );
}

function priceUrl(date: string, zone: string): string {
  const [year, month, day] = date.split("-");
  return `https://www.elprisetjustnu.se/api/v1/prices/${year}/${month}-${day}_${zone}.json`;
}

/** A failure the fetchFailed finding should describe, with what went wrong. */
class FetchError extends Error {}

/**
 * Read one day's document into intervals. Every entry must have a finite
 * `SEK_per_kWh` and a `time_start` before its `time_end`, and the entries must
 * run forwards: a document that does not is unreadable, not partly usable.
 */
function toIntervals(date: string, body: unknown): PriceInterval[] {
  if (!Array.isArray(body) || body.length === 0) {
    throw new FetchError(`the prices for ${date} are not a non-empty array`);
  }
  let previousEnd = -Infinity;
  return body.map((raw: unknown, i) => {
    const entry = (
      typeof raw === "object" && raw !== null ? raw : {}
    ) as Record<string, unknown>;
    const { SEK_per_kWh: value, time_start: from, time_end: to } = entry;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new FetchError(
        `entry ${i} for ${date} has no numeric SEK_per_kWh (got ${JSON.stringify(value)})`,
      );
    }
    if (typeof from !== "string" || typeof to !== "string") {
      throw new FetchError(`entry ${i} for ${date} has no time_start/time_end`);
    }
    const start = Date.parse(from);
    const end = Date.parse(to);
    if (Number.isNaN(start) || Number.isNaN(end) || !(start < end)) {
      throw new FetchError(
        `entry ${i} for ${date} runs from ${from} to ${to}, which is not an interval`,
      );
    }
    if (start < previousEnd) {
      throw new FetchError(
        `entry ${i} for ${date} starts at ${from}, before the previous entry ends`,
      );
    }
    previousEnd = end;
    // The timestamps carry their own offset (+01:00 / +02:00), which keeps a
    // DST day's 92 or 100 entries unambiguous.
    return { from, to, value };
  });
}

/**
 * Fetch one day for the configured zone. `null` is a 404: elprisetjustnu.se
 * has no document for that day yet, which for tomorrow is the normal state of
 * affairs until early afternoon.
 */
async function fetchDay(
  ctx: Ctx,
  date: string,
): Promise<PriceInterval[] | null> {
  const url = priceUrl(date, ctx.config.zone);
  let res: Response;
  try {
    res = await fetch(url, { signal: ctx.signal });
  } catch (err) {
    throw new FetchError(`could not reach elprisetjustnu.se: ${String(err)}`);
  }
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new FetchError(
      `elprisetjustnu.se answered HTTP ${res.status} for ${date}`,
    );
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch (err) {
    throw new FetchError(`the prices for ${date} are not JSON: ${String(err)}`);
  }
  return toIntervals(date, body);
}

function formatPrice(value: number): string {
  return value.toFixed(2);
}

/** The operator-facing status: the price now, and whether tomorrow is in. */
function statusReport(
  zone: string,
  now: Date,
  today: PriceInterval[] | null,
  coveredThrough: string | null,
): { summary: string; details: Record<string, string> } {
  const tomorrow = stockholmDate(now, 1);
  const tomorrowIn = coveredThrough !== null && coveredThrough >= tomorrow;
  const parts: string[] = [];
  if (today !== null) {
    const t = now.getTime();
    const current = today.find(
      (iv) => Date.parse(iv.from) <= t && t < Date.parse(iv.to),
    );
    if (current) parts.push(`now ${formatPrice(current.value)} SEK/kWh`);
    const values = today.map((iv) => iv.value);
    parts.push(
      `today ${formatPrice(Math.min(...values))}–${formatPrice(Math.max(...values))}`,
    );
  }
  parts.push(tomorrowIn ? "tomorrow published" : "tomorrow not yet published");
  return {
    summary: `${zone}: ${parts.join(", ")}`.slice(0, 200),
    details: {
      "fetched at": now.toISOString(),
      "prices through": coveredThrough ?? "nothing yet",
    },
  };
}

/** Raise or clear tomorrowMissing from the Stockholm hour and coveredThrough. */
async function checkTomorrow(
  ctx: Ctx,
  now: Date,
  coveredThrough: string | null,
): Promise<void> {
  const tomorrow = stockholmDate(now, 1);
  if (coveredThrough !== null && coveredThrough >= tomorrow) {
    await ctx.findings.clear("tomorrowMissing");
  } else if (stockholmHour(now) >= TOMORROW_LATE_HOUR) {
    await ctx.findings.open("tomorrowMissing", {
      text: `Tomorrow's prices (${tomorrow}) for ${ctx.config.zone} are not published yet.`,
      data: { date: tomorrow, zone: ctx.config.zone },
    });
  } else {
    // Before 15:00 a missing tomorrow is not late yet. This also clears
    // yesterday's finding once the day turns over.
    await ctx.findings.clear("tomorrowMissing");
  }
}

/**
 * Fetch the given days, then publish what arrived as one `price` entry.
 *
 * Everything is fetched before anything is published: a run in which any
 * fetch failed publishes nothing, so the series keeps the prices and publish
 * time it already had. The three-hourly run refetches today so that a
 * corrected price reaches the series; republishing an unchanged day is cheap.
 */
async function refresh(ctx: Ctx, which: { today: boolean }): Promise<void> {
  const now = new Date();
  const todayDate = stockholmDate(now);
  const tomorrowDate = stockholmDate(now, 1);

  let today: PriceInterval[] | null = null;
  let tomorrow: PriceInterval[] | null;
  try {
    if (which.today) {
      today = await fetchDay(ctx, todayDate);
      if (today === null) {
        // Today's document exists from the afternoon before, so a 404 for
        // today means the source is broken, not that it is late.
        throw new FetchError(
          `elprisetjustnu.se has no prices for today (${todayDate})`,
        );
      }
    }
    tomorrow = await fetchDay(ctx, tomorrowDate);
  } catch (err) {
    if (err instanceof FetchError) {
      await ctx.findings.open("fetchFailed", {
        text: `${err.message} (zone ${ctx.config.zone}).`,
        data: { zone: ctx.config.zone },
      });
    }
    throw err;
  }
  await ctx.findings.clear("fetchFailed");

  // Consecutive days in one call: the default span is first.from → last.to,
  // which is exactly the days sent, so a day not fetched this run is kept.
  const intervals = [...(today ?? []), ...(tomorrow ?? [])];
  if (intervals.length > 0) {
    await ctx.series.publish({ price: { intervals } });
  }

  let coveredThrough = await ctx.store.get<string>(COVERED_KEY);
  const newest =
    tomorrow !== null ? tomorrowDate : today !== null ? todayDate : null;
  if (newest !== null && (coveredThrough === null || newest > coveredThrough)) {
    coveredThrough = newest;
    await ctx.store.set(COVERED_KEY, coveredThrough);
  }

  await checkTomorrow(ctx, now, coveredThrough);
  if (today !== null) {
    await ctx.status.set(
      statusReport(ctx.config.zone, now, today, coveredThrough),
    );
  }
}

export default {
  hooks: {
    activated: async (ctx) => {
      // A changed zone makes every stored date meaningless.
      await ctx.store.delete(COVERED_KEY);
      await refresh(ctx, { today: true });
    },
  },

  schedules: {
    fetchPrices: async (_event, ctx) => {
      await refresh(ctx, { today: true });
    },

    fetchTomorrow: async (_event, ctx) => {
      const covered = await ctx.store.get<string>(COVERED_KEY);
      if (covered !== null && covered >= stockholmDate(new Date(), 1)) return;
      await refresh(ctx, { today: false });
    },
  },
} satisfies Integration;
