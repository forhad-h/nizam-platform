"use client";

import type { Level } from "@nizam/core";
import { Printer, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { pct, wargameLine } from "@/lib/analysis";
import type { Analysis } from "@/lib/useAnalysis";
import type { Coas } from "@/lib/useCoas";
import { ClassificationBanner } from "./ClassificationBanner";

const STATUS: Record<string, string> = { draft: "Draft", under_review: "Under review", approved: "Approved", rejected: "Rejected" };

export interface BriefingProps {
  coas: Coas;
  analysis: Analysis;
  room: string;
  roomLevel: Level;
  by: string;
  onClose: () => void;
}

/**
 * The decision briefing (Plan 12): the room's plans, their scores, wargames
 * and decisions on one page, marked with the room's classification at the top
 * and bottom. It prints on its own (the rest of the screen is hidden from
 * print), so the browser's print dialog saves it as a PDF.
 */
export function Briefing({ coas, analysis, room, roomLevel, by, onClose }: BriefingProps) {
  const [at] = useState(() => Date.now());
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const plans = coas.coas;
  const total = (id: string) => analysis.totals.find((t) => t.coaId === id);
  const ranked = [...plans].sort((a, b) => (total(a.id)?.rank ?? Infinity) - (total(b.id)?.rank ?? Infinity));
  const best = ranked[0] && total(ranked[0].id)?.rank === 1 && plans.length > 1 ? ranked[0] : null;

  return createPortal(
    <div className="briefing-root bg-background text-foreground fixed inset-0 z-50 overflow-auto" role="dialog" aria-label="Decision briefing" data-testid="briefing">
      <ClassificationBanner level={roomLevel} />
      <div className="mx-auto max-w-3xl space-y-4 p-6 text-sm">
        <div className="flex items-start gap-2 print:hidden">
          <p className="text-muted-foreground flex-1 text-xs">Print this page, or choose Save as PDF in the print dialog. The markings show this room&apos;s classification.</p>
          <Button type="button" size="sm" onClick={() => window.print()}>
            <Printer />
            Print or save as PDF
          </Button>
          <Button type="button" size="sm" variant="ghost" aria-label="Close briefing" onClick={onClose}>
            <X />
          </Button>
        </div>

        <header className="space-y-1">
          <h1 className="text-xl font-semibold">Decision briefing</h1>
          <p className="text-muted-foreground text-xs">
            Room {room}. Prepared by {by}, {new Date(at).toLocaleString()}.
          </p>
        </header>

        <section className="space-y-1">
          <h2 className="font-semibold">The plans side by side</h2>
          {best ? (
            <p data-testid="briefing-best">
              {best.title || "Untitled plan"} scores highest against the room&apos;s criteria ({total(best.id)?.percent}%).
            </p>
          ) : null}
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b text-left">
                <th className="p-1">Plan</th>
                <th className="p-1">Status</th>
                <th className="p-1">Score</th>
                <th className="p-1">Works</th>
                <th className="p-1">On time</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((p) => {
                const w = analysis.wargames[p.id];
                const t = total(p.id);
                return (
                  <tr key={p.id} className="border-b">
                    <td className="p-1">{p.title || "Untitled plan"}</td>
                    <td className="p-1">{STATUS[coas.statusOf(p.id)]}</td>
                    <td className="p-1">{t?.percent == null ? "Not scored" : `${t.percent}%${t.scored < analysis.criteria.length ? ` (${t.scored} of ${analysis.criteria.length} criteria)` : ""}`}</td>
                    <td className="p-1">{w ? pct(w.success) : "-"}</td>
                    <td className="p-1">{w ? pct(w.onTime) : "-"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {analysis.criteria.length > 0 ? (
            <p className="text-muted-foreground text-xs">
              Criteria (weight 1 to 5): {analysis.criteria.map((c) => `${c.name} (${c.weight})`).join(", ")}. Scores are 1 to 5, weighted, as a share of the best possible.
            </p>
          ) : null}
        </section>

        {ranked.map((p) => {
          const decision = coas.decisions[p.id];
          const status = coas.statusOf(p.id);
          return (
            <section key={p.id} className="space-y-1 break-inside-avoid border-t pt-3">
              <h2 className="font-semibold">{p.title || "Untitled plan"}</h2>
              {p.summary ? <p className="whitespace-pre-wrap">{p.summary}</p> : <p className="text-muted-foreground">No summary written.</p>}
              {p.phases.length > 0 ? (
                <ol className="list-decimal space-y-0.5 pl-5 text-xs">
                  {p.phases.map((ph) => (
                    <li key={ph.id}>
                      {ph.name}: {new Date(ph.start).toLocaleString()} to {new Date(ph.end).toLocaleString()}
                      {ph.chance !== undefined && ph.chance < 1 ? `, ${pct(ph.chance)} chance it works` : ""}
                      {ph.slip ? `, may run up to ${pct(ph.slip)} over` : ""}
                    </li>
                  ))}
                </ol>
              ) : null}
              <p className="text-xs">Wargame: {wargameLine(analysis.wargames[p.id])}</p>
              {analysis.criteria.some((c) => analysis.scores[p.id]?.[c.id]) ? (
                <p className="text-xs">
                  Scores: {analysis.criteria.flatMap((c) => (analysis.scores[p.id]?.[c.id] ? [`${c.name} ${analysis.scores[p.id]?.[c.id]?.score}`] : [])).join(", ")}.
                </p>
              ) : null}
              <p className="text-xs">
                {decision && status !== "draft"
                  ? `${STATUS[status]} by ${decision.actor}, ${new Date(decision.at).toLocaleString()}${decision.note ? `: “${decision.note}”` : "."}`
                  : "No decision yet."}
                {coas.changedSince(p.id) ? " Changed since that decision." : ""}
              </p>
              {p.annotationIds.length > 0 ? <p className="text-muted-foreground text-xs">Linked to {p.annotationIds.length} drawing(s) on the room&apos;s map.</p> : null}
            </section>
          );
        })}
      </div>
      <ClassificationBanner level={roomLevel} />
    </div>,
    document.body,
  );
}
