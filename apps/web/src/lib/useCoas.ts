"use client";

import { COA_STATUSES, COAS_KEY, COA_SUMMARIES_KEY, coaDigest, listCoas, type Coa, type CoaStatus } from "@nizam/core";
import { useCallback, useEffect, useState } from "react";
import type * as Y from "yjs";
import { z } from "zod";
import { apiUrl } from "./config";
import { apiErrorOf } from "./apiErrors";

const decisionSchema = z.object({
  seq: z.number(),
  coaId: z.string(),
  status: z.enum(COA_STATUSES),
  actor: z.string(),
  actorId: z.string(),
  at: z.number(),
  note: z.string(),
  digest: z.string(),
});
export type CoaDecisionInfo = z.infer<typeof decisionSchema>;
const decisionsSchema = z.object({ decisions: z.record(z.string(), decisionSchema) });

export interface Coas {
  coas: Coa[];
  /** The latest decision on each plan; plans never decided on are drafts. */
  decisions: Record<string, CoaDecisionInfo>;
  statusOf(id: string): CoaStatus;
  /** Whether an approved or submitted plan was edited after the decision. */
  changedSince(id: string): boolean;
  /** Asks the API to move a plan; resolves to an error message, or null when it went through. */
  decide(id: string, from: CoaStatus, to: CoaStatus, note?: string): Promise<string | null>;
  error: string | null;
}

/**
 * The room's courses of action (Plan 11): the plans themselves from the shared
 * map document, live, and the decisions on them from the API, asked again
 * every few seconds and after each decision.
 */
export function useCoas(room: string, doc: Y.Doc, getAccessToken: () => Promise<string>): Coas {
  const [coas, setCoas] = useState<Coa[]>(() => listCoas(doc));
  const [decisions, setDecisions] = useState<Record<string, CoaDecisionInfo>>({});
  const [digests, setDigests] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const update = () => setCoas(listCoas(doc));
    const records = doc.getMap(COAS_KEY);
    const summaries = doc.getMap(COA_SUMMARIES_KEY);
    records.observeDeep(update);
    summaries.observeDeep(update);
    update();
    return () => {
      records.unobserveDeep(update);
      summaries.unobserveDeep(update);
    };
  }, [doc]);

  useEffect(() => {
    let live = true;
    const load = async () => {
      const res = await fetch(`${apiUrl()}/api/rooms/${encodeURIComponent(room)}/coas`, {
        headers: { authorization: `Bearer ${await getAccessToken()}` },
        cache: "no-store",
      });
      if (!res.ok) throw new Error(await apiErrorOf(res));
      return decisionsSchema.parse(await res.json()).decisions;
    };
    const tick = () =>
      load().then(
        (d) => live && setDecisions(d),
        (err: unknown) => live && setError(err instanceof Error ? err.message : String(err)),
      );
    void tick();
    const t = setInterval(tick, 5_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [room, getAccessToken, version]);

  // Digests of the plans as they are now, to compare with what was decided on.
  useEffect(() => {
    let live = true;
    void Promise.all(coas.map(async (c) => [c.id, await coaDigest(c)] as const)).then((pairs) => live && setDigests(Object.fromEntries(pairs)));
    return () => {
      live = false;
    };
  }, [coas]);

  const decide = useCallback(
    async (id: string, from: CoaStatus, to: CoaStatus, note?: string) => {
      const res = await fetch(`${apiUrl()}/api/rooms/${encodeURIComponent(room)}/coas/${encodeURIComponent(id)}/decision`, {
        method: "POST",
        headers: { authorization: `Bearer ${await getAccessToken()}`, "content-type": "application/json" },
        body: JSON.stringify({ from, to, ...(note ? { note } : {}) }),
      });
      setVersion((v) => v + 1);
      if (res.ok) return null;
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return body.error ?? `The API answered ${res.status}.`;
    },
    [room, getAccessToken],
  );

  return {
    coas,
    decisions,
    statusOf: (id) => decisions[id]?.status ?? "draft",
    changedSince: (id) => {
      const d = decisions[id];
      return !!d && d.status !== "draft" && digests[id] !== undefined && digests[id] !== d.digest;
    },
    decide,
    error,
  };
}
