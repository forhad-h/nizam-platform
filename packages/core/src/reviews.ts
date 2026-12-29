import * as Y from "yjs";
import { z } from "zod";
import { setSharedText } from "./coas";

/**
 * After-action reviews (Plan 16): written together in the room's map
 * document, like courses of action. Each covers a period that replay can show,
 * and its notes are shared text.
 */
export const REVIEWS_KEY = "reviews";
export const REVIEW_NOTES_KEY = "review-notes";

export const reviewSchema = z
  .object({
    id: z.string().min(1).max(64),
    title: z.string().max(160),
    /** The period under review, epoch ms. */
    from: z.number(),
    to: z.number(),
    createdBy: z.string(),
    createdById: z.string().optional(),
    createdAt: z.number(),
    updatedAt: z.number(),
  })
  .refine((r) => r.to >= r.from, "a review ends after it starts");
export type ReviewRecord = z.infer<typeof reviewSchema>;
export type Review = ReviewRecord & { notes: string };

const records = (doc: Y.Doc) => doc.getMap<unknown>(REVIEWS_KEY);
const notes = (doc: Y.Doc) => doc.getMap<Y.Text>(REVIEW_NOTES_KEY);

export function addReview(
  doc: Y.Doc,
  input: { title: string; from: number; to: number; createdBy: string; createdById?: string; id?: string },
  now = Date.now(),
): ReviewRecord {
  const review = reviewSchema.parse({
    id: input.id ?? globalThis.crypto.randomUUID(),
    title: input.title,
    from: input.from,
    to: input.to,
    createdBy: input.createdBy,
    ...(input.createdById ? { createdById: input.createdById } : {}),
    createdAt: now,
    updatedAt: now,
  });
  doc.transact(() => {
    records(doc).set(review.id, review);
    notes(doc).set(review.id, new Y.Text());
  });
  return review;
}

export function updateReview(doc: Y.Doc, id: string, patch: Partial<Pick<ReviewRecord, "title" | "from" | "to">>, now = Date.now()): ReviewRecord | null {
  const current = reviewSchema.safeParse(records(doc).get(id));
  if (!current.success) return null;
  const next = reviewSchema.safeParse({ ...current.data, ...patch, updatedAt: now });
  if (!next.success) return null;
  records(doc).set(id, next.data);
  return next.data;
}

export function setReviewNotes(doc: Y.Doc, id: string, text: string): void {
  setSharedText(doc, REVIEW_NOTES_KEY, id, text);
}

/** Adds text at the end of a review's notes, on a new line. */
export function appendReviewNotes(doc: Y.Doc, id: string, text: string): void {
  const t = notes(doc).get(id);
  const current = t instanceof Y.Text ? t.toString() : "";
  setReviewNotes(doc, id, current ? `${current.replace(/\s+$/, "")}\n\n${text}` : text);
}

export function removeReview(doc: Y.Doc, id: string): boolean {
  if (!records(doc).has(id)) return false;
  doc.transact(() => {
    records(doc).delete(id);
    notes(doc).delete(id);
  });
  return true;
}

/** Every valid review with its notes, newest period first; invalid entries are skipped. */
export function listReviews(doc: Y.Doc): Review[] {
  const out: Review[] = [];
  for (const value of records(doc).values()) {
    const parsed = reviewSchema.safeParse(value);
    if (!parsed.success) continue;
    const t = notes(doc).get(parsed.data.id);
    out.push({ ...parsed.data, notes: t instanceof Y.Text ? t.toString() : "" });
  }
  return out.sort((a, b) => b.from - a.from || a.id.localeCompare(b.id));
}
