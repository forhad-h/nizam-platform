import type { Track, TrackSnapshot } from "@nizam/core";
import { describe, expect, it } from "vitest";
import { densityPoints, drawablePaths, extendPaths, MAX_PATH_POINTS, type TrackPath } from "./densePicture";

const track = (id: string, lon: number, lat: number, lastContact: number, extra: Partial<Track> = {}): Track => ({
  id,
  source: "synthetic",
  callsign: id.toUpperCase(),
  country: null,
  lon,
  lat,
  altitudeM: 9000,
  velocityMps: 200,
  headingDeg: 90,
  verticalRateMps: 0,
  onGround: false,
  lastContact,
  ...extra,
});
const snap = (tracks: Track[], fetchedAt = 0): TrackSnapshot => ({ source: "synthetic", fetchedAt, tracks });

describe("the dense picture", () => {
  it("builds each aircraft's path from the pictures received, once per report", () => {
    let paths = new Map<string, TrackPath>();
    paths = extendPaths(paths, snap([track("a", 120, 24, 100)]), 100_000);
    paths = extendPaths(paths, snap([track("a", 120.1, 24, 100)]), 105_000); // same report again
    paths = extendPaths(paths, snap([track("a", 120.2, 24.1, 110), track("b", 121, 25, 110)]), 110_000);
    expect(paths.get("synthetic:a")!.points.map((p) => p.lon)).toEqual([120, 120.2]);
    expect(drawablePaths(paths)).toEqual([{ key: "synthetic:a", path: [[120, 24], [120.2, 24.1]] }]);
  });

  it("drops points older than the window, and aircraft with none left", () => {
    let paths = extendPaths(new Map(), snap([track("a", 120, 24, 0), track("b", 121, 25, 0)]), 0);
    paths = extendPaths(paths, snap([track("a", 120.5, 24, 1_000)]), 1_000_000, 600_000);
    expect(paths.get("synthetic:a")!.points.map((p) => p.at)).toEqual([1_000_000]);
    expect(paths.has("synthetic:b")).toBe(false);
  });

  it("keeps a path that drops out of one picture, within the window", () => {
    let paths = extendPaths(new Map(), snap([track("a", 120, 24, 100)]), 100_000);
    paths = extendPaths(paths, snap([]), 120_000);
    expect(paths.get("synthetic:a")!.points).toHaveLength(1);
  });

  it("keeps at most a set number of points per path", () => {
    let paths = new Map<string, TrackPath>();
    for (let i = 0; i < MAX_PATH_POINTS + 10; i++) paths = extendPaths(paths, snap([track("a", 120 + i / 1000, 24, i)]), i * 1000);
    expect(paths.get("synthetic:a")!.points).toHaveLength(MAX_PATH_POINTS);
  });

  it("counts only airborne aircraft for density", () => {
    expect(densityPoints([track("a", 120, 24, 0), track("g", 121, 25, 0, { onGround: true })])).toEqual([[120, 24]]);
  });
});
