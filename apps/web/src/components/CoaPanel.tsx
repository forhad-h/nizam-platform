"use client";

import { addCoa, coaSpan, planMoment, planStops, removeCoa, setCoaSummary, updateCoa, type Coa, type CoaStatus, type Phase, type RoomAccess } from "@nizam/core";
import { ChevronLeft, ChevronRight, Footprints, Link2, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import type * as Y from "yjs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Coas } from "@/lib/useCoas";
import { dateTime, useI18n } from "@/lib/i18n";

const STATUS_TONE: Record<CoaStatus, "secondary" | "warning" | "success" | "destructive"> = {
  draft: "secondary",
  under_review: "warning",
  approved: "success",
  rejected: "destructive",
};

/** datetime-local value for an epoch ms time, in the browser's zone. */
const toLocalInput = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocalInput = (v: string) => new Date(v).getTime();

export interface CoaPanelProps {
  doc: Y.Doc;
  coas: Coas;
  access: RoomAccess;
  me: { sub: string; name: string };
  /** Annotations on the map, for linking (id and what to call it). */
  annotations: ReadonlyArray<{ id: string; label: string; kind: string }>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Stepping through a plan's timeline: which plan and the moment shown, or null. */
  follow: { coaId: string; at: number } | null;
  onFollow: (follow: { coaId: string; at: number } | null) => void;
}

/**
 * Courses of action (Plan 11): plans written together, linked to drawings on
 * the map, with a timeline of their phases. Drawers write and submit them;
 * room supervisors approve or reject what someone else submitted. A plan under
 * review or approved is locked here; if it changes anyway, it says so.
 */
export function CoaPanel({ doc, coas, access, me, annotations, selectedId, onSelect, follow, onFollow }: CoaPanelProps) {
  const { t } = useI18n();
  const [openId, setOpenId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const open = coas.coas.find((c) => c.id === openId) ?? null;

  return (
    <div className="space-y-2" data-testid="coas">
      <ul className="space-y-1">
        {coas.coas.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              className={`flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-sm hover:bg-accent ${c.id === openId ? "bg-accent" : ""}`}
              onClick={() => {
                setOpenId(c.id === openId ? null : c.id);
                if (follow) onFollow(null);
              }}
            >
              <span className="min-w-0 flex-1 truncate">{c.title || t("coa.untitled")}</span>
              <Badge variant={STATUS_TONE[coas.statusOf(c.id)]} data-testid="coa-status">
                {t(`coa.status.${coas.statusOf(c.id)}`)}
              </Badge>
            </button>
          </li>
        ))}
        {coas.coas.length === 0 ? <li className="text-muted-foreground text-xs">{t("coa.none")}</li> : null}
      </ul>
      {access.draw ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => setOpenId(addCoa(doc, { title: t("coa.untitled"), createdBy: me.name, createdById: me.sub }).id)}
        >
          <Plus />
          {t("coa.new")}
        </Button>
      ) : null}
      {open ? (
        <CoaEditor
          key={open.id}
          doc={doc}
          coa={open}
          coas={coas}
          access={access}
          me={me}
          annotations={annotations}
          selectedId={selectedId}
          onSelect={onSelect}
          follow={follow}
          onFollow={onFollow}
          setMessage={setMessage}
          onRemoved={() => {
            setOpenId(null);
            onFollow(null);
          }}
        />
      ) : null}
      {message || coas.error ? (
        <p role="alert" className="text-destructive text-xs">
          {message ?? coas.error}
        </p>
      ) : null}
    </div>
  );
}

function CoaEditor(props: CoaPanelProps & { coa: Coa; setMessage: (m: string | null) => void; onRemoved: () => void }) {
  const { t, locale } = useI18n();
  const { doc, coa, coas, access, me, annotations, selectedId, onSelect, setMessage, onFollow } = props;
  const following = props.follow?.coaId === coa.id ? props.follow : null;
  const status = coas.statusOf(coa.id);
  const decision = coas.decisions[coa.id];
  const editable = access.draw && (status === "draft" || status === "rejected");
  const span = coaSpan(coa);
  const label = (id: string) => {
    const a = annotations.find((x) => x.id === id);
    return a ? a.label || t("coa.unnamed", { kind: a.kind }) : t("coa.removedDrawing");
  };
  const decide = async (to: CoaStatus, askNote = false) => {
    const note = askNote ? (window.prompt(t("coa.notePrompt")) ?? undefined) : undefined;
    setMessage(await coas.decide(coa.id, status, to, note));
  };
  const setPhases = (phases: Phase[]) => updateCoa(doc, coa.id, { phases });
  const mineToDecide = decision?.status === "under_review" && decision.actorId === me.sub;
  const when = (at: number) => dateTime(locale, at);

  return (
    <div className="space-y-2 rounded-md border p-2" data-testid="coa-editor">
      <Input value={coa.title} disabled={!editable} onChange={(e) => updateCoa(doc, coa.id, { title: e.target.value })} aria-label={t("coa.title")} className="h-7 text-sm" />
      <textarea
        className="border-input bg-background min-h-20 w-full rounded-md border p-1.5 text-xs"
        value={coa.summary}
        disabled={!editable}
        placeholder={t("coa.summaryHint")}
        onChange={(e) => setCoaSummary(doc, coa.id, e.target.value)}
        aria-label={t("coa.summary")}
      />

      <div className="space-y-1">
        <div className="text-muted-foreground text-xs font-medium">{t("coa.phases")}</div>
        {coa.phases.map((p, i) => (
          <div key={p.id} className="grid grid-cols-[1fr_auto] gap-1">
            <Input
              value={p.name}
              disabled={!editable}
              aria-label={t("coa.phaseName")}
              className="h-6 text-xs"
              onChange={(e) => setPhases(coa.phases.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
            />
            {editable ? (
              <Button type="button" size="xs" variant="ghost" aria-label={t("coa.removePhase")} onClick={() => setPhases(coa.phases.filter((_, j) => j !== i))}>
                <X />
              </Button>
            ) : (
              <span />
            )}
            <div className="col-span-2 flex gap-1">
              <input
                type="datetime-local"
                className="border-input bg-background h-6 min-w-0 flex-1 rounded border px-1 text-[11px]"
                value={toLocalInput(p.start)}
                disabled={!editable}
                aria-label={t("coa.phaseStart")}
                onChange={(e) => e.target.value && setPhases(coa.phases.map((x, j) => (j === i ? { ...x, start: fromLocalInput(e.target.value) } : x)))}
              />
              <input
                type="datetime-local"
                className="border-input bg-background h-6 min-w-0 flex-1 rounded border px-1 text-[11px]"
                value={toLocalInput(p.end)}
                disabled={!editable}
                aria-label={t("coa.phaseEnd")}
                onChange={(e) => e.target.value && setPhases(coa.phases.map((x, j) => (j === i ? { ...x, end: fromLocalInput(e.target.value) } : x)))}
              />
            </div>
            <div className="text-muted-foreground col-span-2 flex flex-wrap items-center gap-1 text-[11px]" data-testid="phase-drawings">
              {(p.annotationIds ?? []).map((id) => (
                <span key={id} className="inline-flex items-center gap-0.5 rounded border px-1">
                  <button type="button" className="hover:underline" onClick={() => onSelect(id)}>
                    {label(id)}
                  </button>
                  {editable ? (
                    <button
                      type="button"
                      aria-label={t("coa.phaseUnlink", { name: label(id) })}
                      onClick={() => setPhases(coa.phases.map((x, j) => (j === i ? { ...x, annotationIds: (x.annotationIds ?? []).filter((y) => y !== id) } : x)))}
                    >
                      <X className="size-3" />
                    </button>
                  ) : null}
                </span>
              ))}
              {editable ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="h-5 px-1 text-[11px]"
                  disabled={!selectedId || (p.annotationIds ?? []).includes(selectedId)}
                  onClick={() => selectedId && setPhases(coa.phases.map((x, j) => (j === i ? { ...x, annotationIds: [...(x.annotationIds ?? []), selectedId] } : x)))}
                >
                  <Link2 />
                  {t("coa.phaseLink")}
                </Button>
              ) : (p.annotationIds ?? []).length === 0 ? (
                <span>{t("coa.phaseUsesPlan")}</span>
              ) : null}
            </div>
            <div className="text-muted-foreground col-span-2 flex items-center gap-1 text-[11px]">
              <label className="flex items-center gap-1">
                {t("coa.chance")}
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={5}
                  className="border-input bg-background h-6 w-12 rounded border px-1"
                  value={Math.round((p.chance ?? 1) * 100)}
                  disabled={!editable}
                  aria-label={t("coa.chancePct")}
                  onChange={(e) => {
                    const v = Math.min(100, Math.max(0, Number(e.target.value)));
                    if (Number.isFinite(v)) setPhases(coa.phases.map((x, j) => (j === i ? { ...x, chance: v / 100 } : x)));
                  }}
                />
                %
              </label>
              <label className="flex items-center gap-1">
                {t("coa.slip")}
                <input
                  type="number"
                  min={0}
                  max={300}
                  step={10}
                  className="border-input bg-background h-6 w-12 rounded border px-1"
                  value={Math.round((p.slip ?? 0) * 100)}
                  disabled={!editable}
                  aria-label={t("coa.slipPct")}
                  onChange={(e) => {
                    const v = Math.min(300, Math.max(0, Number(e.target.value)));
                    if (Number.isFinite(v)) setPhases(coa.phases.map((x, j) => (j === i ? { ...x, slip: v / 100 } : x)));
                  }}
                />
                %
              </label>
            </div>
          </div>
        ))}
        {editable ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => {
              const start = coa.phases.at(-1)?.end ?? Math.ceil(Date.now() / 3_600_000) * 3_600_000;
              setPhases([...coa.phases, { id: globalThis.crypto.randomUUID(), name: t("coa.phaseN", { n: coa.phases.length + 1 }), start, end: start + 3_600_000 }]);
            }}
          >
            <Plus />
            {t("coa.addPhase")}
          </Button>
        ) : null}
        {span ? (
          <div className="space-y-0.5 pt-1" data-testid="coa-timeline" aria-label={t("coa.timeline")}>
            {coa.phases.map((p) => {
              const total = Math.max(1, span.end - span.start);
              return (
                <div key={p.id} className="bg-muted relative h-3 rounded" title={t("coa.phaseSpan", { name: p.name, from: when(p.start), to: when(p.end) })}>
                  <div
                    className="bg-primary/70 absolute inset-y-0 rounded"
                    style={{ left: `${((p.start - span.start) / total) * 100}%`, width: `${Math.max(2, ((p.end - p.start) / total) * 100)}%` }}
                  />
                </div>
              );
            })}
            <div className="text-muted-foreground flex justify-between text-[10px]">
              <span>{when(span.start)}</span>
              <span>{when(span.end)}</span>
            </div>
            <PlanStepper coa={coa} span={span} existing={new Set(annotations.map((a) => a.id))} at={following?.at ?? null} onAt={(at) => onFollow(at === null ? null : { coaId: coa.id, at })} />
          </div>
        ) : null}
      </div>

      <div className="space-y-1">
        <div className="text-muted-foreground text-xs font-medium">{t("coa.onMap")}</div>
        <ul className="space-y-0.5">
          {coa.annotationIds.map((id) => (
            <li key={id} className="flex items-center gap-1 text-xs">
              <button type="button" className="min-w-0 flex-1 truncate text-left underline-offset-2 hover:underline" onClick={() => onSelect(id)}>
                {label(id)}
              </button>
              {editable ? (
                <Button type="button" size="xs" variant="ghost" aria-label={t("coa.unlink")} onClick={() => updateCoa(doc, coa.id, { annotationIds: coa.annotationIds.filter((x) => x !== id) })}>
                  <X />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
        {editable ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={!selectedId || coa.annotationIds.includes(selectedId)}
            onClick={() => selectedId && updateCoa(doc, coa.id, { annotationIds: [...coa.annotationIds, selectedId] })}
          >
            <Link2 />
            {t("coa.link")}
          </Button>
        ) : null}
      </div>

      {decision && status !== "draft" ? (
        <p className="text-muted-foreground text-xs" data-testid="coa-decision">
          {t("coa.decidedBy", { status: t(`coa.status.${status}`), actor: decision.actor, at: when(decision.at) })}
          {decision.note ? `: “${decision.note}”` : ""}
        </p>
      ) : null}
      {coas.changedSince(coa.id) ? (
        <p className="text-destructive text-xs font-medium" data-testid="coa-changed">
          {t("coa.changed", { status: t(`coa.status.${status}`) })}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-1">
        {access.draw && (status === "draft" || status === "rejected") ? (
          status === "rejected" ? (
            <Button type="button" size="xs" variant="secondary" onClick={() => void decide("draft")}>
              {t("coa.revise")}
            </Button>
          ) : (
            <Button type="button" size="xs" onClick={() => void decide("under_review")}>
              {t("coa.submit")}
            </Button>
          )
        ) : null}
        {access.draw && status === "under_review" ? (
          <Button type="button" size="xs" variant="secondary" onClick={() => void decide("draft")}>
            {t("coa.withdraw")}
          </Button>
        ) : null}
        {access.admin && status === "under_review" && !mineToDecide ? (
          <>
            <Button type="button" size="xs" onClick={() => void decide("approved", true)}>
              {t("coa.approve")}
            </Button>
            <Button type="button" size="xs" variant="outline" className="border-destructive/60 text-destructive" onClick={() => void decide("rejected", true)}>
              {t("coa.reject")}
            </Button>
          </>
        ) : null}
        {access.admin && status === "approved" ? (
          <Button type="button" size="xs" variant="secondary" onClick={() => void decide("draft", true)}>
            {t("coa.reopen")}
          </Button>
        ) : null}
        {editable && status === "draft" && (access.admin || coa.createdById === me.sub) ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="text-destructive ms-auto"
            onClick={() => {
              if (window.confirm(t("coa.confirmDelete", { title: coa.title }))) {
                removeCoa(doc, coa.id);
                props.onRemoved();
              }
            }}
          >
            <Trash2 />
            {t("coa.delete")}
          </Button>
        ) : null}
      </div>
      {mineToDecide && access.admin ? <p className="text-muted-foreground text-xs">{t("coa.notYours")}</p> : null}
    </div>
  );
}

/**
 * Steps through a plan's timeline (Plan 11): a slider over the plan's span
 * and buttons from one phase's start to the next. The map picks out the
 * drawings of the phases under way at the moment shown.
 */
function PlanStepper(props: { coa: Coa; span: { start: number; end: number }; existing: ReadonlySet<string>; at: number | null; onAt: (at: number | null) => void }) {
  const { coa, span, existing, at, onAt } = props;
  const { t, locale } = useI18n();
  const stops = planStops(coa);
  if (at === null) {
    return (
      <Button type="button" size="xs" variant="outline" data-testid="plan-step-start" onClick={() => onAt(stops[0] ?? span.start)}>
        <Footprints />
        {t("coa.step")}
      </Button>
    );
  }
  const moment = planMoment(coa, at, existing);
  const total = Math.max(1, span.end - span.start);
  const prev = [...stops].reverse().find((s) => s < at);
  const next = stops.find((s) => s > at);
  return (
    <div className="space-y-1 rounded-md border border-amber-500/60 p-1.5" data-testid="plan-stepper">
      <div className="relative h-1.5">
        <div className="absolute inset-y-0 w-0.5 bg-amber-500" style={{ left: `${((at - span.start) / total) * 100}%` }} />
      </div>
      <input
        type="range"
        className="accent-primary w-full"
        min={span.start}
        max={span.end - 1}
        step={60_000}
        value={at}
        aria-label={t("coa.stepTime")}
        onChange={(e) => onAt(Number(e.target.value))}
      />
      <div className="flex items-center gap-1">
        <Button type="button" size="xs" variant="ghost" aria-label={t("coa.stepPrev")} disabled={prev === undefined} onClick={() => prev !== undefined && onAt(prev)}>
          <ChevronLeft className="rtl:rotate-180" />
        </Button>
        <span className="flex-1 text-center text-[11px] tabular-nums" data-testid="plan-step-time">
          {dateTime(locale, at)}
        </span>
        <Button type="button" size="xs" variant="ghost" aria-label={t("coa.stepNext")} disabled={next === undefined} onClick={() => next !== undefined && onAt(next)}>
          <ChevronRight className="rtl:rotate-180" />
        </Button>
        <Button type="button" size="xs" variant="secondary" onClick={() => onAt(null)}>
          {t("coa.stepStop")}
        </Button>
      </div>
      <p className="text-[11px]" data-testid="plan-step-phases">
        {moment.active.length > 0 ? t("coa.stepActive", { phases: moment.active.map((p) => p.name).join(", ") }) : t("coa.stepBetween")}
        {moment.annotationIds.length > 0 ? ` ${moment.annotationIds.length === 1 ? t("coa.stepShownOne") : t("coa.stepShown", { count: moment.annotationIds.length })}` : ""}
      </p>
    </div>
  );
}
