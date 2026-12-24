import { z } from "zod";

/** One row of the audit log as the API serves it (Plan 15). */
export const auditEntrySchema = z.object({
  seq: z.number(),
  at: z.number(),
  service: z.string(),
  actor: z.string(),
  action: z.string(),
  resource: z.string(),
  outcome: z.enum(["allowed", "denied", "error"]),
  detail: z.record(z.string(), z.unknown()).nullable(),
  hash: z.string(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;
export const auditPageSchema = z.object({ entries: z.array(auditEntrySchema) });

export const auditCheckSchema = z.union([
  z.object({ ok: z.literal(true), count: z.number() }),
  z.object({ ok: z.literal(false), seq: z.number(), reason: z.enum(["hash_mismatch", "broken_link", "genesis"]) }),
]);
export type AuditCheck = z.infer<typeof auditCheckSchema>;

const ACTIONS: Record<string, string> = {
  "map.open": "opened map",
  "map.renew": "renewed access to map",
  "map.change": "changed map",
};

/** The action in words: "opened map", or the API route as is ("GET /api/tracks"). */
export function describeAction(action: string): string {
  return ACTIONS[action] ?? action;
}

/** A detail object in one short line: "reason: region · status: 403". */
export function describeDetail(detail: Record<string, unknown> | null): string {
  if (!detail) return "";
  return Object.entries(detail)
    .map(([k, v]) => `${k.replace(/([A-Z])/g, " $1").toLowerCase()}: ${Array.isArray(v) ? v.join(", ") || "none" : typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}`)
    .join(" · ");
}

/** What a chain check means, for the screen. */
export function describeCheck(check: AuditCheck): string {
  if (check.ok) return `Chain intact: all ${check.count} entries check out.`;
  const why = {
    hash_mismatch: "its content was changed after it was written",
    broken_link: "an entry before it was removed, inserted or reordered",
    genesis: "the first entry is not the start of a chain",
  }[check.reason];
  return `Chain broken at entry ${check.seq}: ${why}.`;
}
