import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { harness } from "@ebbaflow/testkit";

import manifest from "../manifest.json";
import integration from "../src/integration";
// Real documents from elprisetjustnu.se, SE3, recorded 1 November 2026.
// 29 March and 25 October 2026 are the DST days: 23 and 25 hours of 15-minute
// periods.
import NOV_01 from "./fixtures/SE3-2026-11-01.json";
import NOV_02 from "./fixtures/SE3-2026-11-02.json";
import MAR_29 from "./fixtures/SE3-2026-03-29.json";
import OCT_25 from "./fixtures/SE3-2026-10-25.json";

const h = harness({ manifest, integration });

beforeEach(() => {
  h.reset();
  h.store.clear();
  h.config({ zone: "SE3" });
});
afterEach(() => vi.useRealTimers());

const BASE = "https://www.elprisetjustnu.se/api/v1/prices";
const NOT_FOUND = { status: 404, body: "Not Found" };

/** Set the clock. Only Date is faked, so the harness's own timers still run. */
function at(iso: string): void {
  if (vi.isFakeTimers()) vi.setSystemTime(new Date(iso));
  else vi.useFakeTimers({ toFake: ["Date"], now: new Date(iso) });
}

/** The findings currently open, as [slug, severity]. */
function standing(): [string, string][] {
  return h
    .findings()
    .filter((f) => f.standing)
    .map((f) => [f.slug, f.severity]);
}

type Step = { from: string; to: string; value: unknown };

/** Every interval ends where the next begins: no gaps, no overlaps. */
function expectContiguous(steps: Step[]): void {
  for (let i = 1; i < steps.length; i++) {
    expect(steps[i]!.from).toBe(steps[i - 1]!.to);
  }
}

describe("elpris", () => {
  it("conforms to its manifest", () => {
    expect(h.conformance()).toEqual([]);
  });

  it("publishes today and tomorrow when activated", async () => {
    at("2026-11-01T13:10:00Z"); // 14:10 in Stockholm
    h.http.get(`${BASE}/2026/11-01_SE3.json`, NOV_01);
    h.http.get(`${BASE}/2026/11-02_SE3.json`, NOV_02);

    await h.hook("activated");

    const price = h.series().price!;
    expect(price).toHaveLength(192); // two ordinary days of 96
    expectContiguous(price);
    // Stockholm midnight is 23:00 UTC in winter.
    expect(price[0]).toEqual({
      from: "2026-10-31T23:00:00.000Z",
      to: "2026-10-31T23:15:00.000Z",
      value: 1.42779,
    });
    expect(price[191]!.to).toBe("2026-11-02T23:00:00.000Z");
    expect(price[96]!.value).toBe(NOV_02[0]!.SEK_per_kWh);

    expect(standing()).toEqual([]);
    expect(h.store.get("coveredThrough")).toBe("2026-11-02");
    expect(h.status()?.summary).toBe(
      "SE3: now 1.50 SEK/kWh, today 1.24–2.34, tomorrow published",
    );
  });

  it("treats a 404 for tomorrow as not published yet", async () => {
    at("2026-11-01T10:00:00Z"); // 11:00 in Stockholm
    h.http.get(`${BASE}/2026/11-01_SE3.json`, NOV_01);
    h.http.get(`${BASE}/2026/11-02_SE3.json`, NOT_FOUND);

    await h.schedule("fetchPrices");

    expect(h.series().price).toHaveLength(96);
    expect(standing()).toEqual([]); // not late before 15:00
    expect(h.store.get("coveredThrough")).toBe("2026-11-01");

    // 13:30: the afternoon poll asks for tomorrow only, and it is still out.
    at("2026-11-01T12:30:00Z");
    h.http.requests.length = 0;
    await h.schedule("fetchTomorrow");
    expect(h.http.requests.map((r) => r.url)).toEqual([
      `${BASE}/2026/11-02_SE3.json`,
    ]);
    expect(standing()).toEqual([]);

    // 15:00 and still nothing: now it is late.
    at("2026-11-01T14:00:00Z");
    await h.schedule("fetchTomorrow");
    expect(standing()).toEqual([["tomorrowMissing", "warn"]]);
    expect(h.series().price).toHaveLength(96);

    // 15:30: it arrives. Today is kept, tomorrow is added, the finding clears.
    at("2026-11-01T14:30:00Z");
    h.http.reset();
    h.http.get(`${BASE}/2026/11-02_SE3.json`, NOV_02);
    await h.schedule("fetchTomorrow");
    const price = h.series().price!;
    expect(price).toHaveLength(192);
    expectContiguous(price);
    expect(standing()).toEqual([]);

    // Once tomorrow is covered the afternoon poll does not fetch at all.
    h.http.reset();
    await h.schedule("fetchTomorrow");
    expect(h.http.requests).toEqual([]);
  });

  it("publishes the 92 periods of the spring DST day", async () => {
    at("2026-03-28T23:30:00Z"); // 00:30 on 29 March in Stockholm
    h.http.get(`${BASE}/2026/03-29_SE3.json`, MAR_29);
    h.http.get(`${BASE}/2026/03-30_SE3.json`, NOT_FOUND);

    await h.schedule("fetchPrices");

    const price = h.series().price!;
    expect(price).toHaveLength(92);
    expectContiguous(price);
    expect(price[0]!.from).toBe("2026-03-28T23:00:00.000Z"); // +01:00 midnight
    expect(price[91]!.to).toBe("2026-03-29T22:00:00.000Z"); // +02:00 midnight
    // 01:45+01:00 runs straight on to 03:00+02:00: fifteen minutes.
    expect(price[7]).toEqual({
      from: "2026-03-29T00:45:00.000Z",
      to: "2026-03-29T01:00:00.000Z",
      value: MAR_29[7]!.SEK_per_kWh,
    });
  });

  it("publishes the 100 periods of the autumn DST day", async () => {
    at("2026-10-24T22:30:00Z"); // 00:30 on 25 October in Stockholm
    h.http.get(`${BASE}/2026/10-25_SE3.json`, OCT_25);
    h.http.get(`${BASE}/2026/10-26_SE3.json`, NOT_FOUND);

    await h.schedule("fetchPrices");

    const price = h.series().price!;
    expect(price).toHaveLength(100);
    expectContiguous(price);
    expect(price[0]!.from).toBe("2026-10-24T22:00:00.000Z"); // +02:00 midnight
    expect(price[99]!.to).toBe("2026-10-25T23:00:00.000Z"); // +01:00 midnight
    // The repeated 02:00-03:00 hour is two distinct UTC hours.
    expect(price.slice(8, 16).map((s) => s.from)).toEqual([
      "2026-10-25T00:00:00.000Z",
      "2026-10-25T00:15:00.000Z",
      "2026-10-25T00:30:00.000Z",
      "2026-10-25T00:45:00.000Z",
      "2026-10-25T01:00:00.000Z",
      "2026-10-25T01:15:00.000Z",
      "2026-10-25T01:30:00.000Z",
      "2026-10-25T01:45:00.000Z",
    ]);
  });

  it("publishes nothing and opens fetchFailed when a fetch fails", async () => {
    at("2026-11-01T10:00:00Z");
    h.http.get(`${BASE}/2026/11-01_SE3.json`, NOV_01);
    h.http.get(`${BASE}/2026/11-02_SE3.json`, { status: 503, body: "" });

    await expect(h.schedule("fetchPrices")).rejects.toThrow(/HTTP 503/);
    // Today arrived, but the run failed: nothing is published.
    expect(h.series()).toEqual({});
    expect(standing()).toEqual([["fetchFailed", "error"]]);
    expect(h.status()).toBeNull();

    // The next successful run clears it.
    h.http.reset();
    h.http.get(`${BASE}/2026/11-01_SE3.json`, NOV_01);
    h.http.get(`${BASE}/2026/11-02_SE3.json`, NOT_FOUND);
    await h.schedule("fetchPrices");
    expect(standing()).toEqual([]);
    expect(h.series().price).toHaveLength(96);
  });

  it("keeps the published prices when the network is down", async () => {
    at("2026-11-01T10:00:00Z");
    h.http.get(`${BASE}/2026/11-01_SE3.json`, NOV_01);
    h.http.get(`${BASE}/2026/11-02_SE3.json`, NOT_FOUND);
    await h.schedule("fetchPrices");
    const before = h.series();

    h.http.reset();
    h.http.get(/elprisetjustnu/, () => {
      throw new TypeError("fetch failed");
    });
    await expect(h.schedule("fetchPrices")).rejects.toThrow(/could not reach/);
    expect(h.series()).toEqual(before);
    expect(standing()).toEqual([["fetchFailed", "error"]]);
  });

  it("treats a missing today as a failure, not as not-yet", async () => {
    at("2026-11-01T10:00:00Z");
    h.http.get(`${BASE}/2026/11-01_SE3.json`, NOT_FOUND);

    await expect(h.schedule("fetchPrices")).rejects.toThrow(
      /no prices for today/,
    );
    expect(standing()).toEqual([["fetchFailed", "error"]]);
  });

  it("refuses a document it cannot read", async () => {
    at("2026-11-01T10:00:00Z");
    h.http.get(`${BASE}/2026/11-01_SE3.json`, [
      { ...NOV_01[0], SEK_per_kWh: "1.4" },
    ]);

    await expect(h.schedule("fetchPrices")).rejects.toThrow(
      /no numeric SEK_per_kWh/,
    );
    expect(h.series()).toEqual({});
    expect(standing()).toEqual([["fetchFailed", "error"]]);
  });

  it("replaces a corrected price on the next fetch", async () => {
    at("2026-11-01T10:00:00Z");
    h.http.get(`${BASE}/2026/11-01_SE3.json`, NOV_01);
    h.http.get(`${BASE}/2026/11-02_SE3.json`, NOT_FOUND);
    await h.schedule("fetchPrices");

    h.http.reset();
    h.http.get(`${BASE}/2026/11-01_SE3.json`, [
      { ...NOV_01[0], SEK_per_kWh: 2 },
      ...NOV_01.slice(1),
    ]);
    h.http.get(`${BASE}/2026/11-02_SE3.json`, NOT_FOUND);
    await h.schedule("fetchPrices");

    const price = h.series().price!;
    expect(price).toHaveLength(96);
    expect(price[0]!.value).toBe(2);
  });

  it("uses the configured zone", async () => {
    h.config({ zone: "SE1" });
    at("2026-11-01T10:00:00Z");
    h.http.get(`${BASE}/2026/11-01_SE1.json`, NOV_01);
    h.http.get(`${BASE}/2026/11-02_SE1.json`, NOT_FOUND);

    await h.schedule("fetchPrices");

    expect(h.http.requests.map((r) => r.url)).toEqual([
      `${BASE}/2026/11-01_SE1.json`,
      `${BASE}/2026/11-02_SE1.json`,
    ]);
  });
});
