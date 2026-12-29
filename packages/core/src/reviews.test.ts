import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addReview, appendReviewNotes, listReviews, removeReview, setReviewNotes, updateReview } from "./reviews";

describe("after-action reviews", () => {
  it("adds a review for a period, with notes others can add to", () => {
    const doc = new Y.Doc();
    const r = addReview(doc, { title: "Night of the 24th", from: 1_000, to: 5_000, createdBy: "Amira" });
    setReviewNotes(doc, r.id, "What went well:");
    appendReviewNotes(doc, r.id, "Timeline\n- 00:00 something");
    expect(listReviews(doc)[0]).toMatchObject({ title: "Night of the 24th", notes: "What went well:\n\nTimeline\n- 00:00 something" });
  });

  it("refuses a period that ends before it starts, and removes reviews", () => {
    const doc = new Y.Doc();
    expect(() => addReview(doc, { title: "x", from: 5, to: 1, createdBy: "Amira" })).toThrow();
    const r = addReview(doc, { title: "x", from: 1, to: 5, createdBy: "Amira" });
    expect(updateReview(doc, r.id, { to: 0 })).toBeNull();
    expect(updateReview(doc, r.id, { title: "y" })?.title).toBe("y");
    expect(removeReview(doc, r.id)).toBe(true);
    expect(listReviews(doc)).toEqual([]);
  });
});
