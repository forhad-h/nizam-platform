import { describe, expect, it } from "vitest";
import { startOf, step } from "./useReplay";

describe("replay timing", () => {
  const span = { from: 1_000_000, to: 4_000_000 };
  it("starts ten minutes before the end, or at the start of a short record", () => {
    expect(startOf(span)).toBe(4_000_000 - 600_000);
    expect(startOf({ from: 3_900_000, to: 4_000_000 })).toBe(3_900_000);
  });
  it("plays at speed and stops at the end", () => {
    expect(step(2_000_000, span, 10, 1_000)).toBe(2_010_000);
    expect(step(3_999_000, span, 60, 1_000)).toBe(4_000_000);
  });
});
