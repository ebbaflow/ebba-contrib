import type {
  Integration,
  IntegrationContext,
  IntegrationScheduleContext,
  IntegrationSeries,
} from "../types/integration-env";
import type { SeriesData } from "../types/integration-api";

/** One converted forecast interval, as declared by `getForecast`'s response schema. */
type ForecastEntry = {
  time: string;
  intervalHours: number;
  condition:
    | "sunny"
    | "partlycloudy"
    | "cloudy"
    | "fog"
    | "rainy"
    | "pouring"
    | "lightning"
    | "snowy-rainy"
    | "snowy";
  temperature: number;
  humidity: number;
  pressure: number;
  windSpeed: number;
  windGustSpeed: number;
  windBearing: number;
  cloudCoverage: number;
  visibility: number;
  precipitation: number;
  precipitationProbability: number;
  precipitationType:
    | "none"
    | "rain"
    | "thunderstorm"
    | "freezing-rain"
    | "mixed-ice"
    | "snow"
    | "wet-snow"
    | "snow-and-rain"
    | "ice-pellets"
    | "graupel"
    | "hail"
    | "drizzle"
    | "freezing-drizzle";
  snow: number;
};

/** The converted forecast, as stored under the `lastForecast` store key. */
type StoredForecast = {
  fetchedAt: string;
  referenceTime: string;
  latitude: number;
  longitude: number;
  current: ForecastEntry;
  forecast: ForecastEntry[];
};

/** Maximum age (ms) before a stored forecast is considered stale. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * SMHI weather symbol (Wsymb2, 1-27) to condition. SMHI does not distinguish
 * day from night, so a clear sky is always 'sunny'.
 */
const CONDITION_BY_SYMBOL: Record<number, ForecastEntry["condition"]> = {
  1: "sunny", // Clear sky
  2: "sunny", // Nearly clear sky
  3: "partlycloudy", // Variable cloudiness
  4: "partlycloudy", // Halfclear sky
  5: "cloudy", // Cloudy sky
  6: "cloudy", // Overcast
  7: "fog", // Fog
  8: "rainy", // Light rain showers
  9: "rainy", // Moderate rain showers
  10: "pouring", // Heavy rain showers
  11: "lightning", // Thunderstorm
  12: "snowy-rainy", // Light sleet showers
  13: "snowy-rainy", // Moderate sleet showers
  14: "snowy-rainy", // Heavy sleet showers
  15: "snowy", // Light snow showers
  16: "snowy", // Moderate snow showers
  17: "snowy", // Heavy snow showers
  18: "rainy", // Light rain
  19: "rainy", // Moderate rain
  20: "pouring", // Heavy rain
  21: "lightning", // Thunder
  22: "snowy-rainy", // Light sleet
  23: "snowy-rainy", // Moderate sleet
  24: "snowy-rainy", // Heavy sleet
  25: "snowy", // Light snowfall
  26: "snowy", // Moderate snowfall
  27: "snowy", // Heavy snowfall
};

/**
 * SMHI predominant precipitation type (ptype, 0-12) to the declared enum. The
 * snow1g category follows the ECMWF/WMO ptype table
 * (https://codes.ecmwf.int/grib/param-db/260015), not the 0-6 `pcat` table of
 * SMHI's older pmp3g category. The two disagree on almost every code.
 */
const PRECIPITATION_TYPE_BY_CODE: Record<
  number,
  ForecastEntry["precipitationType"]
> = {
  0: "none",
  1: "rain",
  2: "thunderstorm",
  3: "freezing-rain",
  4: "mixed-ice",
  5: "snow",
  6: "wet-snow",
  7: "snow-and-rain",
  8: "ice-pellets",
  9: "graupel",
  10: "hail",
  11: "drizzle",
  12: "freezing-drizzle",
};

/** SMHI's forecasts are for Sweden, so "today" is the Swedish calendar day. */
const TIME_ZONE = "Europe/Stockholm";

const CONDITION_LABEL: Record<ForecastEntry["condition"], string> = {
  sunny: "clear",
  partlycloudy: "partly cloudy",
  cloudy: "cloudy",
  fog: "fog",
  rainy: "rain",
  pouring: "heavy rain",
  lightning: "thunder",
  "snowy-rainy": "sleet",
  snowy: "snow",
};

/** The calendar date (YYYY-MM-DD) of an instant in {@link TIME_ZONE}. */
function localDate(time: string | number): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(
    new Date(time),
  );
}

/**
 * The operator-facing status report: the conditions now and today's range,
 * plus the timestamps that tell a stale forecast from a fresh one.
 */
function statusReport(stored: StoredForecast): {
  summary: string;
  details: Record<string, string>;
} {
  const now = stored.current;
  const today = localDate(stored.fetchedAt);
  const todays = stored.forecast.filter((e) => localDate(e.time) === today);

  let summary =
    `${now.temperature} °C, ${CONDITION_LABEL[now.condition]}, ` +
    `wind ${now.windSpeed} m/s`;
  if (todays.length > 0) {
    const temps = todays.map((e) => e.temperature);
    const rain = round1(todays.reduce((sum, e) => sum + e.precipitation, 0));
    const snow = round1(todays.reduce((sum, e) => sum + e.snow, 0));
    summary += ` — today ${Math.min(...temps)} to ${Math.max(...temps)} °C, ${rain} mm`;
    if (snow > 0) summary += ` (${snow} mm snow)`;
  }

  return {
    summary: summary.slice(0, 200),
    details: {
      "fetched at": stored.fetchedAt,
      "valid for": now.time,
      "model run at": stored.referenceTime,
      "forecast until": stored.forecast[stored.forecast.length - 1]!.time,
    },
  };
}

function buildUrl(
  ctx: IntegrationContext | IntegrationScheduleContext,
): string {
  const lat = ctx.config.latitude;
  const lon = ctx.config.longitude;
  return (
    `https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1` +
    `/geotype/point/lon/${lon}/lat/${lat}/data.json`
  );
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Read a numeric SMHI parameter, refusing anything that is not a finite number. */
function num(data: Record<string, unknown>, key: string): number {
  const value = data[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(
      `smhi: expected numeric '${key}' in the forecast data, got ${JSON.stringify(value)}`,
    );
  }
  return value;
}

function str(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== "string") {
    throw new Error(
      `smhi: expected string '${key}' in the SMHI response, got ${JSON.stringify(value)}`,
    );
  }
  return value;
}

/** Convert one SMHI time series entry into the shape the manifest declares. */
function toEntry(raw: unknown): ForecastEntry {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("smhi: timeSeries entry is not an object");
  }
  const entry = raw as Record<string, unknown>;
  const time = str(entry, "time");
  const intervalStart = str(entry, "intervalParametersStartTime");
  const data = entry.data;
  if (typeof data !== "object" || data === null) {
    throw new Error(`smhi: timeSeries entry for ${time} has no data object`);
  }
  const d = data as Record<string, unknown>;

  const symbol = num(d, "symbol_code");
  const condition = CONDITION_BY_SYMBOL[symbol];
  if (condition === undefined) {
    throw new Error(`smhi: unknown weather symbol ${symbol} for ${time}`);
  }

  const precipitationTypeCode = num(
    d,
    "predominant_precipitation_type_at_surface",
  );
  const precipitationType = PRECIPITATION_TYPE_BY_CODE[precipitationTypeCode];
  if (precipitationType === undefined) {
    throw new Error(
      `smhi: unknown precipitation type ${precipitationTypeCode} for ${time}`,
    );
  }

  const precipitation = num(d, "precipitation_amount_mean");
  // SMHI reports the frozen share as a percentage, or -9 when there is no
  // precipitation to split.
  const frozenPart = num(d, "precipitation_frozen_part");

  return {
    time,
    intervalHours: round1(
      (new Date(time).getTime() - new Date(intervalStart).getTime()) /
        3_600_000,
    ),
    condition,
    temperature: num(d, "air_temperature"),
    humidity: num(d, "relative_humidity"),
    pressure: num(d, "air_pressure_at_mean_sea_level"),
    windSpeed: num(d, "wind_speed"),
    windGustSpeed: num(d, "wind_speed_of_gust"),
    windBearing: num(d, "wind_from_direction"),
    // SMHI reports cloud cover in octas.
    cloudCoverage: Math.round((num(d, "cloud_area_fraction") / 8) * 100),
    visibility: num(d, "visibility_in_air"),
    precipitation,
    precipitationProbability: num(d, "probability_of_precipitation"),
    precipitationType,
    snow: frozenPart > 0 ? round1((precipitation * frozenPart) / 100) : 0,
  };
}

/** Convert a whole SMHI response into the stored, manifest-shaped forecast. */
function toForecast(
  body: Record<string, unknown>,
): Omit<StoredForecast, "fetchedAt"> & { series: ForecastSeries } {
  const timeSeries = body.timeSeries;
  if (!Array.isArray(timeSeries) || timeSeries.length === 0) {
    throw new Error("smhi: response has no timeSeries entries");
  }

  const geometry = body.geometry;
  const coordinates =
    typeof geometry === "object" && geometry !== null
      ? (geometry as Record<string, unknown>).coordinates
      : undefined;
  if (
    !Array.isArray(coordinates) ||
    typeof coordinates[0] !== "number" ||
    typeof coordinates[1] !== "number"
  ) {
    throw new Error("smhi: response has no point geometry");
  }

  const forecast = timeSeries.map(toEntry);
  return {
    referenceTime: str(body, "referenceTime"),
    series: toSeries(timeSeries, forecast),
    // GeoJSON orders coordinates longitude first.
    latitude: coordinates[1],
    longitude: coordinates[0],
    current: forecast[0],
    forecast,
  };
}

/** Every declared series, as one `ctx.series.publish` batch. */
type ForecastSeries = {
  [K in keyof IntegrationSeries]: SeriesData<IntegrationSeries[K]>;
};

/**
 * Turn the normalised forecast into every declared series.
 *
 * SMHI's entries mix two kinds of field, and each gets the interval it
 * actually describes:
 *
 * - The instantaneous ones (temperature, wind, cloud, condition) are the state
 *   at `time`, so each holds from its `time` until the next entry's `time`.
 * - The interval ones (precipitation, snow, precipitation probability) are
 *   over the window SMHI names, from `intervalParametersStartTime` to `time`.
 *   SMHI's windows are contiguous (each starts at the previous entry's
 *   `time`), so they tile the range without overlapping.
 *
 * The last entry has no next one. It holds for the step that led up to it:
 * that is the resolution SMHI forecasts at by then, so it is the same
 * assumption every earlier entry already makes. `intervalHours` is the wrong
 * measure here: it is the length of a window that ends at `time`, not one that
 * starts there, although at the far end of the range the two agree.
 */
function toSeries(
  timeSeries: unknown[],
  forecast: ForecastEntry[],
): ForecastSeries {
  const times = forecast.map((e) => Date.parse(e.time));
  // A series is a step function, so its intervals must run forward. Checking
  // here turns a reply whose times do not into a readable fetchFailed, rather
  // than a publish error after the store has already been written.
  times.forEach((t, i) => {
    if (Number.isNaN(t) || (i > 0 && t <= times[i - 1]!)) {
      throw new Error(
        `smhi: timeSeries entry ${forecast[i]!.time} is not after the previous entry`,
      );
    }
  });
  const starts = timeSeries.map((raw) =>
    str(raw as Record<string, unknown>, "intervalParametersStartTime"),
  );

  const lastStep =
    times.length > 1
      ? times[times.length - 1]! - times[times.length - 2]!
      : forecast[0]!.intervalHours * 3_600_000;
  const next = (i: number): string =>
    new Date(
      i + 1 < times.length ? times[i + 1]! : times[i]! + lastStep,
    ).toISOString();

  const atTime = <V>(value: (e: ForecastEntry) => V): SeriesData<V> => ({
    intervals: forecast.map((e, i) => ({
      from: e.time,
      to: next(i),
      value: value(e),
    })),
  });
  const overInterval = <V>(value: (e: ForecastEntry) => V): SeriesData<V> => ({
    intervals: forecast.map((e, i) => ({
      from: starts[i]!,
      to: e.time,
      value: value(e),
    })),
  });

  return {
    temperature: atTime((e) => e.temperature),
    "wind-speed": atTime((e) => e.windSpeed),
    "wind-gust": atTime((e) => e.windGustSpeed),
    "cloud-coverage": atTime((e) => e.cloudCoverage),
    condition: atTime((e) => e.condition),
    "precipitation-probability": overInterval(
      (e) => e.precipitationProbability,
    ),
    precipitation: overInterval((e) => e.precipitation),
    snow: overInterval((e) => e.snow),
  };
}

export default {
  schedules: {
    fetchForecast: async (_event, ctx) => {
      const url = buildUrl(ctx);

      let res: Response;
      try {
        res = await fetch(url, { signal: ctx.signal });
      } catch (err) {
        await ctx.findings.open("fetchFailed", {
          text: `Network error fetching SMHI forecast: ${String(err)}. Check connectivity and configured coordinates (lat=${ctx.config.latitude}, lon=${ctx.config.longitude}).`,
        });
        throw err;
      }

      if (!res.ok) {
        const detail = `HTTP ${res.status}`;
        await ctx.findings.open("fetchFailed", {
          text: `SMHI API returned ${detail} for lat=${ctx.config.latitude}, lon=${ctx.config.longitude}. Verify the coordinates are within Sweden and the SMHI coverage area.`,
          data: { status: res.status },
        });
        throw new Error(`smhi: ${detail}`);
      }

      let body: Record<string, unknown>;
      try {
        body = (await res.json()) as Record<string, unknown>;
      } catch (err) {
        await ctx.findings.open("fetchFailed", {
          text: `SMHI returned a non-JSON response. This is unexpected — the API may be down or the coordinates may be invalid.`,
        });
        throw new Error(`smhi: failed to parse JSON response: ${String(err)}`);
      }

      // Convert here rather than on read, so a response this integration cannot
      // read raises fetchFailed at fetch time instead of failing whichever flow
      // calls getForecast next.
      let forecast: ReturnType<typeof toForecast>;
      try {
        forecast = toForecast(body);
      } catch (err) {
        await ctx.findings.open("fetchFailed", {
          text: `SMHI returned a forecast this integration cannot read: ${String(err)}. The upstream response format may have changed.`,
        });
        throw err;
      }

      await ctx.findings.clear("fetchFailed");

      const { series, ...rest } = forecast;
      const stored: StoredForecast = {
        fetchedAt: new Date().toISOString(),
        ...rest,
      };
      await ctx.store.set("lastForecast", stored);
      // One batch, dated by the model run rather than by this fetch: a forecast
      // is as old as the run it comes from. Only a fetch that succeeded gets
      // here, so a failure publishes nothing and the last run stays current.
      await ctx.series.publish(series, { issuedAt: forecast.referenceTime });
      await ctx.status.set(statusReport(stored));
    },
  },

  actions: {
    getForecast: async (_params, ctx) => {
      const stored = await ctx.store.get<StoredForecast>("lastForecast");

      if (stored === null || !Array.isArray(stored.forecast)) {
        throw new Error(
          "smhi: no forecast available yet — the scheduled fetch has not run yet. " +
            "Wait for the first hourly fetch to complete.",
        );
      }

      const ageMs = Date.now() - new Date(stored.fetchedAt).getTime();
      if (ageMs > MAX_AGE_MS) {
        throw new Error(
          `smhi: the stored forecast is stale (fetched ${stored.fetchedAt}, ` +
            `${Math.round(ageMs / 3_600_000)} hours ago). ` +
            "The scheduled fetch may be failing — check the integration findings.",
        );
      }

      return stored;
    },
  },
} satisfies Integration;
