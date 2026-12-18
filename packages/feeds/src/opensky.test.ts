import { describe, expect, it, vi } from "vitest";
import { OpenSkySource, parseOpenSkyStates, type OpenSkyStatesResponse } from "./opensky";
import { RateLimitedError, UpstreamError } from "./source";

const bbox = { minLat: 22, minLon: 119, maxLat: 26, maxLon: 122 };

// Shape copied from the OpenSky REST docs (states/all).
const sample: OpenSkyStatesResponse = {
  time: 1766073600,
  states: [
    ["8990f1", "EVA25   ", "Taiwan", 1766073598, 1766073599, 121.2, 24.9, 3200.4, false, 180.5, 45.2, 5.2, null, 3300, "1234", false, 0],
    ["780a3c", "", "China", 1766073590, 1766073595, 119.5, 23.1, null, true, 0, null, null, null, 21.3, null, false, 0],
    ["abc123", "NOPOS", "Unknown", null, 1766073500, null, null, null, false, null, null, null, null, null, null, false, 0],
  ],
};

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });
}

describe("parseOpenSkyStates", () => {
  it("maps state vectors to tracks and drops rows without a position", () => {
    const tracks = parseOpenSkyStates(sample);
    expect(tracks).toHaveLength(2);
    expect(tracks[0]).toEqual({
      id: "8990f1",
      source: "opensky",
      callsign: "EVA25",
      country: "Taiwan",
      lon: 121.2,
      lat: 24.9,
      altitudeM: 3200.4,
      velocityMps: 180.5,
      headingDeg: 45.2,
      verticalRateMps: 5.2,
      onGround: false,
      lastContact: 1766073599,
    });
    // Empty callsign becomes null; missing baro altitude falls back to geometric.
    expect(tracks[1]).toMatchObject({ callsign: null, altitudeM: 21.3, onGround: true });
  });

  it("treats a null states array as no traffic", () => {
    expect(parseOpenSkyStates({ time: 1, states: null })).toEqual([]);
  });

  it("rejects garbage", () => {
    expect(() => parseOpenSkyStates("nope")).toThrow();
    expect(() => parseOpenSkyStates({ states: 3 })).toThrow();
  });
});

describe("OpenSkySource", () => {
  it("builds the bounded-region query", () => {
    expect(OpenSkySource.statesUrl(bbox)).toBe(
      "https://opensky-network.org/api/states/all?lamin=22&lomin=119&lamax=26&lomax=122",
    );
  });

  it("fetches anonymously when no credentials are set", async () => {
    const fetch = vi.fn(async () => jsonResponse(sample));
    const source = new OpenSkySource({ fetch, now: () => 42 });
    const snap = await source.fetch(bbox);
    expect(snap).toMatchObject({ source: "opensky", fetchedAt: 42 });
    expect(snap.tracks).toHaveLength(2);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it("gets an OAuth token once and reuses it until it nears expiry", async () => {
    let now = 0;
    const fetch = vi.fn(async (url: string) =>
      url.includes("/token") ? jsonResponse({ access_token: "tok", expires_in: 1800 }) : jsonResponse(sample),
    );
    const source = new OpenSkySource({ clientId: "id", clientSecret: "secret", fetch, now: () => now });
    await source.fetch(bbox);
    await source.fetch(bbox);
    expect(fetch.mock.calls.filter(([u]) => String(u).includes("/token"))).toHaveLength(1);
    const [, init] = fetch.mock.calls[1] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");

    now = 1800_000; // past expiry minus the 60s safety margin
    await source.fetch(bbox);
    expect(fetch.mock.calls.filter(([u]) => String(u).includes("/token"))).toHaveLength(2);
  });

  it("surfaces rate limits with the server's retry-after", async () => {
    const fetch = vi.fn(async () => new Response("", { status: 429, headers: { "x-rate-limit-retry-after-seconds": "120" } }));
    const err = await new OpenSkySource({ fetch }).fetch(bbox).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitedError);
    expect((err as RateLimitedError).retryAfterMs).toBe(120_000);
  });

  it("reports other HTTP failures", async () => {
    const fetch = vi.fn(async () => new Response("", { status: 503 }));
    await expect(new OpenSkySource({ fetch }).fetch(bbox)).rejects.toBeInstanceOf(UpstreamError);
  });
});
