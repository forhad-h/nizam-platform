import { describe, expect, it } from "vitest";
import { wargameLine } from "./analysis";

describe("wargame line", () => {
  it("says how a plan came out", () => {
    expect(wargameLine(null)).toBe("Add phases to wargame this plan.");
    expect(wargameLine({ runs: 2000, success: 0.45, onTime: 1, plannedEnd: 10, p50: 10, p90: 10, weakest: { id: "2", name: "Seize", failRate: 0.5 } })).toBe(
      "Works in 45% of 2,000 runs, on time in 100%. Weakest phase: Seize (fails in 50%).",
    );
  });
});
