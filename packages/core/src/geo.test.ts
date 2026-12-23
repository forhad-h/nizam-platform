import { describe, expect, it } from "vitest";
import { parseBBox } from "./geo";

describe("bbox", () => {
  it("parses TRACK_BBOX as minLat,minLon,maxLat,maxLon", () => {
    expect(parseBBox("22, 119, 26, 122")).toEqual({ minLat: 22, minLon: 119, maxLat: 26, maxLon: 122 });
  });

  it("rejects malformed boxes", () => {
    expect(() => parseBBox("1,2,3")).toThrow();
    expect(() => parseBBox("26,119,22,122")).toThrow();
    expect(() => parseBBox("a,b,c,d")).toThrow();
    expect(() => parseBBox("0,0,95,10")).toThrow();
    // Nizam's box can't cross the antimeridian.
    expect(() => parseBBox("10,170,20,-170")).toThrow();
  });
});
