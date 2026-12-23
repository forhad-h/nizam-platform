import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { SyntheticQuakeSource, UsgsQuakeSource } from "./quakes";
import { RateLimitedError, UpstreamError } from "./source";

const bbox = { minLat: 22, minLon: 119, maxLat: 26, maxLon: 122 };
const sample = async () => readFile(new URL("./__fixtures__/usgs-sample.json", import.meta.url), "utf8");

describe("UsgsQuakeSource", () => {
  it("maps a USGS feed to earthquakes, newest first, skipping bad features", async () => {
    const body = await sample();
    const fetch = vi.fn(async () => new Response(body, { headers: { etag: '"v1"' } }));
    const snap = await new UsgsQuakeSource({ fetch, now: () => 42 }).fetch(bbox);
    expect(snap).toMatchObject({ source: "usgs", fetchedAt: 42 });
    expect(snap.quakes.map((q) => q.id)).toEqual(["us7000abcd", "us7000efgh"]);
    expect(snap.quakes[0]).toEqual({
      id: "us7000abcd",
      source: "usgs",
      time: 1766070000000,
      lon: 122.05,
      lat: 23.98,
      depthKm: 18.5,
      magnitude: 5.3,
      place: "45 km E of Hualien City, Taiwan",
      alert: "green",
      tsunami: false,
    });
    expect(snap.quakes[1]!.tsunami).toBe(true);
  });

  it("asks with the last ETag and keeps the last picture on a 304", async () => {
    const body = await sample();
    const fetch = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(new Response(body, { headers: { etag: '"v1"' } }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    const source = new UsgsQuakeSource({ fetch });
    await source.fetch(bbox);
    const again = await source.fetch(bbox);
    expect((fetch.mock.calls[1]![1]!.headers as Record<string, string>)["if-none-match"]).toBe('"v1"');
    expect(again.quakes).toHaveLength(2);
  });

  it("turns USGS errors into the poller's", async () => {
    await expect(new UsgsQuakeSource({ fetch: async () => new Response("", { status: 429 }) }).fetch(bbox)).rejects.toBeInstanceOf(RateLimitedError);
    await expect(new UsgsQuakeSource({ fetch: async () => new Response("", { status: 503 }) }).fetch(bbox)).rejects.toBeInstanceOf(UpstreamError);
    await expect(new UsgsQuakeSource({ fetch: async () => new Response("not json") }).fetch(bbox)).rejects.toBeInstanceOf(UpstreamError);
  });
});

describe("SyntheticQuakeSource", () => {
  it("puts a few earthquakes in the box and one far outside", async () => {
    const snap = await new SyntheticQuakeSource(() => 10_000_000_000).fetch(bbox);
    expect(snap.quakes).toHaveLength(4);
    const inside = snap.quakes.filter((q) => q.lat >= 22 && q.lat <= 26 && q.lon >= 119 && q.lon <= 122);
    expect(inside).toHaveLength(3);
  });
});
