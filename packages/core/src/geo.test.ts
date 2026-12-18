import { describe, expect, it } from "vitest";
import { bboxAreaSqDeg, bboxCenter, bboxContains, parseBBox } from "./geo";

describe("bbox", () => {
  it("parses minLat,minLon,maxLat,maxLon", () => {
    const b = parseBBox("22, 119, 26, 122");
    expect(b).toEqual({ minLat: 22, minLon: 119, maxLat: 26, maxLon: 122 });
    expect(bboxAreaSqDeg(b)).toBe(12);
    expect(bboxCenter(b)).toEqual([120.5, 24]);
    expect(bboxContains(b, [120, 23])).toBe(true);
    expect(bboxContains(b, [118, 23])).toBe(false);
  });

  it("rejects malformed boxes", () => {
    expect(() => parseBBox("1,2,3")).toThrow();
    expect(() => parseBBox("26,119,22,122")).toThrow();
    expect(() => parseBBox("a,b,c,d")).toThrow();
    expect(() => parseBBox("0,0,95,10")).toThrow();
  });
});
