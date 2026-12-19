import { describe, expect, it } from "vitest";
import { ALL_TRACK_SLICES, sliceKey, visibleTracks } from "./index";

describe("track slices", () => {
  it("covers every region and compartment", () => {
    expect(ALL_TRACK_SLICES.map(sliceKey)).toEqual([
      "strait-north:air",
      "strait-north:maritime",
      "strait-south:air",
      "strait-south:maritime",
      "outside:air",
      "outside:maritime",
    ]);
  });

  it("keeps only tracks in allowed slices", () => {
    const tracks = [
      { id: "n", source: "synthetic", lat: 25, lon: 120 },
      { id: "s", source: "opensky", lat: 23, lon: 120 },
      { id: "o", source: "opensky", lat: 50, lon: 0 },
    ];
    expect(visibleTracks(tracks, new Set(["strait-north:air"])).map((t) => t.id)).toEqual(["n"]);
    expect(visibleTracks(tracks, new Set(["strait-south:air", "outside:air"])).map((t) => t.id)).toEqual(["s", "o"]);
    expect(visibleTracks(tracks, new Set())).toEqual([]);
  });
});
