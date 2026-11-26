import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { harness } from "@ebbaflow/testkit";

import manifest from "../manifest.json";
import integration from "../src/integration";
import RECORDED from "./fixtures/snow1g-reply.json";

const h = harness({ manifest, integration });

// Mocked routes, the store, findings, emitted events and logs otherwise carry
// over from one `it` to the next, and the failure then shows up in whichever
// test runs second.
beforeEach(() => h.reset());
afterEach(() => vi.useRealTimers());

const URL_RE = /opendata-download-metfcst\.smhi\.se/;

/** Two entries out of a real snow1g reply: a clear hour and a snowy 12h slot. */
const SMHI_REPLY = {
  createdTime: "2026-08-23T16:29:09Z",
  referenceTime: "2026-08-23T16:15:00Z",
  geometry: { type: "Point", coordinates: [18.077207, 59.33036] },
  timeSeries: [
    {
      time: "2026-08-23T17:00:00Z",
      intervalParametersStartTime: "2026-08-23T16:00:00Z",
      data: {
        air_temperature: 19.1,
        wind_from_direction: 334,
        wind_speed: 3.4,
        wind_speed_of_gust: 7.9,
        relative_humidity: 60,
        air_pressure_at_mean_sea_level: 1012.7,
        visibility_in_air: 25.3,
        thunderstorm_probability: 5,
        probability_of_frozen_precipitation: 0.0,
        cloud_area_fraction: 6,
        low_type_cloud_area_fraction: 0,
        medium_type_cloud_area_fraction: 1,
        high_type_cloud_area_fraction: 8,
        cloud_base_altitude: 7531,
        cloud_top_altitude: 11031,
        precipitation_amount_mean_deterministic: 0.0,
        precipitation_amount_mean: 0.0,
        precipitation_amount_min: 0.0,
        precipitation_amount_max: 0.0,
        precipitation_amount_median: 0.0,
        probability_of_precipitation: 0,
        precipitation_frozen_part: -9,
        predominant_precipitation_type_at_surface: 0,
        symbol_code: 3,
      },
    },
    {
      time: "2026-09-03T00:00:00Z",
      intervalParametersStartTime: "2026-09-02T12:00:00Z",
      data: {
        air_temperature: -2.5,
        wind_from_direction: 255,
        wind_speed: 2.8,
        wind_speed_of_gust: 6.3,
        relative_humidity: 91,
        air_pressure_at_mean_sea_level: 1008.3,
        visibility_in_air: 9.2,
        thunderstorm_probability: 0,
        probability_of_frozen_precipitation: 1.0,
        cloud_area_fraction: 8,
        low_type_cloud_area_fraction: 6,
        medium_type_cloud_area_fraction: 1,
        high_type_cloud_area_fraction: 2,
        cloud_base_altitude: 300,
        cloud_top_altitude: 6009,
        precipitation_amount_mean_deterministic: 1.6,
        precipitation_amount_mean: 1.8,
        precipitation_amount_min: 1.1,
        precipitation_amount_max: 2.8,
        precipitation_amount_median: 1.5,
        probability_of_precipitation: 48,
        precipitation_frozen_part: 75,
        predominant_precipitation_type_at_surface: 5,
        symbol_code: 26,
      },
    },
  ],
};

describe("smhi", () => {
  it("conforms to its manifest", () => {
    expect(h.conformance()).toEqual([]);
  });

  it("getForecast returns the fetched forecast in the declared shape", async () => {
    h.config({ latitude: 59.33, longitude: 18.07 });
    h.http.get(URL_RE, SMHI_REPLY);

    await h.schedule("fetchForecast");
    const result = (await h.action("getForecast", {})) as {
      fetchedAt: string;
      referenceTime: string;
      latitude: number;
      longitude: number;
      current: Record<string, unknown>;
      forecast: Record<string, unknown>[];
    };

    expect(h.http.requests[0]?.url).toBe(
      "https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1" +
        "/geotype/point/lon/18.07/lat/59.33/data.json",
    );
    expect(result.referenceTime).toBe("2026-08-23T16:15:00Z");
    // GeoJSON orders coordinates longitude first.
    expect(result.latitude).toBe(59.33036);
    expect(result.longitude).toBe(18.077207);
    expect(Date.parse(result.fetchedAt)).not.toBeNaN();

    expect(result.forecast).toHaveLength(2);
    expect(result.current).toEqual(result.forecast[0]);
    expect(result.current).toEqual({
      time: "2026-08-23T17:00:00Z",
      intervalHours: 1,
      condition: "partlycloudy", // symbol 3, variable cloudiness
      temperature: 19.1,
      humidity: 60,
      pressure: 1012.7,
      windSpeed: 3.4,
      windGustSpeed: 7.9,
      windBearing: 334,
      cloudCoverage: 75, // 6 octas
      visibility: 25.3,
      precipitation: 0,
      precipitationProbability: 0,
      precipitationType: "none",
      snow: 0, // frozen part is -9 — nothing to split
    });
    expect(result.forecast[1]).toEqual({
      time: "2026-09-03T00:00:00Z",
      intervalHours: 12,
      condition: "snowy", // symbol 26, moderate snowfall
      temperature: -2.5,
      humidity: 91,
      pressure: 1008.3,
      windSpeed: 2.8,
      windGustSpeed: 6.3,
      windBearing: 255,
      cloudCoverage: 100, // 8 octas
      visibility: 9.2,
      precipitation: 1.8,
      precipitationProbability: 48,
      precipitationType: "snow",
      snow: 1.4, // 75% of 1.8 mm
    });

    expect(h.findings()).toEqual([]); // nothing standing after a success
  });

  // The snow1g category reports ECMWF ptype codes (0-12), not the 0-6 `pcat`
  // codes of SMHI's older pmp3g category. Read with the pcat table, summer rain
  // (code 1) comes out as snow, so pin every code.
  it("maps the whole SMHI precipitation type table", async () => {
    const expected = [
      "none",
      "rain",
      "thunderstorm",
      "freezing-rain",
      "mixed-ice",
      "snow",
      "wet-snow",
      "snow-and-rain",
      "ice-pellets",
      "graupel",
      "hail",
      "drizzle",
      "freezing-drizzle",
    ];
    const base = SMHI_REPLY.timeSeries[0]!;
    h.config({ latitude: 59.33, longitude: 18.07 });
    h.http.get(URL_RE, {
      ...SMHI_REPLY,
      // One hourly entry per code: the series need strictly increasing times.
      timeSeries: expected.map((_, code) => ({
        ...base,
        time: new Date(Date.UTC(2026, 7, 23, 17 + code)).toISOString(),
        intervalParametersStartTime: new Date(
          Date.UTC(2026, 7, 23, 16 + code),
        ).toISOString(),
        data: { ...base.data, predominant_precipitation_type_at_surface: code },
      })),
    });

    await h.schedule("fetchForecast");
    const result = (await h.action("getForecast", {})) as {
      forecast: { precipitationType: string }[];
    };

    expect(result.forecast.map((e) => e.precipitationType)).toEqual(expected);
  });

  it("throws on a precipitation type outside the documented range", async () => {
    const base = SMHI_REPLY.timeSeries[0]!;
    h.config({ latitude: 59.33, longitude: 18.07 });
    h.http.get(URL_RE, {
      ...SMHI_REPLY,
      timeSeries: [
        {
          ...base,
          data: { ...base.data, predominant_precipitation_type_at_surface: 13 },
        },
      ],
    });

    await expect(h.schedule("fetchForecast")).rejects.toThrow(
      /unknown precipitation type 13/,
    );
  });

  it("reports today's weather and the fetch as its status", async () => {
    // Today, in Stockholm, is the day of the first fixture entry.
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-08-23T16:40:00Z"),
    });
    h.config({ latitude: 59.33, longitude: 18.07 });
    h.http.get(URL_RE, SMHI_REPLY);

    await h.schedule("fetchForecast");

    const report = h.status();
    expect(report?.summary).toBe(
      "19.1 °C, partly cloudy, wind 3.4 m/s — today 19.1 to 19.1 °C, 0 mm",
    );
    expect(report?.details).toEqual({
      "fetched at": "2026-08-23T16:40:00.000Z",
      "valid for": "2026-08-23T17:00:00Z",
      "model run at": "2026-08-23T16:15:00Z",
      "forecast until": "2026-09-03T00:00:00Z",
    });
  });

  it("leaves the status alone when the fetch fails", async () => {
    h.config({ latitude: 59.33, longitude: 18.07 });
    h.http.get(URL_RE, { status: 503 });

    await expect(h.schedule("fetchForecast")).rejects.toThrow(/503/);
    expect(h.status()).toBeNull();
  });

  // RECORDED is six consecutive entries out of a real snow1g reply (model run
  // 2026-11-01T17:30Z), where SMHI's step widens from 1 h to 2, 3 and 6 h. The
  // night was dry, so precipitation was edited into the 06:00 and 12:00
  // entries to give the accumulating series something to carry.
  it("publishes the forecast as series, dated by the model run", async () => {
    h.config({ latitude: 59.33, longitude: 18.07 });
    h.http.get(URL_RE, RECORDED);

    await h.schedule("fetchForecast");

    const at = (values: unknown[]) => {
      const edges = [
        "2026-11-04T00:00:00.000Z",
        "2026-11-04T01:00:00.000Z",
        "2026-11-04T03:00:00.000Z",
        "2026-11-04T06:00:00.000Z",
        "2026-11-04T12:00:00.000Z",
        "2026-11-04T18:00:00.000Z",
        // The last entry holds for the 6 h step that led up to it.
        "2026-11-05T00:00:00.000Z",
      ];
      return values.map((value, i) => ({
        from: edges[i],
        to: edges[i + 1],
        value,
      }));
    };
    // The precipitation windows end at each valid time: the first one starts
    // an hour before the first entry, as intervalParametersStartTime says.
    const over = (values: unknown[]) => {
      const edges = [
        "2026-11-03T23:00:00.000Z",
        "2026-11-04T00:00:00.000Z",
        "2026-11-04T01:00:00.000Z",
        "2026-11-04T03:00:00.000Z",
        "2026-11-04T06:00:00.000Z",
        "2026-11-04T12:00:00.000Z",
        "2026-11-04T18:00:00.000Z",
      ];
      return values.map((value, i) => ({
        from: edges[i],
        to: edges[i + 1],
        value,
      }));
    };

    expect(h.series()).toEqual({
      temperature: at([4.4, 4.2, 3.9, 3.8, -0.5, 5.2]),
      "wind-speed": at([2.0, 1.8, 2.9, 2.8, 2.9, 3.3]),
      "wind-gust": at([3.4, 3.1, 5.0, 5.1, 6.5, 6.3]),
      // 8, 8, 1, 1, 1 and 0 octas.
      "cloud-coverage": at([100, 100, 13, 13, 13, 0]),
      condition: at(["cloudy", "cloudy", "sunny", "rainy", "snowy", "sunny"]),
      "precipitation-probability": over([0, 0, 0, 40, 70, 0]),
      // 0.6 mm over the three hours to 06:00, 1.8 mm over the six to 12:00.
      precipitation: over([0, 0, 0, 0.6, 1.8, 0]),
      snow: over([0, 0, 0, 0, 1.4, 0]), // 75% of 1.8 mm
    });

    // The store copy getForecast reads is written too.
    const result = (await h.action("getForecast", {})) as {
      forecast: unknown[];
    };
    expect(result.forecast).toHaveLength(6);
  });

  it("lets the next model run supersede the old one's tail", async () => {
    h.config({ latitude: 59.33, longitude: 18.07 });
    h.http.get(URL_RE, RECORDED);
    await h.schedule("fetchForecast");

    // A later run whose first entry is 06:00 and whose last is 12:00: it
    // replaces everything from 06:00 on, the old 18:00 entry included, and
    // keeps what came before.
    h.http.reset();
    h.http.get(URL_RE, {
      ...RECORDED,
      referenceTime: "2026-11-01T18:30:00Z",
      timeSeries: RECORDED.timeSeries.slice(3, 5),
    });
    await h.schedule("fetchForecast");

    expect(h.series().temperature).toEqual([
      {
        from: "2026-11-04T00:00:00.000Z",
        to: "2026-11-04T01:00:00.000Z",
        value: 4.4,
      },
      {
        from: "2026-11-04T01:00:00.000Z",
        to: "2026-11-04T03:00:00.000Z",
        value: 4.2,
      },
      {
        from: "2026-11-04T03:00:00.000Z",
        to: "2026-11-04T06:00:00.000Z",
        value: 3.9,
      },
      {
        from: "2026-11-04T06:00:00.000Z",
        to: "2026-11-04T12:00:00.000Z",
        value: 3.8,
      },
      {
        from: "2026-11-04T12:00:00.000Z",
        to: "2026-11-04T18:00:00.000Z",
        value: -0.5,
      },
    ]);
  });

  it("refuses a forecast whose entries are out of order", async () => {
    h.config({ latitude: 59.33, longitude: 18.07 });
    h.http.get(URL_RE, {
      ...RECORDED,
      timeSeries: [RECORDED.timeSeries[1], RECORDED.timeSeries[0]],
    });

    await expect(h.schedule("fetchForecast")).rejects.toThrow(
      /not after the previous entry/,
    );
    expect(h.findings().map((f) => f.slug)).toEqual(["fetchFailed"]);
    expect(h.series()).toEqual({});
    expect(h.store.get("lastForecast")).toBeUndefined();
  });

  it("publishes nothing when the fetch fails", async () => {
    h.config({ latitude: 59.33, longitude: 18.07 });
    h.http.get(URL_RE, { status: 503 });

    await expect(h.schedule("fetchForecast")).rejects.toThrow(/503/);
    expect(h.series()).toEqual({});
  });

  it("getForecast throws until the first fetch has run", async () => {
    await expect(h.action("getForecast", {})).rejects.toThrow(
      /no forecast available yet/,
    );
  });

  it("getForecast throws when the stored forecast is stale", async () => {
    h.config({ latitude: 59.33, longitude: 18.07 });
    h.http.get(URL_RE, SMHI_REPLY);
    await h.schedule("fetchForecast");

    const stored = h.store.get("lastForecast") as { fetchedAt: string };
    stored.fetchedAt = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString();

    await expect(h.action("getForecast", {})).rejects.toThrow(/stale/);
  });

  it("opens a finding when SMHI answers with something it cannot read", async () => {
    h.config({ latitude: 59.33, longitude: 18.07 });
    h.http.get(URL_RE, {
      referenceTime: "2026-08-23T16:15:00Z",
      timeSeries: [],
    });

    await expect(h.schedule("fetchForecast")).rejects.toThrow(/timeSeries/);
    expect(h.findings().map((f) => [f.slug, f.standing])).toEqual([
      ["fetchFailed", true],
    ]);
    expect(h.store.get("lastForecast")).toBeUndefined();
  });
});
