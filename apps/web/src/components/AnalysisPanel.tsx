"use client";

import { addCriterion, addStarterCriteria, MAX_SCORE, MAX_WEIGHT, removeCriterion, setScore, updateCriterion, type Level, type RoomAccess } from "@nizam/core";
import { FileText, Plus, X } from "lucide-react";
import { useState } from "react";
import type * as Y from "yjs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { pct, wargameLine } from "@/lib/analysis";
import type { Analysis } from "@/lib/useAnalysis";
import type { Coas } from "@/lib/useCoas";
import { Briefing } from "./Briefing";
import { useI18n } from "@/lib/i18n";

export interface AnalysisPanelProps {
  doc: Y.Doc;
  coas: Coas;
  analysis: Analysis;
  access: RoomAccess;
  me: { sub: string; name: string };
  room: string;
  roomLevel: Level;
}

/**
 * Plan 12: the room's plans side by side. The team agrees weighted criteria
 * and scores each plan against them; each plan with phases is also wargamed.
 * The decision briefing puts it all on one page to print or save as a PDF.
 */
export function AnalysisPanel({ doc, coas, analysis, access, me, room, roomLevel }: AnalysisPanelProps) {
  const { t } = useI18n();
  const [briefing, setBriefing] = useState(false);
  const plans = coas.coas;
  const editable = access.draw;
  const select = "border-input bg-background h-6 rounded border px-0.5 text-[11px] disabled:opacity-60";

  return (
    <div className="space-y-2" data-testid="analysis">
      {plans.length === 0 ? <p className="text-muted-foreground text-xs">{t("compare.empty")}</p> : null}
      {analysis.criteria.length === 0 && editable ? (
        <div className="flex flex-wrap gap-1">
          <Button type="button" size="xs" variant="outline" onClick={() => addStarterCriteria(doc)}>
            {t("compare.starter")}
          </Button>
        </div>
      ) : null}
      {analysis.criteria.length > 0 && plans.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[11px]" data-testid="score-table">
            <thead>
              <tr>
                <th className="p-0.5 text-left font-medium">{t("compare.criterion")}</th>
                <th className="p-0.5 font-medium" title={t("compare.weightHint", { max: MAX_WEIGHT })}>
                  {t("compare.weight")}
                </th>
                {plans.map((p) => (
                  <th key={p.id} className="max-w-20 truncate p-0.5 font-medium" title={p.title}>
                    {p.title || t("coa.untitled")}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {analysis.criteria.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="p-0.5">
                    <div className="flex items-center gap-0.5">
                      <Input value={c.name} disabled={!editable} aria-label={t("compare.criterion")} className="h-6 min-w-16 px-1 text-[11px]" onChange={(e) => updateCriterion(doc, c.id, { name: e.target.value })} />
                      {editable ? (
                        <Button type="button" size="xs" variant="ghost" aria-label={t("compare.remove", { name: c.name })} onClick={() => removeCriterion(doc, c.id)}>
                          <X />
                        </Button>
                      ) : null}
                    </div>
                  </td>
                  <td className="p-0.5 text-center">
                    <select className={select} value={c.weight} disabled={!editable} aria-label={t("compare.weightOf", { name: c.name })} onChange={(e) => updateCriterion(doc, c.id, { weight: Number(e.target.value) })}>
                      {Array.from({ length: MAX_WEIGHT }, (_, i) => i + 1).map((w) => (
                        <option key={w}>{w}</option>
                      ))}
                    </select>
                  </td>
                  {plans.map((p) => (
                    <td key={p.id} className="p-0.5 text-center">
                      <select
                        className={select}
                        value={analysis.scores[p.id]?.[c.id]?.score ?? ""}
                        disabled={!editable}
                        aria-label={`${p.title}: ${c.name}`}
                        onChange={(e) => setScore(doc, p.id, c.id, e.target.value ? Number(e.target.value) : null, me.name)}
                      >
                        <option value="">-</option>
                        {Array.from({ length: MAX_SCORE }, (_, i) => i + 1).map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="border-t font-medium">
                <td className="p-0.5" colSpan={2}>
                  {t("compare.score")}
                </td>
                {analysis.totals.map((total) => (
                  <td key={total.coaId} className="p-0.5 text-center" data-testid="plan-score">
                    {total.percent === null ? "-" : `${total.percent}%`}
                    {total.rank === 1 && plans.length > 1 ? ` ${t("compare.best")}` : ""}
                  </td>
                ))}
              </tr>
              <tr className="border-t">
                <td className="p-0.5" colSpan={2}>
                  {t("compare.works")}
                </td>
                {plans.map((p) => {
                  const w = analysis.wargames[p.id];
                  return (
                    <td key={p.id} className="p-0.5 text-center" title={wargameLine(w)} data-testid="plan-wargame">
                      {w ? pct(w.success) : "-"}
                    </td>
                  );
                })}
              </tr>
              <tr className="border-t">
                <td className="p-0.5" colSpan={2}>
                  {t("compare.onTime")}
                </td>
                {plans.map((p) => {
                  const w = analysis.wargames[p.id];
                  return (
                    <td key={p.id} className="p-0.5 text-center">
                      {w ? pct(w.onTime) : "-"}
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      ) : null}
      {editable && analysis.criteria.length > 0 ? (
        <Button type="button" size="xs" variant="ghost" onClick={() => addCriterion(doc, { name: t("compare.newCriterion") })}>
          <Plus />
          {t("compare.add")}
        </Button>
      ) : null}
      {plans.length > 0 ? (
        <p className="text-muted-foreground text-[11px]">{t("compare.wargameNote")}</p>
      ) : null}
      <Button type="button" size="xs" variant="outline" disabled={plans.length === 0} onClick={() => setBriefing(true)}>
        <FileText />
        {t("compare.briefing")}
      </Button>
      {briefing ? <Briefing coas={coas} analysis={analysis} room={room} roomLevel={roomLevel} by={me.name} onClose={() => setBriefing(false)} /> : null}
    </div>
  );
}
