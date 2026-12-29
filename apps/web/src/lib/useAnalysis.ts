"use client";

import { CRITERIA_KEY, listCriteria, listScores, planScores, SCORES_KEY, wargame, type Coa, type Criterion, type PlanScore, type Score, type WargameResult } from "@nizam/core";
import { useEffect, useMemo, useState } from "react";
import type * as Y from "yjs";

export interface Analysis {
  criteria: Criterion[];
  /** Scores by plan id then criterion id. */
  scores: Record<string, Record<string, Score>>;
  /** Each plan's weighted total, in the plans' order. */
  totals: PlanScore[];
  /** Each plan's wargame, by plan id (null for a plan with no phases). */
  wargames: Record<string, WargameResult | null>;
}

/** Side-by-side scoring and wargaming of the room's plans (Plan 12), live from the map document. */
export function useAnalysis(doc: Y.Doc, coas: Coa[]): Analysis {
  const [criteria, setCriteria] = useState<Criterion[]>(() => listCriteria(doc));
  const [scores, setScores] = useState<Record<string, Record<string, Score>>>(() => listScores(doc));
  useEffect(() => {
    const update = () => {
      setCriteria(listCriteria(doc));
      setScores(listScores(doc));
    };
    const maps = [doc.getMap(CRITERIA_KEY), doc.getMap(SCORES_KEY)];
    for (const m of maps) m.observeDeep(update);
    update();
    return () => {
      for (const m of maps) m.unobserveDeep(update);
    };
  }, [doc]);
  const totals = useMemo(() => planScores(coas, criteria, scores), [coas, criteria, scores]);
  // Re-run only when a plan's phases change, not on every keystroke in a summary.
  const phaseKey = coas.map((c) => c.id + JSON.stringify(c.phases)).join(";");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const wargames = useMemo(() => Object.fromEntries(coas.map((c) => [c.id, wargame(c)])), [phaseKey]);
  return { criteria, scores, totals, wargames };
}
