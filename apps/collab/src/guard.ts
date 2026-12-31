import { ANNOTATIONS_KEY, canEditAnnotation, COA_SUMMARIES_KEY, COAS_KEY, dominates, isLevel, type Level, type RoomAccess } from "@nizam/core";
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

/** The security labels annotations in this document may carry (see labelRange in @nizam/core). */
export interface LabelRange {
  min: Level;
  max: Level;
}

const annotations = (doc: Y.Doc) => doc.getMap<unknown>(ANNOTATIONS_KEY);
const asRecord = (v: unknown): Value => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const ownerOf = (v: Value) => (typeof v?.createdById === "string" ? v.createdById : undefined);
/** An annotation's label as written, or undefined when it has none (or an unknown one). */
const labelOf = (v: Value): Level | undefined => (isLevel(v?.classification) ? v.classification : undefined);
/** A label above the document's own level: everyone who can open the document would read it. */
const tooHigh = (v: Value, range: LabelRange) => {
  const l = labelOf(v);
  return v?.classification !== undefined && (l === undefined || !dominates(range.max, l));
};
/** The label it should carry here: below the floor (in a layer) it is raised; missing, it gets the document's level. */
const settledLabel = (v: Value, range: LabelRange): Level => {
  const l = labelOf(v);
  return l && dominates(l, range.min) ? l : l ? range.min : range.max;
};

/**
 * The corrections needed if `update` is applied to `doc` by an operator with
 * `access`. Empty when everything in it is allowed.
 *
 * - Annotations that weren't theirs (and they aren't a room admin): any change
 *   or deletion is put back.
 * - New annotations: stamped with the operator's own id and name, whatever
 *   the client wrote.
 * - Their own annotations: free to change, but not to hand to someone else.
 * - Security labels (Plan 06): a new annotation labelled above the document's
 *   level is removed, and a change that raises a label above it is put back,
 *   since everyone who can open the document would read it. New annotations
 *   without a label get the document's level; in a layer, lower labels are
 *   raised to the layer's.
 */
export function reviewUpdate(doc: Y.Doc, update: Uint8Array, author: Author, access: RoomAccess, range: LabelRange): Correction[] {
  return reviewAnnotations(diffUpdate(doc, update), author, access, range);
}

/** The parts of a map document the server checks, as plain values. */
export interface DocSnapshot {
  annotations: Record<string, unknown>;
  coas: Record<string, unknown>;
  /** Each plan's summary text. */
  summaries: Record<string, string>;
}

/** What the document holds before and after `update`, worked out on a scratch copy (the document itself is untouched). */
export function diffUpdate(doc: Y.Doc, update: Uint8Array): { before: DocSnapshot; after: DocSnapshot } {
  const scratch = new Y.Doc({ gc: false });
  Y.applyUpdate(scratch, Y.encodeStateAsUpdate(doc));
  const snap = (): DocSnapshot => ({
    annotations: annotations(scratch).toJSON() as Record<string, unknown>,
    coas: scratch.getMap<unknown>(COAS_KEY).toJSON() as Record<string, unknown>,
    summaries: Object.fromEntries([...scratch.getMap<unknown>(COA_SUMMARIES_KEY).entries()].map(([id, t]) => [id, t instanceof Y.Text ? t.toString() : ""])),
  });
  const before = snap();
  Y.applyUpdate(scratch, update);
  const after = snap();
  scratch.destroy();
  return { before, after };
}

/** The annotation part of reviewUpdate, on a diff already worked out. */
export function reviewAnnotations(diff: { before: DocSnapshot; after: DocSnapshot }, author: Author, access: RoomAccess, range: LabelRange): Correction[] {
  const before = diff.before.annotations;
  const after = diff.after.annotations;

  const corrections: Correction[] = [];
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const was = asRecord(before[id]);
    const now = asRecord(after[id]);
    if (same(was, now)) continue;

    if (was === undefined) {
      if (!now) continue;
      // Above this document's level: it can't stay here.
      if (tooHigh(now, range)) {
        corrections.push({ id, offending: now, restore: undefined });
        continue;
      }
      // A new annotation: it's theirs, whatever it says, at a label that fits here.
      const classification = settledLabel(now, range);
      if (now.createdById !== author.id || now.createdBy !== author.name || now.classification !== classification) {
        corrections.push({ id, offending: now, restore: { ...now, createdById: author.id, createdBy: author.name, classification } });
      }
      continue;
    }
    if (!canEditAnnotation(access, author.id, { createdById: ownerOf(was) }) || tooHigh(now, range)) {
      corrections.push({ id, offending: now, restore: was });
      continue;
    }
    // Their own (or they're an admin): keep who drew it, and a label that fits here.
    if (now) {
      const keep = { createdById: was.createdById, createdBy: was.createdBy };
      const classification = labelOf(now) ? settledLabel(now, range) : labelOf(was);
      if (ownerOf(now) !== ownerOf(was) || now.createdBy !== was.createdBy || now.classification !== classification) {
        const restore: Record<string, unknown> = { ...now, ...keep, classification };
        if (classification === undefined) delete restore.classification;
        corrections.push({ id, offending: now, restore });
      }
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
