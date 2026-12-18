import { describe, expect, it } from "vitest";
import { OPERATOR_COLORS, colorForId, peersFromAwareness, randomCallsign } from "./presence";

describe("presence", () => {
  it("derives a stable color from an id", () => {
    expect(colorForId("abc")).toBe(colorForId("abc"));
    expect(OPERATOR_COLORS).toContain(colorForId("xyz"));
  });

  it("makes callsigns like Falcon-42", () => {
    expect(randomCallsign(() => 0)).toBe("Falcon-10");
    expect(randomCallsign(() => 0.999)).toMatch(/^[A-Z][a-z]+-\d{2}$/);
  });

  it("lists valid peers and excludes ourselves", () => {
    const op = (id: string, name: string) => ({ id, name, color: "#4363d8" });
    const states = new Map<number, Record<string, unknown>>([
      [1, { operator: op("me", "Zulu-99"), cursor: [0, 0] }],
      [2, { operator: op("b", "Raven-22"), cursor: [120.1, 24.2] }],
      [3, { operator: op("c", "Condor-33") }],
      [4, { cursor: [1, 1] }], // no operator yet
      [5, { operator: { id: "d", name: "Bad", color: "blue" } }],
    ]);
    const peers = peersFromAwareness(states, 1);
    expect(peers.map((p) => p.operator.name)).toEqual(["Condor-33", "Raven-22"]);
    expect(peers[0]?.cursor).toBeNull();
    expect(peers[1]).toMatchObject({ clientId: 2, cursor: [120.1, 24.2], selection: null });
  });
});
