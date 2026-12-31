import { describe, expect, it } from "vitest";
import { apiErrorMessage, apiErrorOf } from "./apiErrors";

describe("API error messages", () => {
  it("names what is down on a 503", () => {
    expect(apiErrorMessage(503, "database unavailable")).toMatch(/database is unavailable/);
    expect(apiErrorMessage(503, "authorization service unavailable")).toMatch(/Access checks are unavailable/);
    expect(apiErrorMessage(503, null)).toMatch(/comes back by itself/);
  });
  it("keeps other errors as they were", () => {
    expect(apiErrorMessage(404, null, "Replay is switched off on this server.")).toBe("Replay is switched off on this server.");
    expect(apiErrorMessage(500, null)).toBe("The API answered 500.");
  });
  it("reads a response's body", async () => {
    const res = new Response(JSON.stringify({ error: "database unavailable" }), { status: 503 });
    expect(await apiErrorOf(res)).toMatch(/database is unavailable/);
  });
});
