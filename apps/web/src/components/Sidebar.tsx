"use client";

import type { Annotation, AnnotationKind, Operator } from "@nizam/core";
import { useEffect, useState } from "react";
import { canFinish, type Draft } from "@/lib/draft";
import type { Collab } from "@/lib/useCollab";
import type { TrackFeed } from "@/lib/useTracks";

export type Mode = "select" | AnnotationKind;

const TOOLS: Array<{ mode: Mode; label: string; key: string }> = [
  { mode: "select", label: "Select", key: "V" },
  { mode: "point", label: "Point", key: "P" },
  { mode: "line", label: "Line", key: "L" },
  { mode: "polygon", label: "Area", key: "G" },
];

const KIND_LABEL: Record<AnnotationKind, string> = { point: "Point", line: "Line", polygon: "Area" };

interface SidebarProps {
  room: string;
  operator: Operator;
  onRename: (name: string) => void;
  collab: Collab;
  feed: TrackFeed;
  basemap: "online" | "offline";
  mode: Mode;
  onMode: (mode: Mode) => void;
  draft: Draft | null;
  onFinish: () => void;
  onCancel: () => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onDelete: () => void;
  onLabel: (id: string, label: string) => void;
  showAircraft: boolean;
  onToggleAircraft: (show: boolean) => void;
}

function Dot({ color }: { color: string }) {
  return <span className="dot" style={{ background: color }} aria-hidden />;
}

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`;
}

function LabelEditor(props: { label: string; onLabel: (label: string) => void; onDelete: () => void }) {
  const [label, setLabel] = useState(props.label);
  const save = () => label.trim() !== props.label && props.onLabel(label.trim());
  return (
    <form
      className="annotation-edit"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <input
        aria-label="Label"
        placeholder="Label"
        value={label}
        maxLength={120}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={save}
      />
      <button type="button" className="danger" onClick={props.onDelete}>
        Delete
      </button>
    </form>
  );
}

function CallsignInput(props: { name: string; onRename: (name: string) => void }) {
  const [name, setName] = useState(props.name);
  return (
    <input
      aria-label="Your callsign"
      className="callsign"
      value={name}
      maxLength={32}
      onChange={(e) => setName(e.target.value)}
      onBlur={() => props.onRename(name.trim())}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

function AnnotationRow(props: {
  a: Annotation;
  selected: boolean;
  selectedBy: Operator[];
  onSelect: () => void;
  onDelete: () => void;
  onLabel: (label: string) => void;
}) {
  const { a, selected } = props;

  return (
    <li className={selected ? "annotation selected" : "annotation"}>
      <button type="button" className="annotation-main" onClick={props.onSelect}>
        <Dot color={a.color} />
        <span className="annotation-title">{a.label || `Untitled ${KIND_LABEL[a.kind].toLowerCase()}`}</span>
        <span className="muted">{KIND_LABEL[a.kind]}</span>
      </button>
      <div className="annotation-meta muted">
        by {a.createdBy}
        {props.selectedBy.map((op) => (
          <span key={op.id} className="tag" style={{ borderColor: op.color, color: op.color }}>
            {op.name}
          </span>
        ))}
      </div>
      {selected && (
        // Keyed by the shared label so a remote rename resets the field.
        <LabelEditor key={a.label} label={a.label} onLabel={props.onLabel} onDelete={props.onDelete} />
      )}
    </li>
  );
}

export function Sidebar(props: SidebarProps) {
  const { collab, feed, operator, draft } = props;
  const now = useNow(1000);

  const status = feed.status;
  const aircraft = feed.snapshot?.tracks.length ?? 0;
  const linkState = collab.status === "connected" ? (collab.synced ? "Live" : "Syncing") : collab.status === "connecting" ? "Connecting" : "Offline";

  return (
    <aside className="sidebar">
      <header>
        <h1>
          Nizam <span className="muted">operational map</span>
        </h1>
        <div className="row">
          <span className={`badge ${collab.synced ? "ok" : "warn"}`} data-testid="collab-status">
            {linkState}
          </span>
          <span className="muted">room {props.room}</span>
        </div>
      </header>

      <section>
        <h2>Operators ({collab.peers.length + 1})</h2>
        <ul className="operators" data-testid="operators">
          <li>
            <Dot color={operator.color} />
            <CallsignInput key={operator.name} name={operator.name} onRename={props.onRename} />
            <span className="muted">you</span>
          </li>
          {collab.peers.map((p) => (
            <li key={p.clientId}>
              <Dot color={p.operator.color} />
              <span>{p.operator.name}</span>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>Draw</h2>
        <div className="tools" role="toolbar" aria-label="Drawing tools">
          {TOOLS.map((t) => (
            <button
              key={t.mode}
              type="button"
              aria-pressed={props.mode === t.mode}
              className={props.mode === t.mode ? "active" : ""}
              onClick={() => props.onMode(t.mode)}
              title={`${t.label} (${t.key})`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {draft && draft.kind !== "point" && (
          <div className="row draft">
            <span className="muted">
              {draft.vertices.length} vertices. Double-click or Enter to finish, Esc to cancel.
            </span>
            <button type="button" disabled={!canFinish(draft)} onClick={props.onFinish}>
              Finish
            </button>
            <button type="button" onClick={props.onCancel}>
              Cancel
            </button>
          </div>
        )}
      </section>

      <section className="grow">
        <h2>Annotations ({collab.annotations.length})</h2>
        {collab.annotations.length === 0 ? (
          <p className="muted">Nothing drawn yet. Pick a tool and click on the map.</p>
        ) : (
          <ul className="annotations" data-testid="annotations">
            {collab.annotations.map((a) => (
              <AnnotationRow
                key={a.id}
                a={a}
                selected={a.id === props.selectedId}
                selectedBy={collab.peers.filter((p) => p.selection === a.id).map((p) => p.operator)}
                onSelect={() => props.onSelect(a.id === props.selectedId ? null : a.id)}
                onDelete={props.onDelete}
                onLabel={(label) => props.onLabel(a.id, label)}
              />
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2>Air picture</h2>
        <label className="row">
          <input type="checkbox" checked={props.showAircraft} onChange={(e) => props.onToggleAircraft(e.target.checked)} />
          <span>
            Aircraft <span data-testid="aircraft-count">{aircraft}</span>
          </span>
        </label>
        <p className="muted feed" data-testid="feed-status">
          {!feed.connected && "API unreachable, retrying. "}
          {status && (
            <>
              Source {status.source}: {status.state.replace("_", " ")}
              {status.lastSuccessAt ? `, updated ${ago(now - status.lastSuccessAt)}` : ""}
              {status.state !== "ok" && status.lastError ? `. ${status.lastError}` : ""}
            </>
          )}
        </p>
        <p className="muted">Basemap: {props.basemap === "online" ? "OpenFreeMap" : "offline (bundled)"}</p>
      </section>
    </aside>
  );
}
