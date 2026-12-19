import { describe, expect, it } from "vitest";
import { dominates, type Level } from "./classification";
import { labelTrack, redactTrack } from "./track-labels";
import type { Track } from "./tracks";

const base: Track = {
  id: "abc123",
  source: "synthetic",
  callsign: "SYN101",
  country: "Taiwan",
  lon: 120,
  lat: 24,
  altitudeM: 9000,
  velocityMps: 220,
  headingDeg: 90,
  verticalRateMps: 0,
  onGround: false,
  lastContact: 1,
};
const clearedTo = (clearance: Level) => (level: Level) => dominates(clearance, level);

describe("classification guide", () => {
  it("labels tracks per source, never lower than the source said", () => {
    expect(labelTrack({ ...base, source: "opensky" })).toMatchObject({ classification: "UNCLASSIFIED" });
    expect(labelTrack({ ...base, source: "opensky" })).not.toHaveProperty("fieldLabels");
    expect(labelTrack(base)).toMatchObject({ classification: "UNCLASSIFIED", fieldLabels: { callsign: "FOUO", country: "FOUO" } });
    // The source marked it SECRET: the guide's FOUO fields are covered by that.
    expect(labelTrack({ ...base, classification: "SECRET" })).toEqual({ ...base, classification: "SECRET" });
    // A source's own field label wins when higher.
    expect(labelTrack({ ...base, fieldLabels: { altitudeM: "CONFIDENTIAL", callsign: "UNCLASSIFIED" } }).fieldLabels).toEqual({
      callsign: "FOUO",
      country: "FOUO",
      altitudeM: "CONFIDENTIAL",
    });
  });

  it("treats tracks from sources it doesn't know as SECRET", () => {
    expect(labelTrack({ ...base, source: "mystery" }).classification).toBe("SECRET");
  });
});

describe("redaction", () => {
  const labelled = labelTrack({ ...base, fieldLabels: { altitudeM: "SECRET" } });

  it("withholds fields above the reader's clearance and marks the rest", () => {
    expect(redactTrack(labelled, clearedTo("UNCLASSIFIED"))).toMatchObject({
      callsign: null,
      country: null,
      altitudeM: null,
      velocityMps: 220,
      classification: "UNCLASSIFIED",
      redacted: ["callsign", "country", "altitudeM"],
    });
    expect(redactTrack(labelled, clearedTo("CONFIDENTIAL"))).toMatchObject({
      callsign: "SYN101",
      altitudeM: null,
      classification: "FOUO",
      redacted: ["altitudeM"],
    });
    const full = redactTrack(labelled, clearedTo("SECRET"))!;
    expect(full).toMatchObject({ altitudeM: 9000, classification: "SECRET" });
    expect(full).not.toHaveProperty("redacted");
    expect(full).not.toHaveProperty("fieldLabels");
  });

  it("drops a track above the reader's clearance altogether", () => {
    expect(redactTrack({ ...base, classification: "SECRET" }, clearedTo("CONFIDENTIAL"))).toBeNull();
  });

  it("doesn't count an empty field toward the aggregate", () => {
    expect(redactTrack({ ...labelled, altitudeM: null }, clearedTo("SECRET"))!.classification).toBe("FOUO");
  });
});
