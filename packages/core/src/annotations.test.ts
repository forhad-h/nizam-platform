import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  addAnnotation,
  annotationsToFeatureCollection,
  displayPath,
  getAnnotationsMap,
  listAnnotations,
  normalizeRing,
  removeAnnotation,
  updateAnnotation,
} from "./annotations";

const base = { color: "#e6194b", createdBy: "Falcon-11" };

/** Wires two docs together the way the Hocuspocus server would. */
function connect(a: Y.Doc, b: Y.Doc) {
  a.on("update", (u: Uint8Array, origin: unknown) => origin !== "remote" && Y.applyUpdate(b, u, "remote"));
  b.on("update", (u: Uint8Array, origin: unknown) => origin !== "remote" && Y.applyUpdate(a, u, "remote"));
}

describe("annotations", () => {
  it("adds, updates and removes an annotation", () => {
    const doc = new Y.Doc();
    const a = addAnnotation(doc, { ...base, kind: "point", coordinates: [[120.5, 24.1]], label: "OP North" }, 1000);
    expect(listAnnotations(doc)).toEqual([a]);

    const updated = updateAnnotation(doc, a.id, { label: "OP North (confirmed)" }, 2000);
    expect(updated?.label).toBe("OP North (confirmed)");
    expect(updated?.createdAt).toBe(1000);
    expect(updated?.updatedAt).toBe(2000);

    expect(removeAnnotation(doc, a.id)).toBe(true);
    expect(removeAnnotation(doc, a.id)).toBe(false);
    expect(listAnnotations(doc)).toEqual([]);
  });

  it("rejects invalid geometry", () => {
    const doc = new Y.Doc();
    expect(() => addAnnotation(doc, { ...base, kind: "line", coordinates: [[0, 0]] })).toThrow();
    expect(() => addAnnotation(doc, { ...base, kind: "point", coordinates: [[200, 0]] })).toThrow();
    expect(() =>
      addAnnotation(doc, { ...base, kind: "polygon", coordinates: [[0, 0], [1, 1], [0, 0]] }),
    ).toThrow();
    expect(() => addAnnotation(doc, { ...base, color: "red", kind: "point", coordinates: [[0, 0]] })).toThrow();
    expect(getAnnotationsMap(doc).size).toBe(0);
  });

  it("stores polygons as open rings and closes them for GeoJSON", () => {
    const doc = new Y.Doc();
    const ring: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 0]];
    expect(normalizeRing(ring)).toHaveLength(3);
    const poly = addAnnotation(doc, { ...base, kind: "polygon", coordinates: ring });
    expect(poly.coordinates).toHaveLength(3);
    const fc = annotationsToFeatureCollection([poly]);
    expect(fc.features[0]?.geometry).toEqual({
      type: "Polygon",
      coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]],
    });
  });

  it("skips malformed entries written by other clients", () => {
    const doc = new Y.Doc();
    getAnnotationsMap(doc).set("bad", { kind: "point", coordinates: "nope" });
    addAnnotation(doc, { ...base, kind: "point", coordinates: [[1, 1]] });
    expect(listAnnotations(doc)).toHaveLength(1);
    expect(updateAnnotation(doc, "bad", { label: "x" })).toBeNull();
  });

  it("merges concurrent edits from two operators", () => {
    const alpha = new Y.Doc();
    const bravo = new Y.Doc();

    // Both work offline, then sync.
    const a = addAnnotation(alpha, { ...base, kind: "point", coordinates: [[120, 24]] }, 1);
    const b = addAnnotation(bravo, { ...base, createdBy: "Raven-22", kind: "line", coordinates: [[120, 24], [121, 25]] }, 2);
    Y.applyUpdate(bravo, Y.encodeStateAsUpdate(alpha));
    Y.applyUpdate(alpha, Y.encodeStateAsUpdate(bravo));

    expect(listAnnotations(alpha).map((x) => x.id)).toEqual([a.id, b.id]);
    expect(listAnnotations(bravo)).toEqual(listAnnotations(alpha));
  });

  it("propagates live edits and deletions", () => {
    const alpha = new Y.Doc();
    const bravo = new Y.Doc();
    connect(alpha, bravo);
    const a = addAnnotation(alpha, { ...base, kind: "polygon", coordinates: [[0, 0], [1, 0], [1, 1]] });
    expect(listAnnotations(bravo)).toHaveLength(1);
    updateAnnotation(bravo, a.id, { color: "#3cb44b" });
    expect(listAnnotations(alpha)[0]?.color).toBe("#3cb44b");
    removeAnnotation(alpha, a.id);
    expect(listAnnotations(bravo)).toHaveLength(0);
  });
});

describe("drawing across the date line", () => {
  it("draws a stored shape the short way round", () => {
    expect(displayPath([[179, 10], [-179, 10], [-179, 12], [179, 12]])).toEqual([[179, 10], [181, 10], [181, 12], [179, 12]]);
    expect(displayPath([[10, 0], [20, 0]])).toEqual([[10, 0], [20, 0]]);
  });
});
