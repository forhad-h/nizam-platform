import { describe, expect, it } from "vitest";
import { accessLabel, classificationLabel, panelsFor, regionLabel, roleLabel } from "./access";

const viewer = { read: true, draw: false, admin: false };
const operator = { read: true, draw: true, admin: false };
const supervisor = { read: true, draw: true, admin: true };

describe("role-based composition", () => {
  it("shows each operator only the panels their access calls for", () => {
    expect(panelsFor({ access: viewer, scope: ["strait-north:air"] })).toEqual(["operators", "alerts", "annotations", "coas", "compare", "reviews", "air"]);
    expect(panelsFor({ access: operator, scope: [] })).toEqual(["operators", "draw", "annotations", "coas", "compare", "reviews"]);
    expect(panelsFor({ access: supervisor, scope: ["outside:air"] })).toEqual(["operators", "alerts", "draw", "annotations", "coas", "compare", "reviews", "supervision", "air"]);
    // Earthquakes are open information: a hazards panel wherever the operator covers a region.
    expect(panelsFor({ access: viewer, scope: ["strait-north:public"] })).toEqual(["operators", "alerts", "annotations", "coas", "compare", "reviews", "hazards"]);
    // Maritime alone doesn't make an air picture.
    expect(panelsFor({ access: operator, scope: ["strait-south:maritime"] })).not.toContain("air");
  });

  it("labels roles, access, regions and classifications", () => {
    expect(roleLabel(["default-roles-nizam", "operator", "supervisor"])).toBe("Supervisor");
    expect(roleLabel(["viewer"])).toBe("Viewer");
    expect(roleLabel([])).toBe("No role");
    expect([viewer, operator, supervisor].map(accessLabel)).toEqual(["Read only", "Drawing", "Supervising"]);
    expect(regionLabel("*")).toBe("All regions");
    expect(regionLabel("strait-north")).toBe("Strait north");
    expect(classificationLabel("TOP_SECRET")).toBe("TOP SECRET");
    expect(classificationLabel("COSMIC")).toBe("UNKNOWN");
  });
});
