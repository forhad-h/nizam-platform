import { describe, expect, it } from "vitest";
import { drawableLevels, relabelOptions, roomLevel } from "./layers";

const draw = { read: true, draw: true, admin: false };
const read = { read: true, draw: false, admin: false };
const layer = (level: "FOUO" | "CONFIDENTIAL" | "SECRET" | "TOP_SECRET", access = draw) => ({
  level,
  document: `map-default.${level.toLowerCase()}`,
  access,
});

describe("classified layers", () => {
  it("offers the room's levels and the layers the operator may draw in", () => {
    expect(drawableLevels("UNCLASSIFIED", draw, [layer("FOUO"), layer("CONFIDENTIAL"), layer("SECRET")])).toEqual([
      "UNCLASSIFIED",
      "FOUO",
      "CONFIDENTIAL",
      "SECRET",
    ]);
    expect(drawableLevels("CONFIDENTIAL", draw, [])).toEqual(["UNCLASSIFIED", "FOUO", "CONFIDENTIAL"]);
    // A viewer draws nowhere; a layer they may only read adds nothing.
    expect(drawableLevels("UNCLASSIFIED", read, [layer("SECRET", read)])).toEqual([]);
  });

  it("lets annotations in the room's document move between its levels only", () => {
    expect(relabelOptions("CONFIDENTIAL", null)).toEqual(["UNCLASSIFIED", "FOUO", "CONFIDENTIAL"]);
    expect(relabelOptions("UNCLASSIFIED", "SECRET")).toEqual(["SECRET"]);
    expect(roomLevel("SECRET")).toBe("SECRET");
    expect(roomLevel(undefined)).toBe("UNCLASSIFIED");
  });
});
