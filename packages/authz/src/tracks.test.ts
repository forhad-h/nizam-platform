import { LEVELS, type Level, type Track } from "@nizam/core";
import { describe, expect, it } from "vitest";
import { aggregateOf, ALL_LABELLED_TRACK_SLICES, ALL_TRACK_SLICES, sliceKey, TrackView } from "./index";

const track = (id: string, source: string, lat: number, extra: Partial<Track> = {}): Track => ({
  id,
  source,
  callsign: id.toUpperCase(),
  country: "Taiwan",
  lon: 120,
  lat,
  altitudeM: 9000,
  velocityMps: 220,
  headingDeg: 90,
  verticalRateMps: 0,
  onGround: false,
  lastContact: 1,
  ...extra,
});

/** The labelled slices an operator may view: these regions of air, up to a clearance. */
const allowed = (regions: string[], clearance: Level) =>
  new Set(
    ALL_LABELLED_TRACK_SLICES.filter(
      (s) => s.compartment === "air" && regions.includes(s.region) && LEVELS.indexOf(s.classification!) <= LEVELS.indexOf(clearance),
    ).map(sliceKey),
  );

describe("track slices", () => {
  it("covers every region and compartment, at every label", () => {
    expect(ALL_TRACK_SLICES.map(sliceKey)).toEqual([
      "strait-north:air",
      "strait-north:maritime",
      "strait-north:public",
      "strait-south:air",
      "strait-south:maritime",
      "strait-south:public",
      "outside:air",
      "outside:maritime",
      "outside:public",
    ]);
    expect(ALL_LABELLED_TRACK_SLICES).toHaveLength(ALL_TRACK_SLICES.length * LEVELS.length);
    expect(sliceKey(ALL_LABELLED_TRACK_SLICES[3]!)).toBe("strait-north:air:SECRET");
  });
});

describe("TrackView", () => {
  const north = track("n1", "synthetic", 25);
  const northSecret = track("n2", "synthetic", 25.5, { classification: "SECRET" });
  const south = track("s1", "opensky", 23);
  const outside = track("o1", "opensky", 50);
  const all = [north, northSecret, south, outside];

  it("keeps only tracks in regions the operator covers", () => {
    const view = new TrackView(allowed(["strait-north"], "SECRET"));
    expect(view.scope).toEqual(["strait-north:air"]);
    expect(view.tracks(all).map((t) => t.id)).toEqual(["n1", "n2"]);
    expect(new TrackView(new Set()).tracks(all)).toEqual([]);
  });

  it("never sends a track labelled above the operator's clearance (no read up)", () => {
    const confidential = new TrackView(allowed(["strait-north", "strait-south", "outside"], "CONFIDENTIAL"));
    expect(confidential.tracks(all).map((t) => t.id)).toEqual(["n1", "s1", "o1"]);
  });

  it("withholds fields labelled above the operator's clearance, and says which", () => {
    // The guide labels synthetic callsigns and countries CUI.
    const unclassified = new TrackView(allowed(["strait-north", "strait-south", "outside"], "UNCLASSIFIED"));
    const [n1, s1] = unclassified.tracks([north, south]);
    expect(n1).toMatchObject({ id: "n1", callsign: null, country: null, altitudeM: 9000, classification: "UNCLASSIFIED", redacted: ["callsign", "country"] });
    expect(n1).not.toHaveProperty("fieldLabels");
    // Public ADS-B has nothing to withhold.
    expect(s1).toMatchObject({ callsign: "S1", country: "Taiwan", classification: "UNCLASSIFIED" });
    expect(s1).not.toHaveProperty("redacted");

    // Cleared for CUI: the fields come through, and the track is marked CUI as sent.
    const cui = new TrackView(allowed(["strait-north"], "CUI"));
    expect(cui.tracks([north])[0]).toMatchObject({ callsign: "N1", country: "Taiwan", classification: "CUI" });
  });

  it("shows earthquakes in covered regions, as open information", () => {
    const quake = (id: string, lat: number) => ({ id, source: "usgs", time: 1, lat, lon: 120, depthKm: 10, magnitude: 5, place: null, alert: null, tsunami: false });
    const open = new Set(ALL_LABELLED_TRACK_SLICES.filter((s) => s.compartment === "public" && s.region === "strait-north" && s.classification === "UNCLASSIFIED").map(sliceKey));
    const seen = new TrackView(open).quakes([quake("n", 25), quake("s", 23)]);
    expect(seen).toEqual([{ ...quake("n", 25), classification: "UNCLASSIFIED" }]);
    expect(new TrackView(open).scope).toEqual(["strait-north:public"]);
  });

  it("reports the aggregate classification of what was sent", () => {
    const secret = new TrackView(allowed(["strait-north", "strait-south", "outside"], "SECRET"));
    expect(aggregateOf(secret.tracks(all))).toBe("SECRET");
    expect(aggregateOf(secret.tracks([south]))).toBe("UNCLASSIFIED");
    expect(aggregateOf(secret.tracks([north, south]))).toBe("CUI");
    expect(aggregateOf([])).toBe("UNCLASSIFIED");
  });
});

describe("capped track view", () => {
  it("shows what someone cleared no higher than the cap would see", () => {
    const full = new TrackView(new Set(["outside:air", "outside:air:UNCLASSIFIED", "outside:air:CUI", "outside:air:SECRET"]));
    const capped = full.capped("UNCLASSIFIED");
    expect(capped.mayRead({ region: "outside", compartment: "air" }, "UNCLASSIFIED")).toBe(true);
    expect(capped.mayRead({ region: "outside", compartment: "air" }, "CUI")).toBe(false);
    expect(full.capped("CUI").mayRead({ region: "outside", compartment: "air" }, "SECRET")).toBe(false);
    expect(capped.scope).toEqual(full.scope);
  });
});
