import { describe, expect, it } from "vitest";
import { canEditAnnotation, compartmentOf, isClearance, labelRange, mapDocumentName, OUTSIDE_REGION, parseMapDocument, regionOf, roomFor, roomForDocument, roomOfDocument } from "./access";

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

  it("names classified layers of a room after their level", () => {
    expect(mapDocumentName("default")).toBe("map-default");
    expect(mapDocumentName("default", "TOP_SECRET")).toBe("map-default.top_secret");
    expect(parseMapDocument("map-default.secret")).toEqual({ room: "default", layer: "SECRET" });
    expect(parseMapDocument("map-harbor")).toEqual({ room: "harbor", layer: null });
    expect(parseMapDocument("map-x.cosmic")).toEqual({ room: "x.cosmic", layer: null });
    expect(roomOfDocument("map-sentinel.secret")).toBe("sentinel");
  });

  it("classifies a layer at its level and limits the labels each document may hold", () => {
    expect(roomForDocument({ room: "sentinel", layer: "SECRET" })).toMatchObject({ name: "sentinel", classification: "SECRET", region: "strait-north" });
    expect(roomForDocument({ room: "harbor", layer: null }).classification).toBe("SECRET");
    expect(labelRange({ room: "sentinel", layer: null })).toEqual({ min: "UNCLASSIFIED", max: "CONFIDENTIAL" });
    expect(labelRange({ room: "default", layer: "SECRET" })).toEqual({ min: "SECRET", max: "SECRET" });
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
