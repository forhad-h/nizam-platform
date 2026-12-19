import { describe, expect, it } from "vitest";
import { dominates, highest, isLevel, levelFromSlug, levelLabel, levelsAbove, levelsBetween, levelSlug, PORTION_MARK } from "./classification";

describe("security labels", () => {
  it("orders the scale, FOUO between unclassified and confidential", () => {
    expect(dominates("SECRET", "CONFIDENTIAL")).toBe(true);
    expect(dominates("FOUO", "UNCLASSIFIED")).toBe(true);
    expect(dominates("FOUO", "CONFIDENTIAL")).toBe(false);
    expect(dominates("TOP_SECRET", "TOP_SECRET")).toBe(true);
  });

  it("takes the highest label as the aggregate", () => {
    expect(highest("FOUO", "SECRET", "UNCLASSIFIED")).toBe("SECRET");
    expect(highest(undefined, null)).toBe("UNCLASSIFIED");
    expect(highest()).toBe("UNCLASSIFIED");
  });

  it("lists levels in ranges", () => {
    expect(levelsAbove("CONFIDENTIAL")).toEqual(["SECRET", "TOP_SECRET"]);
    expect(levelsAbove("TOP_SECRET")).toEqual([]);
    expect(levelsBetween("UNCLASSIFIED", "CONFIDENTIAL")).toEqual(["UNCLASSIFIED", "FOUO", "CONFIDENTIAL"]);
  });

  it("writes labels for people and for document names", () => {
    expect(levelLabel("TOP_SECRET")).toBe("TOP SECRET");
    expect(PORTION_MARK.CONFIDENTIAL).toBe("C");
    expect(levelSlug("TOP_SECRET")).toBe("top_secret");
    expect(levelFromSlug("top_secret")).toBe("TOP_SECRET");
    expect(levelFromSlug("cosmic")).toBeNull();
    expect(isLevel("FOUO")).toBe(true);
    expect(isLevel("fouo")).toBe(false);
  });
});
