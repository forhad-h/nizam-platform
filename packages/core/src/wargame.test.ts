import { describe, expect, it } from "vitest";
import { quantile, seededRandom, wargame } from "./wargame";

const H = 3_600_000;

describe("wargaming a plan", () => {
  it("is certain and on time when nothing can go wrong", () => {
    const r = wargame({ id: "p", phases: [{ id: "1", name: "Move", start: 0, end: H }] });
    expect(r).toMatchObject({ success: 1, onTime: 1, p50: H, p90: H, weakest: null });
    expect(wargame({ id: "p", phases: [] })).toBeNull();
  });

  it("multiplies phase chances and finds the weakest phase", () => {
    const r = wargame(
      { id: "p", phases: [{ id: "1", name: "Cross", start: 0, end: H, chance: 0.9 }, { id: "2", name: "Seize", start: H, end: 2 * H, chance: 0.5 }] },
      20000,
    )!;
    expect(r.success).toBeCloseTo(0.45, 1);
    expect(r.weakest?.name).toBe("Seize");
    expect(r.weakest?.failRate).toBeCloseTo(0.5, 1);
  });

  it("pushes later phases back when an earlier one runs over", () => {
    const r = wargame({ id: "p", phases: [{ id: "1", name: "Cross", start: 0, end: H, slip: 1 }, { id: "2", name: "Seize", start: H, end: 2 * H }] }, 20000)!;
    expect(r.onTime).toBeLessThan(0.01);
    expect(r.p90).toBeGreaterThan(2 * H + 0.7 * H);
    expect(r.p90).toBeLessThanOrEqual(3 * H);
    // A phase running alongside, not after, is not pushed back.
    const parallel = wargame({ id: "p", phases: [{ id: "1", name: "A", start: 0, end: H, slip: 1 }, { id: "2", name: "B", start: 0, end: 3 * H }] }, 2000)!;
    expect(parallel.onTime).toBe(1);
  });

  it("gives everyone the same numbers for the same plan", () => {
    const plan = { id: "p", phases: [{ id: "1", name: "A", start: 0, end: H, chance: 0.7, slip: 0.5 }] };
    expect(wargame(plan)).toEqual(wargame(plan));
    const a = seededRandom(1);
    const b = seededRandom(1);
    expect([a(), a()]).toEqual([b(), b()]);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2);
  });
});
