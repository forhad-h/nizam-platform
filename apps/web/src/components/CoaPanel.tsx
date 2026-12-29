"use client";

import { addCoa, coaSpan, removeCoa, setCoaSummary, updateCoa, type Coa, type CoaStatus, type Phase, type RoomAccess } from "@nizam/core";
import { Link2, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import type * as Y from "yjs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Coas } from "@/lib/useCoas";

const STATUS_LABEL: Record<CoaStatus, string> = { draft: "draft", under_review: "under review", approved: "approved", rejected: "rejected" };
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
}

/**
 * Courses of action (Plan 11): plans written together, linked to drawings on
 * the map, with a timeline of their phases. Drawers write and submit them;
 * room supervisors approve or reject what someone else submitted. A plan under
 * review or approved is locked here; if it changes anyway, it says so.
 */
export function CoaPanel({ doc, coas, access, me, annotations, selectedId, onSelect }: CoaPanelProps) {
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
              onClick={() => setOpenId(c.id === openId ? null : c.id)}
            >
              <span className="min-w-0 flex-1 truncate">{c.title || "Untitled plan"}</span>
              <Badge variant={STATUS_TONE[coas.statusOf(c.id)]} data-testid="coa-status">
                {STATUS_LABEL[coas.statusOf(c.id)]}
              </Badge>
            </button>
          </li>
        ))}
        {coas.coas.length === 0 ? <li className="text-muted-foreground text-xs">No plans in this room yet.</li> : null}
      </ul>
      {access.draw ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => setOpenId(addCoa(doc, { title: "Untitled plan", createdBy: me.name, createdById: me.sub }).id)}
        >
          <Plus />
          New plan
        </Button>
      ) : null}
      {open ? <CoaEditor key={open.id} doc={doc} coa={open} coas={coas} access={access} me={me} annotations={annotations} selectedId={selectedId} onSelect={onSelect} setMessage={setMessage} onRemoved={() => setOpenId(null)} /> : null}
      {message || coas.error ? (
        <p role="alert" className="text-destructive text-xs">
          {message ?? coas.error}
        </p>
      ) : null}
    </div>
  );
}

function CoaEditor(props: CoaPanelProps & { coa: Coa; setMessage: (m: string | null) => void; onRemoved: () => void }) {
  const { doc, coa, coas, access, me, annotations, selectedId, onSelect, setMessage } = props;
  const status = coas.statusOf(coa.id);
  const decision = coas.decisions[coa.id];
  const editable = access.draw && (status === "draft" || status === "rejected");
  const span = coaSpan(coa);
  const label = (id: string) => {
    const a = annotations.find((x) => x.id === id);
    return a ? a.label || `Unnamed ${a.kind}` : "a drawing that was removed";
  };
  const decide = async (to: CoaStatus, askNote = false) => {
    const note = askNote ? (window.prompt("A note for the record (optional)") ?? undefined) : undefined;
    setMessage(await coas.decide(coa.id, status, to, note));
  };
  const setPhases = (phases: Phase[]) => updateCoa(doc, coa.id, { phases });
  const mineToDecide = decision?.status === "under_review" && decision.actorId === me.sub;

  return (
    <div className="space-y-2 rounded-md border p-2" data-testid="coa-editor">
      <Input value={coa.title} disabled={!editable} onChange={(e) => updateCoa(doc, coa.id, { title: e.target.value })} aria-label="Plan title" className="h-7 text-sm" />
      <textarea
        className="border-input bg-background min-h-20 w-full rounded-md border p-1.5 text-xs"
        value={coa.summary}
        disabled={!editable}
        placeholder="What the plan is, who does what, and why."
        onChange={(e) => setCoaSummary(doc, coa.id, e.target.value)}
        aria-label="Plan summary"
      />

      <div className="space-y-1">
        <div className="text-muted-foreground text-xs font-medium">Phases</div>
        {coa.phases.map((p, i) => (
          <div key={p.id} className="grid grid-cols-[1fr_auto] gap-1">
            <Input
              value={p.name}
              disabled={!editable}
              aria-label="Phase name"
              className="h-6 text-xs"
              onChange={(e) => setPhases(coa.phases.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
            />
            {editable ? (
              <Button type="button" size="xs" variant="ghost" aria-label="Remove phase" onClick={() => setPhases(coa.phases.filter((_, j) => j !== i))}>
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
                aria-label="Phase start"
                onChange={(e) => e.target.value && setPhases(coa.phases.map((x, j) => (j === i ? { ...x, start: fromLocalInput(e.target.value) } : x)))}
              />
              <input
                type="datetime-local"
                className="border-input bg-background h-6 min-w-0 flex-1 rounded border px-1 text-[11px]"
                value={toLocalInput(p.end)}
                disabled={!editable}
                aria-label="Phase end"
                onChange={(e) => e.target.value && setPhases(coa.phases.map((x, j) => (j === i ? { ...x, end: fromLocalInput(e.target.value) } : x)))}
              />
            </div>
            <div className="text-muted-foreground col-span-2 flex items-center gap-1 text-[11px]">
              <label className="flex items-center gap-1">
                Chance it works
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={5}
                  className="border-input bg-background h-6 w-12 rounded border px-1"
                  value={Math.round((p.chance ?? 1) * 100)}
                  disabled={!editable}
                  aria-label="Chance it works (%)"
                  onChange={(e) => {
                    const v = Math.min(100, Math.max(0, Number(e.target.value)));
                    if (Number.isFinite(v)) setPhases(coa.phases.map((x, j) => (j === i ? { ...x, chance: v / 100 } : x)));
                  }}
                />
                %
              </label>
              <label className="flex items-center gap-1">
                may run over
                <input
                  type="number"
                  min={0}
                  max={300}
                  step={10}
                  className="border-input bg-background h-6 w-12 rounded border px-1"
                  value={Math.round((p.slip ?? 0) * 100)}
                  disabled={!editable}
                  aria-label="May run over (%)"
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
              setPhases([...coa.phases, { id: globalThis.crypto.randomUUID(), name: `Phase ${coa.phases.length + 1}`, start, end: start + 3_600_000 }]);
            }}
          >
            <Plus />
            Add phase
          </Button>
        ) : null}
        {span ? (
          <div className="space-y-0.5 pt-1" data-testid="coa-timeline" aria-label="Timeline">
            {coa.phases.map((p) => {
              const total = Math.max(1, span.end - span.start);
              return (
                <div key={p.id} className="bg-muted relative h-3 rounded" title={`${p.name}: ${new Date(p.start).toLocaleString()} to ${new Date(p.end).toLocaleString()}`}>
                  <div
                    className="bg-primary/70 absolute inset-y-0 rounded"
                    style={{ left: `${((p.start - span.start) / total) * 100}%`, width: `${Math.max(2, ((p.end - p.start) / total) * 100)}%` }}
                  />
                </div>
              );
            })}
            <div className="text-muted-foreground flex justify-between text-[10px]">
              <span>{new Date(span.start).toLocaleString()}</span>
              <span>{new Date(span.end).toLocaleString()}</span>
            </div>
          </div>
        ) : null}
      </div>

      <div className="space-y-1">
        <div className="text-muted-foreground text-xs font-medium">On the map</div>
        <ul className="space-y-0.5">
          {coa.annotationIds.map((id) => (
            <li key={id} className="flex items-center gap-1 text-xs">
              <button type="button" className="min-w-0 flex-1 truncate text-left underline-offset-2 hover:underline" onClick={() => onSelect(id)}>
                {label(id)}
              </button>
              {editable ? (
                <Button type="button" size="xs" variant="ghost" aria-label="Unlink" onClick={() => updateCoa(doc, coa.id, { annotationIds: coa.annotationIds.filter((x) => x !== id) })}>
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
            Link the selected drawing
          </Button>
        ) : null}
      </div>

      {decision && status !== "draft" ? (
        <p className="text-muted-foreground text-xs" data-testid="coa-decision">
          {STATUS_LABEL[status]} by {decision.actor}, {new Date(decision.at).toLocaleString()}
          {decision.note ? `: “${decision.note}”` : ""}
        </p>
      ) : null}
      {coas.changedSince(coa.id) ? (
        <p className="text-destructive text-xs font-medium" data-testid="coa-changed">
          Changed since it was {STATUS_LABEL[status]}. The record keeps the version decided on.
        </p>
      ) : null}

      <div className="flex flex-wrap gap-1">
        {access.draw && (status === "draft" || status === "rejected") ? (
          status === "rejected" ? (
            <Button type="button" size="xs" variant="secondary" onClick={() => void decide("draft")}>
              Revise
            </Button>
          ) : (
            <Button type="button" size="xs" onClick={() => void decide("under_review")}>
              Submit for review
            </Button>
          )
        ) : null}
        {access.draw && status === "under_review" ? (
          <Button type="button" size="xs" variant="secondary" onClick={() => void decide("draft")}>
            Withdraw
          </Button>
        ) : null}
        {access.admin && status === "under_review" && !mineToDecide ? (
          <>
            <Button type="button" size="xs" onClick={() => void decide("approved", true)}>
              Approve
            </Button>
            <Button type="button" size="xs" variant="outline" className="border-destructive/60 text-destructive" onClick={() => void decide("rejected", true)}>
              Reject
            </Button>
          </>
        ) : null}
        {access.admin && status === "approved" ? (
          <Button type="button" size="xs" variant="secondary" onClick={() => void decide("draft", true)}>
            Reopen
          </Button>
        ) : null}
        {editable && status === "draft" && (access.admin || coa.createdById === me.sub) ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="text-destructive ml-auto"
            onClick={() => {
              if (window.confirm(`Delete the plan "${coa.title}" for everyone?`)) {
                removeCoa(doc, coa.id);
                props.onRemoved();
              }
            }}
          >
            <Trash2 />
            Delete
          </Button>
        ) : null}
      </div>
      {mineToDecide && access.admin ? <p className="text-muted-foreground text-xs">Another supervisor decides on a plan you submitted.</p> : null}
    </div>
  );
}
