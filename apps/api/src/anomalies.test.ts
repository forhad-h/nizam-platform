import type { Track, TrackSnapshot } from "@nizam/core";
import { SyntheticSource } from "@nizam/feeds";
import { describe, expect, it } from "vitest";
import { AnomalyDetector, headingChange } from "./anomalies";

const bbox = { minLat: 22, minLon: 119, maxLat: 26, maxLon: 122 };
const t = (id: string, lastContact: number, extra: Partial<Track> = {}): Track => ({
  id,
  source: "opensky",
  callsign: id,
  country: null,
  lon: 120.5,
  lat: 24,
  altitudeM: 9000,
  velocityMps: 220,
  headingDeg: 90,
  verticalRateMps: 0,
  onGround: false,
  lastContact,
  ...extra,
});
const snap = (tracks: Track[], at = 0): TrackSnapshot => ({ source: "opensky", fetchedAt: at, tracks });

describe("AnomalyDetector", () => {
  it("measures turns the short way round", () => {
    expect(headingChange(350, 10)).toBe(20);
    expect(headingChange(90, 270)).toBe(180);
  });

  it("raises a course change once per sharp turn, not for gentle or slow ones", () => {
    const d = new AnomalyDetector(bbox);
    d.observe(snap([t("a", 0), t("slow", 0, { velocityMps: 20 }), t("gentle", 0)]));
    const raised = d.observe(snap([t("a", 20, { headingDeg: 200 }), t("slow", 20, { velocityMps: 20, headingDeg: 270 }), t("gentle", 20, { headingDeg: 120 })]));
    expect(raised.map((a) => [a.kind, a.track?.id, a.detail])).toEqual([["course_change", "a", "turned 110° in 20 s"]]);
    expect(d.observe(snap([t("a", 40, { headingDeg: 205 }), t("slow", 40, { velocityMps: 20 }), t("gentle", 40, { headingDeg: 120 })]))).toEqual([]);
    // Too slow a turn: spread beyond the window.
    const e = new AnomalyDetector(bbox);
    e.observe(snap([t("b", 0)]));
    expect(e.observe(snap([t("b", 120, { headingDeg: 200 })]))).toEqual([]);
  });

  it("raises going dark mid-picture once, but not for a track that flies out at the edge", () => {
    const d = new AnomalyDetector(bbox);
    d.observe(snap([t("mid", 0), t("edge", 0, { lat: 22.1 })]));
    const raised = d.observe(snap([t("other", 5)]));
    expect(raised.map((a) => [a.kind, a.track?.id, a.severity])).toEqual([["went_dark", "mid", "critical"]]);
    expect(d.observe(snap([t("other", 10)]))).toEqual([]);
    // It comes back, then goes dark again: a new alert.
    d.observe(snap([t("mid", 15), t("other", 15)]));
    expect(d.observe(snap([t("other", 20)])).map((a) => a.kind)).toEqual(["went_dark"]);
  });

  it("raises a silent feed when a poll that had tracks comes back empty", () => {
    const d = new AnomalyDetector(bbox);
    d.observe(snap([t("x", 0, { lat: 22.05 })]));
    const raised = d.observe(snap([]));
    expect(raised.map((a) => [a.kind, a.track, a.source])).toEqual([["feed_silent", null, "opensky"]]);
  });

  it("catches the synthetic feed's turning and vanishing aircraft", async () => {
    let now = 1_000_000_000; // a multiple of 120 s and of 135 s
    const source = new SyntheticSource(6, 7, () => now, { anomalies: true });
    const d = new AnomalyDetector(bbox);
    const kinds = new Set<string>();
    for (let i = 0; i < 80; i++) {
      for (const a of d.observe(await source.fetch(bbox), now)) kinds.add(`${a.kind}:${a.track?.id}`);
      now += 2_000;
    }
    expect([...kinds].sort()).toEqual(["course_change:syn00001", "went_dark:syn00002"]);
  });
});
