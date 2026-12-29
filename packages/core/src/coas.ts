import { canonicalJson } from "bayt-al-hikma/audit";
import * as Y from "yjs";
import { z } from "zod";

/**
 * Courses of action (Plan 11): plans the team writes together in the room's
 * map document, linked to annotations on the map. The text and fields are a
 * CRDT like the drawings; the decision on each one (submitted, approved,
 * rejected) is recorded outside it, in Postgres, by the API.
 */
export const COAS_KEY = "coas";
/** Each COA's summary, as collaborative text keyed by COA id. */
export const COA_SUMMARIES_KEY = "coa-summaries";

export const phaseSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().max(120),
  /** Planned start and end, epoch ms. */
  start: z.number(),
  end: z.number(),
  /** For wargaming (Plan 12): the chance this phase achieves what it is for, 0 to 1 (unset means certain). */
  chance: z.number().min(0).max(1).optional(),
  /** For wargaming: how far it may run over, as a share of its planned length (0.5 = up to half as long again; unset means on time). */
  slip: z.number().min(0).max(3).optional(),
});
export type Phase = z.infer<typeof phaseSchema>;

export const coaSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().max(160),
  phases: z.array(phaseSchema).max(50),
  /** Annotations on the map this plan refers to. */
  annotationIds: z.array(z.string().max(64)).max(200),
  createdBy: z.string(),
  createdById: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type CoaRecord = z.infer<typeof coaSchema>;
export type Coa = CoaRecord & { summary: string };

export const COA_STATUSES = ["draft", "under_review", "approved", "rejected"] as const;
export type CoaStatus = (typeof COA_STATUSES)[number];

/** Who may move a COA from one status to another: drawers submit and withdraw; room admins decide. */
export const COA_TRANSITIONS: ReadonlyArray<{ from: CoaStatus; to: CoaStatus; needs: "draw" | "admin" }> = [
  { from: "draft", to: "under_review", needs: "draw" },
  { from: "under_review", to: "draft", needs: "draw" },
  { from: "under_review", to: "approved", needs: "admin" },
  { from: "under_review", to: "rejected", needs: "admin" },
  { from: "rejected", to: "draft", needs: "draw" },
  { from: "approved", to: "draft", needs: "admin" },
];

export function transitionFor(from: CoaStatus, to: CoaStatus) {
  return COA_TRANSITIONS.find((t) => t.from === from && t.to === to) ?? null;
}

const records = (doc: Y.Doc) => doc.getMap<unknown>(COAS_KEY);
const summaries = (doc: Y.Doc) => doc.getMap<Y.Text>(COA_SUMMARIES_KEY);

export function addCoa(doc: Y.Doc, input: { title: string; createdBy: string; createdById?: string; id?: string }, now = Date.now()): CoaRecord {
  const coa = coaSchema.parse({
    id: input.id ?? globalThis.crypto.randomUUID(),
    title: input.title,
    phases: [],
    annotationIds: [],
    createdBy: input.createdBy,
    ...(input.createdById ? { createdById: input.createdById } : {}),
    createdAt: now,
    updatedAt: now,
  });
  doc.transact(() => {
    records(doc).set(coa.id, coa);
    summaries(doc).set(coa.id, new Y.Text());
  });
  return coa;
}

export type CoaPatch = Partial<Pick<CoaRecord, "title" | "phases" | "annotationIds">>;

export function updateCoa(doc: Y.Doc, id: string, patch: CoaPatch, now = Date.now()): CoaRecord | null {
  const current = coaSchema.safeParse(records(doc).get(id));
  if (!current.success) return null;
  const next = coaSchema.parse({ ...current.data, ...patch, updatedAt: now });
  records(doc).set(id, next);
  return next;
}

/**
 * Replaces the shared text kept under `id` in the map `key` with `text`,
 * changing only the part that differs (common start and end kept), so two
 * people typing in different places both keep their words.
 */
export function setSharedText(doc: Y.Doc, key: string, id: string, text: string): void {
  const map = doc.getMap<Y.Text>(key);
  let ytext = map.get(id);
  doc.transact(() => {
    if (!(ytext instanceof Y.Text)) {
      ytext = new Y.Text();
      map.set(id, ytext);
    }
    const old = ytext.toString();
    if (old === text) return;
    let start = 0;
    while (start < old.length && start < text.length && old[start] === text[start]) start++;
    let end = 0;
    while (end < old.length - start && end < text.length - start && old[old.length - 1 - end] === text[text.length - 1 - end]) end++;
    if (old.length - start - end > 0) ytext.delete(start, old.length - start - end);
    if (text.length - start - end > 0) ytext.insert(start, text.slice(start, text.length - end));
  });
}

/** Replaces a COA's summary with `text` (see setSharedText). */
export function setCoaSummary(doc: Y.Doc, id: string, text: string): void {
  setSharedText(doc, COA_SUMMARIES_KEY, id, text);
}

export function removeCoa(doc: Y.Doc, id: string): boolean {
  if (!records(doc).has(id)) return false;
  doc.transact(() => {
    records(doc).delete(id);
    summaries(doc).delete(id);
  });
  return true;
}

/** Every valid COA with its summary, oldest first; invalid entries are skipped. */
export function listCoas(doc: Y.Doc): Coa[] {
  const out: Coa[] = [];
  for (const value of records(doc).values()) {
    const parsed = coaSchema.safeParse(value);
    if (!parsed.success) continue;
    const text = summaries(doc).get(parsed.data.id);
    out.push({ ...parsed.data, summary: text instanceof Y.Text ? text.toString() : "" });
  }
  return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** What a decision covers: the plan's content, without its edit times. */
export function coaContent(coa: Coa): Record<string, unknown> {
  return { id: coa.id, title: coa.title, summary: coa.summary, phases: coa.phases, annotationIds: coa.annotationIds };
}

/** A digest of a COA's content (hex SHA-256 of its canonical JSON), to tell whether it changed after a decision. */
export async function coaDigest(coa: Coa): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(coaContent(coa)));
  const hash = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The span a COA's phases cover, for the timeline; null with no phases. */
export function coaSpan(coa: Pick<CoaRecord, "phases">): { start: number; end: number } | null {
  if (coa.phases.length === 0) return null;
  return { start: Math.min(...coa.phases.map((p) => p.start)), end: Math.max(...coa.phases.map((p) => p.end)) };
}
