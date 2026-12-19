"use client";

import { canEditAnnotation, type Annotation, type AnnotationKind, type Operator, type RoomAccess } from "@nizam/core";
import { ChevronDown, Eye, LogOut, MapPin, MousePointer2, Pencil, Shield, Spline, Square, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { accessLabel, classificationLabel, panelsFor, regionLabel, roleLabel, type Me, type PanelId, type RoomInfo } from "@/lib/access";
import { canFinish, type Draft } from "@/lib/draft";
import type { Collab } from "@/lib/useCollab";
import type { TrackFeed } from "@/lib/useTracks";
import { cn } from "@/lib/utils";
import { ClassificationBanner } from "./ClassificationBanner";

export type Mode = "select" | AnnotationKind;

const TOOLS: Array<{ mode: Mode; label: string; key: string; icon: ReactNode }> = [
  { mode: "select", label: "Select", key: "V", icon: <MousePointer2 /> },
  { mode: "point", label: "Point", key: "P", icon: <MapPin /> },
  { mode: "line", label: "Line", key: "L", icon: <Spline /> },
  { mode: "polygon", label: "Area", key: "G", icon: <Square /> },
];

const KIND_LABEL: Record<AnnotationKind, string> = { point: "Point", line: "Line", polygon: "Area" };

interface SidebarProps {
  room: RoomInfo;
  rooms: RoomInfo[];
  access: RoomAccess;
  me: Me;
  operator: Operator;
  onSignOut: () => void;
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
  onClearAll: () => void;
  showAircraft: boolean;
  onToggleAircraft: (show: boolean) => void;
}

function Dot({ color }: { color: string }) {
  return <span className="inline-block size-2.5 flex-none rounded-full" style={{ background: color }} aria-hidden />;
}

function Section({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("border-b px-4 py-3", className)}>
      <h2 className="text-muted-foreground mb-2 text-xs font-semibold tracking-wider uppercase">{title}</h2>
      {children}
    </section>
  );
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
      className="mt-1.5 ml-4 flex gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <Input aria-label="Label" placeholder="Label" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} onBlur={save} />
      <Button type="button" variant="outline" size="sm" className="border-destructive/60 text-destructive" onClick={props.onDelete}>
        <Trash2 />
        Delete
      </Button>
    </form>
  );
}

function AnnotationRow(props: {
  a: Annotation;
  selected: boolean;
  editable: boolean;
  selectedBy: Operator[];
  onSelect: () => void;
  onDelete: () => void;
  onLabel: (label: string) => void;
}) {
  const { a, selected } = props;
  return (
    <li className={cn("rounded-md px-1.5 py-1", selected && "bg-secondary")}>
      <button type="button" className="flex w-full cursor-pointer items-center gap-2 py-0.5 text-left" onClick={props.onSelect}>
        <Dot color={a.color} />
        <span className="flex-1 truncate">{a.label || `Untitled ${KIND_LABEL[a.kind].toLowerCase()}`}</span>
        <span className="text-muted-foreground text-xs">{KIND_LABEL[a.kind]}</span>
      </button>
      <div className="text-muted-foreground flex flex-wrap gap-1.5 pl-4 text-xs">
        by {a.createdBy}
        {props.selectedBy.map((op) => (
          <span key={op.id} className="rounded border px-1 text-[11px]" style={{ borderColor: op.color, color: op.color }}>
            {op.name}
          </span>
        ))}
      </div>
      {selected &&
        (props.editable ? (
          // Keyed by the shared label so a remote rename resets the field.
          <LabelEditor key={a.label} label={a.label} onLabel={props.onLabel} onDelete={props.onDelete} />
        ) : (
          <p className="text-muted-foreground mt-1 pl-4 text-xs" data-testid="not-editable">
            Only {a.createdBy} or a supervisor can change this.
          </p>
        ))}
    </li>
  );
}

function RoomSwitcher({ room, rooms }: { room: RoomInfo; rooms: RoomInfo[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="xs" className="text-muted-foreground" data-testid="room-switcher">
          room {room.name}
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Rooms you can open</DropdownMenuLabel>
        {rooms.map((r) => (
          <DropdownMenuItem key={r.name} asChild>
            <a href={`/?room=${encodeURIComponent(r.name)}`} className="flex justify-between gap-2">
              <span className="truncate">{r.title ?? r.name}</span>
              <span className="text-muted-foreground text-[10px]">{classificationLabel(r.classification)}</span>
            </a>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <p className="text-muted-foreground px-2 py-1 text-xs">Any other name in ?room= opens an unclassified map.</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The operator's side panel, composed per role: what they can't do isn't
 * offered (no drawing tools for viewers, supervision only for supervisors, the
 * air picture only with a need-to-know for it).
 */
export function Sidebar(props: SidebarProps) {
  const { collab, feed, operator, draft, access, me, room } = props;
  const now = useNow(1000);
  const panels = panelsFor({ access, scope: feed.scope });

  const status = feed.status;
  const aircraft = feed.snapshot?.tracks.length ?? 0;
  const linkState = collab.status === "connected" ? (collab.synced ? "Live" : "Syncing") : collab.status === "connecting" ? "Connecting" : "Offline";
  const airRegions = [...new Set(feed.scope.filter((s) => s.endsWith(":air")).map((s) => s.split(":")[0]!))];

  const sections: Record<PanelId, () => ReactNode> = {
    operators: () => (
      <Section title={`Operators (${collab.peers.length + 1})`} key="operators">
        <ul className="space-y-1" data-testid="operators">
          <li className="flex items-center gap-2">
            <Dot color={operator.color} />
            <span>{operator.name}</span>
            <span className="text-muted-foreground text-xs">you</span>
          </li>
          {collab.peers.map((p) => (
            <li key={p.clientId} className="flex items-center gap-2">
              <Dot color={p.operator.color} />
              <span>{p.operator.name}</span>
            </li>
          ))}
        </ul>
      </Section>
    ),
    draw: () => (
      <Section title="Draw" key="draw">
        <div className="flex flex-wrap gap-1.5" role="toolbar" aria-label="Drawing tools">
          {TOOLS.map((t) => (
            <Button
              key={t.mode}
              type="button"
              size="xs"
              variant={props.mode === t.mode ? "default" : "secondary"}
              aria-pressed={props.mode === t.mode}
              onClick={() => props.onMode(t.mode)}
              title={`${t.label} (${t.key})`}
            >
              {t.icon}
              {t.label}
            </Button>
          ))}
        </div>
        {draft && draft.kind !== "point" && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground text-xs">{draft.vertices.length} vertices. Double-click or Enter to finish, Esc to cancel.</span>
            <Button type="button" size="xs" variant="secondary" disabled={!canFinish(draft)} onClick={props.onFinish}>
              Finish
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={props.onCancel}>
              Cancel
            </Button>
          </div>
        )}
      </Section>
    ),
    annotations: () => (
      <Section title={`Annotations (${collab.annotations.length})`} key="annotations" className="flex-1">
        {collab.annotations.length === 0 ? (
          <p className="text-muted-foreground text-xs">{access.draw ? "Nothing drawn yet. Pick a tool and click on the map." : "Nothing drawn yet."}</p>
        ) : (
          <ul className="space-y-0.5" data-testid="annotations">
            {collab.annotations.map((a) => (
              <AnnotationRow
                key={a.id}
                a={a}
                selected={a.id === props.selectedId}
                editable={canEditAnnotation(access, operator.id, a)}
                selectedBy={collab.peers.filter((p) => p.selection === a.id).map((p) => p.operator)}
                onSelect={() => props.onSelect(a.id === props.selectedId ? null : a.id)}
                onDelete={props.onDelete}
                onLabel={(label) => props.onLabel(a.id, label)}
              />
            ))}
          </ul>
        )}
      </Section>
    ),
    supervision: () => (
      <Section title="Supervision" key="supervision">
        <div className="space-y-2" data-testid="supervision">
          <p className="text-muted-foreground text-xs">You can change or remove anyone&apos;s annotations in this room.</p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="border-destructive/60 text-destructive"
            disabled={collab.annotations.length === 0}
            onClick={() => {
              if (window.confirm(`Remove all ${collab.annotations.length} annotations from room ${room.name} for everyone?`)) props.onClearAll();
            }}
          >
            <Trash2 />
            Clear the map
          </Button>
        </div>
      </Section>
    ),
    air: () => (
      <Section title="Air picture" key="air">
        <label className="flex items-center gap-2">
          <input type="checkbox" className="accent-primary" checked={props.showAircraft} onChange={(e) => props.onToggleAircraft(e.target.checked)} />
          <span>
            Aircraft <span data-testid="aircraft-count">{aircraft}</span>
          </span>
        </label>
        <p className="text-muted-foreground mt-1 text-xs" data-testid="air-scope">
          {airRegions.includes("outside") ? "All regions" : airRegions.map(regionLabel).join(", ")}
        </p>
        <p className="text-muted-foreground my-1.5 text-xs" data-testid="feed-status">
          {!feed.connected && "API unreachable, retrying. "}
          {status && (
            <>
              Source {status.source}: {status.state.replace("_", " ")}
              {status.lastSuccessAt ? `, updated ${ago(now - status.lastSuccessAt)}` : ""}
              {status.state !== "ok" && status.lastError ? `. ${status.lastError}` : ""}
            </>
          )}
        </p>
        <p className="text-muted-foreground text-xs">Basemap: {props.basemap === "online" ? "OpenFreeMap" : "offline (bundled)"}</p>
      </Section>
    ),
  };

  return (
    <aside className="bg-card flex min-h-0 flex-col overflow-y-auto border-r" data-testid="sidebar">
      <ClassificationBanner level={room.classification} />
      <header className="border-b px-4 py-3">
        <h1 className="mb-1.5 text-lg font-semibold tracking-wide">
          Nizam <span className="text-muted-foreground text-xs font-normal">operational map</span>
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={collab.synced ? "success" : "warning"} data-testid="collab-status">
            {linkState}
          </Badge>
          <RoomSwitcher room={room} rooms={props.rooms} />
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" data-testid="room-access">
            {access.admin ? <Shield /> : access.draw ? <Pencil /> : <Eye />}
            {accessLabel(access)}
          </Badge>
          {room.region ? <Badge variant="secondary">{regionLabel(room.region)}</Badge> : null}
          {room.compartments?.map((c) => (
            <Badge key={c} variant="secondary">
              {c}
            </Badge>
          ))}
        </div>
        <div className="mt-3 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div data-testid="signed-in-as" title={me.username} className="truncate">
              {operator.name}
            </div>
            <div className="text-muted-foreground text-xs" data-testid="profile">
              {roleLabel(me.roles)} · {classificationLabel(me.clearance)} · {me.regions.map(regionLabel).join(", ") || "no regions"}
            </div>
          </div>
          <Button type="button" size="xs" variant="secondary" onClick={props.onSignOut}>
            <LogOut />
            Sign out
          </Button>
        </div>
      </header>
      {panels.map((id) => sections[id]())}
    </aside>
  );
}
