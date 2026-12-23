import { describe, expect, it } from "vitest";
import { canEditAnnotation, compartmentOf, isClearance, OUTSIDE_REGION, regionOf, roomFor, roomOfDocument } from "./access";

describe("access vocabulary", () => {
  it("places positions in regions, with the shared border going north", () => {
    expect(regionOf(25, 120)).toBe("strait-north");
    expect(regionOf(24, 120)).toBe("strait-north");
    expect(regionOf(23.99, 120)).toBe("strait-south");
    expect(regionOf(40, 120)).toBe(OUTSIDE_REGION);
    expect(regionOf(23, 130)).toBe(OUTSIDE_REGION);
  });

  it("knows the demo rooms and treats any other room as open", () => {
    expect(roomFor("sentinel")).toMatchObject({ classification: "CONFIDENTIAL", region: "strait-north", compartments: ["air"] });
    expect(roomFor("e2e-x1")).toEqual({ name: "e2e-x1", title: "e2e-x1", classification: "UNCLASSIFIED", region: "", compartments: [] });
    expect(roomOfDocument("map-harbor")).toBe("harbor");
  });

  it("recognises clearances and compartments", () => {
    expect(isClearance("SECRET")).toBe(true);
    expect(isClearance("CUI")).toBe(true);
    expect(isClearance("FOUO")).toBe(false);
    expect(isClearance("secret")).toBe(false);
    expect(compartmentOf("opensky")).toBe("air");
  });

  it("lets drawers change their own annotations and admins change anyone's", () => {
    const mine = { createdById: "me" };
    const theirs = { createdById: "them" };
    const legacy = {};
    const viewer = { read: true, draw: false, admin: false };
    const drawer = { read: true, draw: true, admin: false };
    const admin = { read: true, draw: true, admin: true };
    expect([mine, theirs, legacy].map((a) => canEditAnnotation(viewer, "me", a))).toEqual([false, false, false]);
    expect([mine, theirs, legacy].map((a) => canEditAnnotation(drawer, "me", a))).toEqual([true, false, false]);
    expect([mine, theirs, legacy].map((a) => canEditAnnotation(admin, "me", a))).toEqual([true, true, true]);
  });
});
