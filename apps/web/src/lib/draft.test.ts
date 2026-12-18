import { describe, expect, it } from "vitest";
import { addVertex, canFinish, draftPreview, startDraft, undoVertex } from "./draft";

describe("draft", () => {
  it("ignores the duplicate click that comes with a double-click", () => {
    let d = startDraft("line");
    d = addVertex(d, [0, 0]);
    d = addVertex(d, [1, 1]);
    d = addVertex(d, [1, 1]);
    expect(d.vertices).toEqual([[0, 0], [1, 1]]);
    expect(canFinish(d)).toBe(true);
  });

  it("needs three distinct vertices for a polygon", () => {
    let d = startDraft("polygon");
    d = addVertex(d, [0, 0]);
    d = addVertex(d, [1, 0]);
    expect(canFinish(d)).toBe(false);
    d = addVertex(d, [0, 0]); // not a repeat of the *last* vertex, but not distinct
    expect(canFinish(d)).toBe(false);
    d = addVertex(d, [1, 1]);
    expect(canFinish(d)).toBe(true);
    expect(undoVertex(d).vertices).toHaveLength(3);
  });

  it("previews a closed ring for polygons and a rubber band to the pointer", () => {
    let d = startDraft("polygon");
    d = addVertex(d, [0, 0]);
    d = addVertex(d, [1, 0]);
    const preview = draftPreview(d, [1, 1]);
    const line = preview.features.find((f) => f.geometry.type === "LineString");
    expect(line?.geometry).toEqual({ type: "LineString", coordinates: [[0, 0], [1, 0], [1, 1], [0, 0]] });
    expect(preview.features.filter((f) => f.geometry.type === "Point")).toHaveLength(2);
    expect(draftPreview(null, [0, 0]).features).toEqual([]);
  });

  it("keeps a single vertex for points", () => {
    const d = addVertex(addVertex(startDraft("point"), [0, 0]), [2, 2]);
    expect(d.vertices).toEqual([[2, 2]]);
  });
});
