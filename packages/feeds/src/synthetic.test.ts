import { bboxContains } from "@nizam/core";
import { describe, expect, it } from "vitest";
import { SyntheticSource } from "./synthetic";

const bbox = { minLat: 22, minLon: 119, maxLat: 26, maxLon: 122 };

describe("SyntheticSource", () => {
  it("keeps every aircraft inside the bbox and moves them over time", async () => {
    let now = 1_000_000;
    const source = new SyntheticSource(10, 1, () => now);
    const first = await source.fetch(bbox);
    expect(first.tracks).toHaveLength(10);
    for (const t of first.tracks) expect(bboxContains(bbox, [t.lon, t.lat])).toBe(true);

    now += 30_000;
    const second = await source.fetch(bbox);
    expect(second.tracks[0]!.lon).not.toBe(first.tracks[0]!.lon);
    for (const t of second.tracks) {
      expect(bboxContains(bbox, [t.lon, t.lat])).toBe(true);
      expect(t.headingDeg).toBeGreaterThanOrEqual(0);
      expect(t.headingDeg).toBeLessThan(360);
    }
  });

  it("is deterministic for a given seed and time", async () => {
    const a = await new SyntheticSource(5, 3, () => 0).fetch(bbox);
    const b = await new SyntheticSource(5, 3, () => 0).fetch(bbox);
    expect(a).toEqual(b);
  });
});
