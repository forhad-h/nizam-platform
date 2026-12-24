import { describe, expect, it } from "vitest";
import { auditPageSchema, describeAction, describeCheck, describeDetail } from "./audit";

describe("audit log screen helpers", () => {
  it("reads the API's page of entries", () => {
    const page = auditPageSchema.parse({
      entries: [{ seq: 3, at: 1, service: "collab", actor: "amira", action: "map.open", resource: "map-default", outcome: "allowed", detail: { access: "admin" }, prevHash: "a", hash: "b" }],
    });
    expect(page.entries[0]!.actor).toBe("amira");
  });

  it("says actions and details in words", () => {
    expect(describeAction("map.open")).toBe("opened map");
    expect(describeAction("GET /api/tracks")).toBe("GET /api/tracks");
    expect(describeDetail({ changesPutBack: 2, scope: ["strait-north:air"], status: 200 })).toBe("changes put back: 2 · scope: strait-north:air · status: 200");
    expect(describeDetail({ scope: [] })).toBe("scope: none");
    expect(describeDetail(null)).toBe("");
  });

  it("explains a chain check", () => {
    expect(describeCheck({ ok: true, count: 12 })).toBe("Chain intact: all 12 entries check out.");
    expect(describeCheck({ ok: false, seq: 7, reason: "hash_mismatch" })).toBe("Chain broken at entry 7: its content was changed after it was written.");
  });
});
