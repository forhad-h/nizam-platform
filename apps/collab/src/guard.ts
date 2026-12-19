import { ANNOTATIONS_KEY, canEditAnnotation, type RoomAccess } from "@nizam/core";
import * as Y from "yjs";

/**
 * Who may change which annotation, enforced on the server.
 *
 * A Yjs update can't be partly refused, so the server works out what an
 * incoming update would do to the map's annotations before applying it
 * (`reviewUpdate`, on a scratch copy of the document), lets it apply, and then
 * undoes the parts the operator wasn't allowed to make (`applyCorrections`).
 * The operator's own map snaps back to the allowed state, like any other
 * remote edit.
 */

type Value = Record<string, unknown> | undefined;

export interface Correction {
  id: string;
  /** What the offending update left there (undefined if it deleted it). Only corrected if it's still there. */
  offending: Value;
  /** What to put back: the previous value, a re-stamped new one, or undefined to delete. */
  restore: Value;
}

export interface Author {
  /** Operator id (Operator.id, from the token's sub). */
  id: string;
  name: string;
}

const annotations = (doc: Y.Doc) => doc.getMap<unknown>(ANNOTATIONS_KEY);
const asRecord = (v: unknown): Value => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const ownerOf = (v: Value) => (typeof v?.createdById === "string" ? v.createdById : undefined);

/**
 * The corrections needed if `update` is applied to `doc` by an operator with
 * `access`. Empty when everything in it is allowed.
 *
 * - Annotations that weren't theirs (and they aren't a room admin): any change
 *   or deletion is put back.
 * - New annotations: stamped with the operator's own id and name, whatever
 *   the client wrote.
 * - Their own annotations: free to change, but not to hand to someone else.
 */
export function reviewUpdate(doc: Y.Doc, update: Uint8Array, author: Author, access: RoomAccess): Correction[] {
  const scratch = new Y.Doc({ gc: false });
  Y.applyUpdate(scratch, Y.encodeStateAsUpdate(doc));
  const before = annotations(scratch).toJSON() as Record<string, unknown>;
  Y.applyUpdate(scratch, update);
  const after = annotations(scratch).toJSON() as Record<string, unknown>;
  scratch.destroy();

  const corrections: Correction[] = [];
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const was = asRecord(before[id]);
    const now = asRecord(after[id]);
    if (same(was, now)) continue;

    if (was === undefined) {
      // A new annotation: it's theirs, whatever it says.
      if (now && (now.createdById !== author.id || now.createdBy !== author.name)) {
        corrections.push({ id, offending: now, restore: { ...now, createdById: author.id, createdBy: author.name } });
      }
      continue;
    }
    if (!canEditAnnotation(access, author.id, { createdById: ownerOf(was) })) {
      corrections.push({ id, offending: now, restore: was });
      continue;
    }
    // Their own (or they're an admin): keep who drew it.
    if (now && (ownerOf(now) !== ownerOf(was) || now.createdBy !== was.createdBy)) {
      corrections.push({ id, offending: now, restore: { ...now, createdById: was.createdById, createdBy: was.createdBy } });
    }
  }
  return corrections;
}

/**
 * Puts things back, in one transaction. Skips any annotation that has moved on
 * since (someone else changed it in between), so a correction never
 * overwrites a later, allowed edit. Returns how many were applied.
 */
export function applyCorrections(doc: Y.Doc, corrections: readonly Correction[], origin: unknown): number {
  let applied = 0;
  const map = annotations(doc);
  doc.transact(() => {
    for (const c of corrections) {
      if (!same(asRecord(map.get(c.id)), c.offending)) continue;
      if (c.restore === undefined) map.delete(c.id);
      else map.set(c.id, c.restore);
      applied += 1;
    }
  }, origin);
  return applied;
}
