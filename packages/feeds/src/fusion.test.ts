import { describe, expect, it, vi } from "vitest";
import { FusedSource } from "./fusion";
import { SyntheticRadarSource, SyntheticSource } from "./synthetic";
import { RateLimitedError, UpstreamError, type TrackSource } from "./source";

const bbox = { minLat: 22, minLon: 119, maxLat: 26, maxLon: 122 };
const ok = (tracks: unknown[]) => new Response(JSON.stringify({ tracks }), { headers: { "content-type": "application/json" } });

describe("FusedSource", () => {
  it("sends every feed's labelled reports and the feeds' models to the fusion service", async () => {
    const aircraft = new SyntheticSource(3, 1, () => 1_000);
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => ok([]));
    await new FusedSource({ sources: [aircraft, new SyntheticRadarSource(aircraft, 400, 1, () => 1_000)], url: "http://fusion:8090/", fetch }).fetch(bbox);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("http://fusion:8090/fuse");
    const body = JSON.parse(init!.body as string) as { snapshots: Array<{ source: string; tracks: Array<{ fieldLabels?: unknown }> }>; sources: object };
    expect(body.snapshots.map((s) => [s.source, s.tracks.length])).toEqual([["synthetic", 3], ["synthetic-radar", 4]]);
    // Labelled per the guide before they leave: synthetic callsigns are CUI.
    expect(body.snapshots[0]!.tracks[0]!.fieldLabels).toEqual({ callsign: "CUI", country: "CUI" });
    expect(Object.keys(body.sources)).toEqual(["synthetic", "synthetic-radar"]);
  });

  it("fuses what it can when one feed fails, and fails when all do", async () => {
    const down: TrackSource = { id: "down", fetch: async () => Promise.reject(new RateLimitedError(1000)) };
    const fetch = vi.fn(async () => ok([{ id: "syn00000", source: "fusion", lon: 120, lat: 24, lastContact: 1, onGround: false, confidence: 0.9 }]));
    const fused = await new FusedSource({ sources: [new SyntheticSource(1, 1, () => 0), down], url: "http://f", fetch, now: () => 7 }).fetch(bbox);
    expect(fused).toMatchObject({ source: "fusion", fetchedAt: 7, tracks: [{ id: "syn00000", confidence: 0.9 }] });
    await expect(new FusedSource({ sources: [down], url: "http://f", fetch }).fetch(bbox)).rejects.toBeInstanceOf(RateLimitedError);
    await expect(
      new FusedSource({ sources: [new SyntheticSource(1)], url: "http://f", fetch: async () => new Response("", { status: 500 }) }).fetch(bbox),
    ).rejects.toBeInstanceOf(UpstreamError);
  });
});

/** Against the real service (services/fusion). Runs when FUSION_URL is set; CI starts the container. */
describe.skipIf(!process.env.FUSION_URL)("fusion service (live)", () => {
  it("corroborates ADS-B with radar plots and keeps clutter apart", async () => {
    const aircraft = new SyntheticSource(12, 7, () => 1_000_000);
    const source = new FusedSource({ sources: [aircraft, new SyntheticRadarSource(aircraft, 400, 2, () => 1_000_000)], url: process.env.FUSION_URL! });
    const { tracks } = await source.fetch(bbox);
    const fused = tracks.filter((t) => !t.id.startsWith("synthetic-radar-"));
    expect(fused).toHaveLength(12);
    // Most aircraft are confirmed by a plot (two independent detections beat ADS-B's 0.9 alone).
    expect(fused.filter((t) => (t.confidence ?? 0) > 0.9).length).toBeGreaterThanOrEqual(9);
    // Labels survive fusion: CUI callsigns, or SECRET for the aircraft the feed marks SECRET.
    expect(fused.every((t) => t.source === "fusion" && t.callsign?.startsWith("SYN"))).toBe(true);
    expect(fused.every((t) => t.fieldLabels?.callsign === "CUI" || t.classification === "SECRET")).toBe(true);
    // The clutter plots stand alone at radar confidence.
    expect(tracks.filter((t) => t.id.startsWith("synthetic-radar-")).every((t) => t.confidence === 0.6)).toBe(true);
  });
});
