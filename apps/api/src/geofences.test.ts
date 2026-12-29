import type { Track } from "@nizam/core";
import type { StoredGeofence } from "@nizam/db";
import { describe, expect, it } from "vitest";
import { GeofenceWatcher } from "./geofences";

const fence = (id: string, minLon: number, minLat: number, maxLon: number, maxLat: number, extra: Partial<StoredGeofence> = {}): StoredGeofence => ({
  document: "map-default",
  id,
  label: `Fence ${id}`,
  severity: "warning",
  classification: "UNCLASSIFIED",
  polygon: { type: "Polygon", coordinates: [[[minLon, minLat], [maxLon, minLat], [maxLon, maxLat], [minLon, maxLat], [minLon, minLat]]] },
  updatedAt: 1,
  ...extra,
});
const track = (id: string, lon: number, lat: number): Track => ({
  id,
  source: "opensky",
  callsign: id.toUpperCase(),
  country: null,
  lon,
  lat,
  altitudeM: 9000,
  velocityMps: 200,
  headingDeg: 90,
  verticalRateMps: 0,
  onGround: false,
  lastContact: 1,
});

describe("GeofenceWatcher", () => {
  it("raises one alert per entry, again only after the track has left", () => {
    const w = new GeofenceWatcher();
    const seen: string[] = [];
    w.subscribe((a) => seen.push(`${a.track.id}>${a.geofence.id}`));
    w.setGeofences([fence("box", 120, 24, 121, 25, { severity: "critical", label: "Box" })]);

    expect(w.evaluate([track("in1", 120.5, 24.5), track("out1", 122, 24.5)], 1000)).toHaveLength(1);
    expect(w.evaluate([track("in1", 120.6, 24.5)], 2000)).toEqual([]); // still inside
    expect(w.evaluate([track("in1", 121.5, 24.5)], 3000)).toEqual([]); // left
    const again = w.evaluate([track("in1", 120.7, 24.5)], 4000);
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ severity: "critical", time: 4000, geofence: { room: "default", label: "Box" }, track: { classification: "UNCLASSIFIED" } });
    expect(seen).toEqual(["in1>box", "in1>box"]);
    expect(w.recent()).toHaveLength(2);
  });

  it("follows the geofences as they change, and keeps a bounded history", () => {
    const w = new GeofenceWatcher(3);
    w.setGeofences([fence("a", 120, 24, 121, 25)]);
    w.evaluate([track("t", 120.5, 24.5)]);
    // The fence moves away: nothing inside; a new fence takes the track.
    w.setGeofences([fence("a", 0, 0, 1, 1, { updatedAt: 2 }), fence("b", 120, 24, 121, 25, { document: "map-default.secret", classification: "SECRET" })]);
    const raised = w.evaluate([track("t", 120.5, 24.5)]);
    expect(raised.map((a) => [a.geofence.id, a.classification])).toEqual([["b", "SECRET"]]);
    for (let i = 0; i < 5; i++) w.evaluate([track(`x${i}`, 120.5, 24.5)]);
    expect(w.recent()).toHaveLength(3);
  });

  it("watches a geofence drawn across the date line (stored in -180..180)", () => {
    const w = new GeofenceWatcher();
    w.setGeofences([
      { ...fence("dateline", 0, 0, 0, 0), polygon: { type: "Polygon", coordinates: [[[179, 50], [-179, 50], [-179, 52], [179, 52], [179, 50]]] } },
    ]);
    const raised = w.evaluate([track("east", 179.5, 51), track("west", -179.5, 51), track("greenwich", 0, 51)], 1000);
    expect(raised.map((a) => a.track.id).sort()).toEqual(["east", "west"]);
  });
});
