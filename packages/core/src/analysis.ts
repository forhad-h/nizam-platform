import * as Y from "yjs";
import { z } from "zod";
import type { Coa } from "./coas";

/**
 * Side-by-side scoring of courses of action (Plan 12). The room agrees a set
 * of weighted criteria, and each plan gets a score of 1 to 5 against each one.
 * Both live in the room's map document like the plans, so the team scores
 * together and everyone sees the same table.
 */
export const CRITERIA_KEY = "coa-criteria";
export const SCORES_KEY = "coa-scores";

export const MAX_SCORE = 5;
export const MAX_WEIGHT = 5;

export const criterionSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().max(120),
  /** How much it counts, 1 (a little) to 5 (most). */
  weight: z.number().int().min(1).max(MAX_WEIGHT),
  createdAt: z.number(),
});
export type Criterion = z.infer<typeof criterionSchema>;

export const scoreSchema = z.object({
  score: z.number().int().min(1).max(MAX_SCORE),
  by: z.string(),
  at: z.number(),
});
export type Score = z.infer<typeof scoreSchema>;

/** The criteria staffs usually weigh plans by, for a room starting out. */
export const STARTER_CRITERIA: ReadonlyArray<{ name: string; weight: number }> = [
  { name: "Achieves the mission", weight: 5 },
  { name: "Risk to our people", weight: 4 },
  { name: "Speed", weight: 3 },
  { name: "Resources needed", weight: 2 },
  { name: "Flexibility if things change", weight: 2 },
];

const criteria = (doc: Y.Doc) => doc.getMap<unknown>(CRITERIA_KEY);
const scores = (doc: Y.Doc) => doc.getMap<unknown>(SCORES_KEY);
const scoreKey = (coaId: string, criterionId: string) => `${coaId}|${criterionId}`;

export function addCriterion(doc: Y.Doc, input: { name: string; weight?: number; id?: string }, now = Date.now()): Criterion {
  const c = criterionSchema.parse({ id: input.id ?? globalThis.crypto.randomUUID(), name: input.name, weight: input.weight ?? 3, createdAt: now });
  criteria(doc).set(c.id, c);
  return c;
}

/** Adds the starter criteria, each a millisecond apart so they keep their order. */
export function addStarterCriteria(doc: Y.Doc, now = Date.now()): Criterion[] {
  const out: Criterion[] = [];
  doc.transact(() => STARTER_CRITERIA.forEach((c, i) => out.push(addCriterion(doc, c, now + i))));
  return out;
}

export function updateCriterion(doc: Y.Doc, id: string, patch: Partial<Pick<Criterion, "name" | "weight">>): Criterion | null {
  const current = criterionSchema.safeParse(criteria(doc).get(id));
  if (!current.success) return null;
  const next = criterionSchema.safeParse({ ...current.data, ...patch });
  if (!next.success) return null;
  criteria(doc).set(id, next.data);
  return next.data;
}

/** Removes a criterion and every score given against it. */
export function removeCriterion(doc: Y.Doc, id: string): boolean {
  if (!criteria(doc).has(id)) return false;
  doc.transact(() => {
    criteria(doc).delete(id);
    for (const key of [...scores(doc).keys()]) if (key.endsWith(`|${id}`)) scores(doc).delete(key);
  });
  return true;
}

/** Valid criteria, in the order they were added. */
export function listCriteria(doc: Y.Doc): Criterion[] {
  const out: Criterion[] = [];
  for (const v of criteria(doc).values()) {
    const p = criterionSchema.safeParse(v);
    if (p.success) out.push(p.data);
  }
  return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** Scores a plan against a criterion (1 to 5), or clears the score with null. */
export function setScore(doc: Y.Doc, coaId: string, criterionId: string, score: number | null, by: string, now = Date.now()): void {
  const key = scoreKey(coaId, criterionId);
  if (score === null) {
    scores(doc).delete(key);
    return;
  }
  scores(doc).set(key, scoreSchema.parse({ score, by, at: now }));
}

/** Every valid score, by plan id then criterion id. */
export function listScores(doc: Y.Doc): Record<string, Record<string, Score>> {
  const out: Record<string, Record<string, Score>> = {};
  for (const [key, v] of scores(doc).entries()) {
    const bar = key.lastIndexOf("|");
    const p = scoreSchema.safeParse(v);
    if (bar <= 0 || !p.success) continue;
    const coaId = key.slice(0, bar);
    (out[coaId] ??= {})[key.slice(bar + 1)] = p.data;
  }
  return out;
}

export interface PlanScore {
  coaId: string;
  /** Weighted score as a percentage of the best possible, over the criteria it was scored on; null when none. */
  percent: number | null;
  /** How many criteria it was scored on, of all of them. */
  scored: number;
  /** 1 for the best; plans with equal scores share a rank; unscored plans have none. */
  rank: number | null;
}

/** Weighted totals for each plan, in the plans' order. */
export function planScores(coas: ReadonlyArray<Pick<Coa, "id">>, criteriaList: ReadonlyArray<Criterion>, all: Record<string, Record<string, Score>>): PlanScore[] {
  const rows = coas.map((coa) => {
    let got = 0;
    let best = 0;
    let scored = 0;
    for (const c of criteriaList) {
      const s = all[coa.id]?.[c.id];
      if (!s) continue;
      scored++;
      got += s.score * c.weight;
      best += MAX_SCORE * c.weight;
    }
    return { coaId: coa.id, percent: best > 0 ? Math.round((got / best) * 100) : null, scored };
  });
  const percents = rows.flatMap((r) => (r.percent === null ? [] : [r.percent]));
  return rows.map((r) => ({ ...r, rank: r.percent === null ? null : 1 + percents.filter((p) => p > (r.percent ?? 0)).length }));
}
