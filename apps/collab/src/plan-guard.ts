import { COA_SUMMARIES_KEY, COAS_KEY, type RoomAccess } from "@nizam/core";
import * as Y from "yjs";
import type { Author, DocSnapshot } from "./guard";

/**
 * Who may change which plan (Plan 11), enforced on the server like the
 * drawings are (see guard.ts):
 *
 * - A plan under review or approved is locked: changes to it, its summary or
 *   its deletion are put back. It opens again when it is withdrawn, rejected
 *   or reopened (decisions go through the API, not the document).
 * - A new plan is stamped with the operator's own id and name, whatever the
 *   client wrote; who wrote an existing plan can't be changed.
 * - Only the plan's author or a room admin may delete it.
 * - Any operator who may draw can otherwise edit a draft, as with a shared document.
 */
export type PlanCorrection =
  | { kind: "record"; id: string; offending: unknown; restore: unknown }
  | { kind: "summary"; id: string; offending: string | undefined; restore: string };

/** Statuses that lock a plan. */
export const LOCKED_STATUSES = new Set(["under_review", "approved"]);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const asRecord = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/**
 * The corrections a plan change needs. `locked` is asked only when the update
 * touches an existing plan, and gives the ids of plans under review or
 * approved; if it fails, every existing plan counts as locked (fails closed).
 */
export async function reviewPlans(
  diff: { before: DocSnapshot; after: DocSnapshot },
  author: Author,
  access: RoomAccess,
  locked: () => Promise<ReadonlySet<string>>,
): Promise<PlanCorrection[]> {
  const { before, after } = diff;
  const touched = new Set<string>();
  for (const id of new Set([...Object.keys(before.coas), ...Object.keys(after.coas)])) if (!same(before.coas[id], after.coas[id])) touched.add(id);
  for (const id of new Set([...Object.keys(before.summaries), ...Object.keys(after.summaries)])) if (before.summaries[id] !== after.summaries[id]) touched.add(id);
  if (touched.size === 0) return [];

  const existing = [...touched].filter((id) => before.coas[id] !== undefined);
  let lockedIds: ReadonlySet<string> = new Set();
  if (existing.length > 0) {
    try {
      lockedIds = await locked();
    } catch {
      lockedIds = new Set(existing);
    }
  }

  const corrections: PlanCorrection[] = [];
  const putBack = (id: string) => {
    if (!same(before.coas[id], after.coas[id])) corrections.push({ kind: "record", id, offending: after.coas[id], restore: before.coas[id] });
    if (before.summaries[id] !== after.summaries[id]) corrections.push({ kind: "summary", id, offending: after.summaries[id], restore: before.summaries[id] ?? "" });
  };
  for (const id of touched) {
    const was = asRecord(before.coas[id]);
    const now = asRecord(after.coas[id]);
    if (!was) {
      // A new plan (or a summary for one that doesn't exist yet): it's theirs.
      if (now && (now.createdById !== author.id || now.createdBy !== author.name)) {
        corrections.push({ kind: "record", id, offending: now, restore: { ...now, createdById: author.id, createdBy: author.name } });
      }
      continue;
    }
    if (lockedIds.has(id)) {
      putBack(id);
      continue;
    }
    if (!now) {
      // Deleted: only by who wrote it, or a room admin.
      if (!access.admin && was.createdById !== author.id) putBack(id);
      continue;
    }
    if (now.createdById !== was.createdById || now.createdBy !== was.createdBy) {
      corrections.push({ kind: "record", id, offending: now, restore: { ...now, createdById: was.createdById, createdBy: was.createdBy } });
    }
  }
  return corrections;
}

/** Puts plans back, skipping any that moved on since. Returns how many were applied. */
export function applyPlanCorrections(doc: Y.Doc, corrections: readonly PlanCorrection[], origin: unknown): number {
  const records = doc.getMap<unknown>(COAS_KEY);
  const summaries = doc.getMap<unknown>(COA_SUMMARIES_KEY);
  let applied = 0;
  doc.transact(() => {
    for (const c of corrections) {
      if (c.kind === "record") {
        if (!same(records.get(c.id), c.offending)) continue;
        if (c.restore === undefined) records.delete(c.id);
        else records.set(c.id, c.restore);
        applied += 1;
      } else {
        const current = summaries.get(c.id);
        const text = current instanceof Y.Text ? current.toString() : undefined;
        if (text !== c.offending) continue;
        if (current instanceof Y.Text) {
          current.delete(0, current.length);
          current.insert(0, c.restore);
        } else {
          summaries.set(c.id, new Y.Text(c.restore));
        }
        applied += 1;
      }
    }
  }, origin);
  return applied;
}
