import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addCriterion, addStarterCriteria, listCriteria, listScores, planScores, removeCriterion, setScore, updateCriterion } from "./analysis";

describe("plan scoring", () => {
  it("weighs scores into a percentage and ranks plans", () => {
    const doc = new Y.Doc();
    const mission = addCriterion(doc, { name: "Mission", weight: 5 }, 1);
    const risk = addCriterion(doc, { name: "Risk", weight: 1 }, 2);
    setScore(doc, "a", mission.id, 5, "Amira");
    setScore(doc, "a", risk.id, 1, "Amira");
    setScore(doc, "b", mission.id, 3, "Amira");
    setScore(doc, "b", risk.id, 5, "Amira");
    const rows = planScores([{ id: "a" }, { id: "b" }, { id: "c" }], listCriteria(doc), listScores(doc));
    expect(rows).toEqual([
      { coaId: "a", percent: 87, scored: 2, rank: 1 },
      { coaId: "b", percent: 67, scored: 2, rank: 2 },
      { coaId: "c", percent: null, scored: 0, rank: null },
    ]);
  });

  it("keeps weights in range, clears scores and drops a removed criterion's scores", () => {
    const doc = new Y.Doc();
    const [first] = addStarterCriteria(doc);
    expect(listCriteria(doc).map((c) => c.name)[0]).toBe("Achieves the mission");
    expect(updateCriterion(doc, first!.id, { weight: 9 })).toBeNull();
    expect(updateCriterion(doc, first!.id, { weight: 2 })?.weight).toBe(2);
    expect(() => setScore(doc, "a", first!.id, 6, "x")).toThrow();
    setScore(doc, "a", first!.id, 4, "x");
    setScore(doc, "a", first!.id, null, "x");
    expect(listScores(doc)).toEqual({});
    setScore(doc, "a", first!.id, 4, "x");
    removeCriterion(doc, first!.id);
    expect(listScores(doc)).toEqual({});
    expect(listCriteria(doc)).toHaveLength(4);
  });
});
