import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addCoa, coaDigest, coaSpan, listCoas, planMoment, planStops, removeCoa, setCoaSummary, transitionFor, updateCoa } from "./coas";

describe("courses of action", () => {
  it("adds, edits and removes a plan with its summary", () => {
    const doc = new Y.Doc();
    const coa = addCoa(doc, { title: "Screen the strait", createdBy: "Bilal", createdById: "user-bilal" }, 1_000);
    setCoaSummary(doc, coa.id, "Two pairs on station.");
    updateCoa(doc, coa.id, { phases: [{ id: "p1", name: "Transit", start: 10, end: 20 }], annotationIds: ["a1"] }, 2_000);
    expect(listCoas(doc)).toEqual([
      expect.objectContaining({ title: "Screen the strait", summary: "Two pairs on station.", annotationIds: ["a1"], updatedAt: 2_000 }),
    ]);
    expect(removeCoa(doc, coa.id)).toBe(true);
    expect(listCoas(doc)).toEqual([]);
  });

  it("merges two people's edits to different parts of the summary", () => {
    const a = new Y.Doc();
    const coa = addCoa(a, { title: "Plan", createdBy: "Amira" });
    setCoaSummary(a, coa.id, "Hold the line. Watch the north.");
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    setCoaSummary(a, coa.id, "Hold the line firmly. Watch the north.");
    setCoaSummary(b, coa.id, "Hold the line. Watch the north and east.");
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(listCoas(a)[0]!.summary).toBe("Hold the line firmly. Watch the north and east.");
    expect(listCoas(b)[0]!.summary).toBe(listCoas(a)[0]!.summary);
  });

  it("digests content, not edit times", async () => {
    const doc = new Y.Doc();
    const coa = addCoa(doc, { title: "Plan", createdBy: "Amira" }, 1);
    const before = await coaDigest(listCoas(doc)[0]!);
    updateCoa(doc, coa.id, { title: "Plan" }, 99);
    expect(await coaDigest(listCoas(doc)[0]!)).toBe(before);
    setCoaSummary(doc, coa.id, "changed");
    expect(await coaDigest(listCoas(doc)[0]!)).not.toBe(before);
  });

  it("knows who may move a plan where, and its timeline span", () => {
    expect(transitionFor("draft", "under_review")?.needs).toBe("draw");
    expect(transitionFor("under_review", "approved")?.needs).toBe("admin");
    expect(transitionFor("draft", "approved")).toBeNull();
    expect(coaSpan({ phases: [{ id: "a", name: "", start: 5, end: 9 }, { id: "b", name: "", start: 2, end: 7 }] })).toEqual({ start: 2, end: 9 });
    expect(coaSpan({ phases: [] })).toBeNull();
  });
});

describe("stepping through a plan's timeline", () => {
  const h = 3_600_000;
  const plan = {
    annotationIds: ["staging", "route"],
    phases: [
      { id: "a", name: "Move", start: 0, end: 2 * h, annotationIds: ["route"] },
      { id: "b", name: "Hold", start: h, end: 3 * h, annotationIds: ["staging", "gone"] },
      { id: "c", name: "Return", start: 4 * h, end: 5 * h },
    ],
  };

  it("shows the drawings of the phases under way", () => {
    expect(planMoment(plan, 30 * 60_000).annotationIds).toEqual(["route"]);
    const both = planMoment(plan, 1.5 * h);
    expect(both.active.map((p) => p.name)).toEqual(["Move", "Hold"]);
    expect(both.annotationIds).toEqual(["route", "staging", "gone"]);
  });

  it("falls back to the plan's drawings when a phase names none, and shows nothing between phases", () => {
    expect(planMoment(plan, 4.5 * h).annotationIds).toEqual(["staging", "route"]);
    expect(planMoment(plan, 3.5 * h)).toEqual({ at: 3.5 * h, active: [], annotationIds: [] });
    // A phase ends at its end time.
    expect(planMoment(plan, 5 * h).active).toEqual([]);
  });

  it("leaves out drawings that were removed", () => {
    expect(planMoment(plan, 1.5 * h, new Set(["route", "staging"])).annotationIds).toEqual(["route", "staging"]);
  });

  it("stops at each phase's start, in order", () => {
    expect(planStops({ phases: [plan.phases[2]!, plan.phases[0]!, plan.phases[1]!] })).toEqual([0, h, 4 * h]);
  });
});
