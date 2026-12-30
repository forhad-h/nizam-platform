import { describe, expect, it } from "vitest";
import { auditLogLine, shipLogs } from "./log-shipping";

describe("log shipping", () => {
  it("sends nothing unless the Collector is configured", () => {
    expect(shipLogs("nizam-api", {})).toBeNull();
  });

  it("sends audit entries as OTLP log records, refusals as warnings", async () => {
    const bodies: unknown[] = [];
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    const logs = shipLogs("nizam-api", { OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector.test:4318" }, { fetchImpl, flushMs: 10 })!;
    logs.audit({ at: 1_700_000_000_000, service: "api", actor: "dana", action: "GET /api/audit", resource: "audit_log", outcome: "denied" });
    await logs.close();
    const text = JSON.stringify(bodies);
    expect(text).toContain("nizam-api");
    expect(text).toContain("dana GET /api/audit audit_log: denied");
    expect(text).toContain("WARN");
    expect(logs.stats().sent).toBe(1);
    expect(JSON.parse(auditLogLine({ at: 1, service: "collab", actor: "a", action: "map.open", resource: "map-x", outcome: "allowed" }))).toMatchObject({
      level: 30,
      event: "audit",
      outcome: "allowed",
    });
  });
});
