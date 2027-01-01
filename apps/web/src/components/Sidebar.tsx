"use client";

import {
  canEditAnnotation,
  levelLabel,
  portion,
  SEVERITIES,
  type AnnotationKind,
  type Level,
  type Operator,
  type RoomAccess,
  type Severity,
} from "@nizam/core";
import { ChevronDown, Eye, Map as MapIcon, History, LogOut, MapPin, MousePointer2, Pause, Pencil, Play, ScrollText, Shield, Spline, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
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
import { relabelOptions, roomLevel } from "@/lib/layers";
import type { Collab, LabelledAnnotation } from "@/lib/useCollab";
import type { Analysis } from "@/lib/useAnalysis";
import type { Bundles } from "@/lib/useBundles";
import type { Coas } from "@/lib/useCoas";
import type { Reviews } from "@/lib/useReviews";
import { SPEEDS, type Replay } from "@/lib/useReplay";
import type { TrackFeed } from "@/lib/useTracks";
import { cn } from "@/lib/utils";
import { ClassificationBanner } from "./ClassificationBanner";
import { AnalysisPanel } from "./AnalysisPanel";
import { BundlePanel } from "./BundlePanel";
import { CoaPanel } from "./CoaPanel";
import { ReviewPanel } from "./ReviewPanel";
import { clockTime, LOCALE_NAMES, LOCALES, timeAgo, useI18n, type Locale } from "@/lib/i18n";
import type { DenseChoice } from "@/lib/denseLayers";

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
  /** The map tile package kept on this device (Plan 13), if any. */
  tilePackage: { name: string; size: number; from: "device" | "site" } | null;
  tileError: string | null;
  sitePackages: { name: string; size: number }[];
  tilesBusy: boolean;
  onLoadTiles: (file: File) => void;
  onSiteTiles: (pkg: { name: string; size: number }) => void;
  onKeepTiles: () => void;
  onRemoveTiles: () => void;
  mode: Mode;
  onMode: (mode: Mode) => void;
  draft: Draft | null;
  onFinish: () => void;
  onCancel: () => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onDelete: () => void;
  onLabel: (id: string, label: string) => void;
  /** Changes an annotation's security label (within its document's range). */
  onRelabel: (id: string, classification: Level) => void;
  /** Makes an area a geofence with this severity, or an ordinary area again (null). */
  onGeofence: (id: string, severity: Severity | null) => void;
  /** Labels this operator may draw at here, and the one new annotations get. */
  drawable: Level[];
  marking: Level | null;
  onMarking: (level: Level) => void;
  /** Aggregate classification of what's on screen, for the banner. */
  onScreen: Level;
  onClearAll: () => void;
  showAircraft: boolean;
  onToggleAircraft: (show: boolean) => void;
  /** GPU layers for a dense picture (Plan 17). */
  dense: DenseChoice;
  onDense: (choice: DenseChoice) => void;
  showQuakes: boolean;
  onToggleQuakes: (show: boolean) => void;
  /** Replay of the recorded air picture (Plan 16). */
  replay: Replay;
  /** The room's courses of action (Plan 11). */
  coas: Coas;
  /** Stepping through a plan's timeline (Plan 11): which plan, and the moment shown; null when not. */
  follow: { coaId: string; at: number } | null;
  onFollow: (follow: { coaId: string; at: number } | null) => void;
  /** Scores and wargames of the room's plans (Plan 12). */
  analysis: Analysis;
  /** No network: the room's details and sign-in come from what this device kept (Plan 13). */
  offline?: boolean;
  /** Air-gap export and import (Plan 14), for supervisors. */
  bundles: Bundles;
  /** The room's after-action reviews (Plan 16). */
  reviews: Reviews;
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

/** A security label picker. */
function LevelSelect(props: { label: string; value: Level; options: Level[]; onChange: (level: Level) => void; testId?: string }) {
  return (
    <select
      aria-label={props.label}
      data-testid={props.testId}
      className="border-input bg-background h-7 rounded-md border px-1.5 text-xs"
      value={props.value}
      onChange={(e) => props.onChange(e.target.value as Level)}
    >
      {props.options.map((l) => (
        <option key={l} value={l}>
          {levelLabel(l)}
        </option>
      ))}
    </select>
  );
}

function LabelEditor(props: {
  label: string;
  classification: Level;
  levels: Level[];
  /** Areas can be geofences: null when it isn't one, undefined when it can't be. */
  geofence: Severity | null | undefined;
  onLabel: (label: string) => void;
  onRelabel: (level: Level) => void;
  onGeofence: (severity: Severity | null) => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const [label, setLabel] = useState(props.label);
  const save = () => label.trim() !== props.label && props.onLabel(label.trim());
  return (
    <form
      className="mt-1.5 ms-4 grid gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="flex gap-1.5">
        <Input aria-label={t("annotation.label")} placeholder={t("annotation.label")} value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} onBlur={save} />
        <Button type="button" variant="outline" size="sm" className="border-destructive/60 text-destructive" onClick={props.onDelete}>
          <Trash2 />
          {t("annotation.delete")}
        </Button>
      </div>
      {props.levels.length > 1 ? (
        <label className="text-muted-foreground flex items-center gap-2 text-xs">
          {t("annotation.marking")}
          <LevelSelect label={t("annotation.marking")} value={props.classification} options={props.levels} onChange={props.onRelabel} />
        </label>
      ) : null}
      {props.geofence !== undefined ? (
        <label className="text-muted-foreground flex items-center gap-2 text-xs">
          {t("annotation.geofence")}
          <select
            aria-label={t("annotation.geofence")}
            data-testid="geofence"
            className="border-input bg-background h-7 rounded-md border px-1.5 text-xs"
            value={props.geofence ?? "off"}
            onChange={(e) => props.onGeofence(e.target.value === "off" ? null : (e.target.value as Severity))}
          >
            <option value="off">{t("annotation.geofenceOff")}</option>
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {t("annotation.alert", { severity: t(`severity.${s}`) })}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </form>
  );
}

function AnnotationRow(props: {
  a: LabelledAnnotation;
  selected: boolean;
  editable: boolean;
  /** Labels it may be changed to. */
  levels: Level[];
  selectedBy: Operator[];
  onSelect: () => void;
  onDelete: () => void;
  onLabel: (label: string) => void;
  onRelabel: (level: Level) => void;
  onGeofence: (severity: Severity | null) => void;
}) {
  const { a, selected } = props;
  const { t } = useI18n();
  return (
    <li className={cn("rounded-md px-1.5 py-1", selected && "bg-secondary")}>
      <button type="button" className="flex w-full cursor-pointer items-center gap-2 py-0.5 text-left" onClick={props.onSelect}>
        <Dot color={a.color} />
        <span className="text-muted-foreground text-[11px] font-semibold" data-testid="portion-mark" title={levelLabel(a.classification)}>
          {portion(a.classification)}
        </span>
        <span className="flex-1 truncate">{a.label || t(`annotation.untitled.${a.kind}`)}</span>
        <span className="text-muted-foreground text-xs">{a.role === "geofence" ? t("annotation.geofence") : t(`tool.${a.kind}`)}</span>
      </button>
      <div className="text-muted-foreground flex flex-wrap gap-1.5 ps-4 text-xs">
        {t("annotation.by", { name: a.createdBy })}
        {props.selectedBy.map((op) => (
          <span key={op.id} className="rounded border px-1 text-[11px]" style={{ borderColor: op.color, color: op.color }}>
            {op.name}
          </span>
        ))}
      </div>
      {selected &&
        (props.editable ? (
          // Keyed by the shared label so a remote rename resets the field.
          <LabelEditor
            key={`${a.label}/${a.classification}/${a.role ?? ""}/${a.severity ?? ""}`}
            label={a.label}
            classification={a.classification}
            levels={props.levels}
            onLabel={props.onLabel}
            onRelabel={props.onRelabel}
            geofence={a.kind === "polygon" ? (a.role === "geofence" ? (a.severity ?? "warning") : null) : undefined}
            onGeofence={props.onGeofence}
            onDelete={props.onDelete}
          />
        ) : (
          <p className="text-muted-foreground mt-1 ps-4 text-xs" data-testid="not-editable">
            {t("annotation.notEditable", { name: a.createdBy })}
          </p>
        ))}
    </li>
  );
}

function RoomSwitcher({ room, rooms }: { room: RoomInfo; rooms: RoomInfo[] }) {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="xs" className="text-muted-foreground" data-testid="room-switcher">
          {t("room.name", { name: room.name })}
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>{t("rooms.title")}</DropdownMenuLabel>
        {rooms.map((r) => (
          <DropdownMenuItem key={r.name} asChild>
            <a href={`/?room=${encodeURIComponent(r.name)}`} className="flex justify-between gap-2">
              <span className="truncate">{r.title ?? r.name}</span>
              <span className="text-muted-foreground text-[10px]">{classificationLabel(r.classification)}</span>
            </a>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <p className="text-muted-foreground px-2 py-1 text-xs">{t("rooms.adhoc")}</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Load a map tile package from this device, or remove the one kept (Plan 13). */
function TilePackageControls(props: {
  pkg: { name: string; size: number; from: "device" | "site" } | null;
  error: string | null;
  site: { name: string; size: number }[];
  busy: boolean;
  onLoad: (file: File) => void;
  onSite: (pkg: { name: string; size: number }) => void;
  onKeep: () => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="mt-1 space-y-1">
      <div className="flex flex-wrap gap-1">
        <Button type="button" size="xs" variant="outline" onClick={() => input.current?.click()}>
          <MapIcon />
          {props.pkg ? t("tiles.replace") : t("tiles.load")}
        </Button>
        {props.pkg ? (
          <Button type="button" size="xs" variant="ghost" onClick={props.onRemove}>
            {t("tiles.remove")}
          </Button>
        ) : null}
        <input
          ref={input}
          type="file"
          accept=".pmtiles"
          className="hidden"
          aria-label={t("tiles.file")}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) props.onLoad(f);
          }}
        />
      </div>
      {props.site.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1" data-testid="site-tiles">
          <span className="text-muted-foreground text-[11px]">{t("tiles.site")}</span>
          {props.site
            .filter((p) => !(props.pkg?.from === "site" && props.pkg.name === p.name))
            .map((p) => (
              <Button key={p.name} type="button" size="xs" variant="outline" disabled={props.busy} onClick={() => props.onSite(p)}>
                {t("tiles.use", { name: p.name })}
              </Button>
            ))}
        </div>
      ) : null}
      <p className="text-muted-foreground text-[11px]">
        {props.pkg ? t(props.pkg.from === "site" ? "tiles.fromSite" : "tiles.kept", { size: (props.pkg.size / 1_048_576).toFixed(1) }) : t("tiles.about")}
      </p>
      {props.pkg?.from === "site" ? (
        <Button type="button" size="xs" variant="ghost" disabled={props.busy} onClick={props.onKeep} data-testid="tiles-keep">
          {t("tiles.keep")}
        </Button>
      ) : null}
      {props.error ? (
        <p role="alert" className="text-destructive text-[11px]" data-testid="tiles-error">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

/** Scrub or play the recorded air picture; the map follows. */
function ReplayControls({ replay }: { replay: Replay }) {
  const { t, locale } = useI18n();
  const clock = (at: number) => clockTime(locale, at);
  if (!replay.active) {
    return (
      <div className="mt-2">
        <Button type="button" size="xs" variant="outline" onClick={() => replay.start()} data-testid="replay-start">
          <History />
          {t("replay.start")}
        </Button>
        {replay.error ? <p className="text-destructive mt-1 text-xs">{replay.error}</p> : null}
      </div>
    );
  }
  const span = replay.span!;
  return (
    <div className="mt-2 space-y-1.5 rounded-md border border-amber-500/60 p-2" data-testid="replay">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium">{t("replay.start")}</span>
        <span className="tabular-nums" data-testid="replay-time">
          {clock(replay.at)}
        </span>
      </div>
      {replay.events.length > 0 ? (
        <div className="relative h-4" data-testid="replay-events" aria-label={t("replay.events")}>
          {replay.events.map((e, i) => (
            <button
              key={`${e.at}-${i}`}
              type="button"
              className={`absolute top-0 h-4 w-1.5 -translate-x-1/2 rounded-sm ${e.kind === "decision" ? "bg-sky-500" : e.severity === "critical" ? "bg-red-600" : "bg-amber-500"}`}
              style={{ left: `${((e.at - span.from) / Math.max(1, span.to - span.from)) * 100}%` }}
              title={`${clock(e.at)} ${e.text}`}
              aria-label={`${clock(e.at)} ${e.text}`}
              data-kind={e.kind}
              onClick={() => replay.seek(e.at)}
            />
          ))}
        </div>
      ) : null}
      <input
        type="range"
        className="accent-primary w-full"
        min={span.from}
        max={span.to}
        step={1_000}
        value={replay.at}
        onChange={(e) => replay.seek(Number(e.target.value))}
        aria-label={t("replay.time")}
      />
      <div className="flex items-center gap-1.5">
        <Button type="button" size="xs" variant="secondary" onClick={() => replay.setPlaying(!replay.playing)}>
          {replay.playing ? <Pause /> : <Play />}
          {replay.playing ? t("replay.pause") : t("replay.play")}
        </Button>
        <select
          className="border-input bg-background h-7 rounded-md border px-1.5 text-xs"
          value={replay.speed}
          onChange={(e) => replay.setSpeed(Number(e.target.value) as (typeof SPEEDS)[number])}
          aria-label={t("replay.speed")}
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <Button type="button" size="xs" variant="outline" className="ms-auto" onClick={replay.stop} data-testid="replay-stop">
          {t("replay.live")}
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        {t("replay.span", { from: clock(span.from), to: clock(span.to) })}
      </p>
      {replay.error ? <p className="text-destructive text-xs">{replay.error}</p> : null}
    </div>
  );
}

/**
 * The operator's side panel, composed per role: what they can't do isn't
 * offered (no drawing tools for viewers, supervision only for supervisors, the
 * air picture only with a need-to-know for it).
 */
export function Sidebar(props: SidebarProps) {
  const { t, locale, setLocale } = useI18n();
  const { collab, feed, operator, draft, access, me, room } = props;
  const now = useNow(1000);
  const since = (ms: number) => timeAgo(locale, ms);
  const panels = panelsFor({ access, scope: feed.scope });

  const status = feed.status;
  const aircraft = feed.snapshot?.tracks.length ?? 0;
  const linkState = t(collab.status === "connected" ? (collab.synced ? "link.live" : "link.syncing") : collab.status === "connecting" ? "link.connecting" : "link.offline");
  const airRegions = [...new Set(feed.scope.filter((s) => s.endsWith(":air")).map((s) => s.split(":")[0]!))];
  const withheld = feed.snapshot?.tracks.filter((t) => t.redacted?.length).length ?? 0;
  const level = roomLevel(room.classification);
  const administered = collab.annotations.filter((a) => collab.accessOf(a).admin).length;

  const sections: Record<PanelId, () => ReactNode> = {
    operators: () => (
      <Section title={t("section.operators", { count: collab.peers.length + 1 })} key="operators">
        <ul className="space-y-1" data-testid="operators">
          <li className="flex items-center gap-2">
            <Dot color={operator.color} />
            <span>{operator.name}</span>
            <span className="text-muted-foreground text-xs">{t("you")}</span>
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
      <Section title={t("section.draw")} key="draw">
        <div className="flex flex-wrap gap-1.5" role="toolbar" aria-label={t("draw.tools")}>
          {TOOLS.map((tool) => (
            <Button
              key={tool.mode}
              type="button"
              size="xs"
              variant={props.mode === tool.mode ? "default" : "secondary"}
              aria-pressed={props.mode === tool.mode}
              onClick={() => props.onMode(tool.mode)}
              title={`${t(`tool.${tool.mode}`)} (${tool.key})`}
            >
              {tool.icon}
              {t(`tool.${tool.mode}`)}
            </Button>
          ))}
        </div>
        {props.marking ? (
          <label className="text-muted-foreground mt-2 flex items-center gap-2 text-xs">
            {t("draw.markAs")}
            <LevelSelect label={t("draw.markAs")} testId="mark-as" value={props.marking} options={props.drawable} onChange={props.onMarking} />
          </label>
        ) : null}
        {draft && draft.kind !== "point" && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground text-xs">{t("draw.vertices", { count: draft.vertices.length })}</span>
            <Button type="button" size="xs" variant="secondary" disabled={!canFinish(draft)} onClick={props.onFinish}>
              {t("draw.finish")}
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={props.onCancel}>
              {t("draw.cancel")}
            </Button>
          </div>
        )}
      </Section>
    ),
    annotations: () => (
      <Section title={t("section.annotations", { count: collab.annotations.length })} key="annotations" className="flex-1">
        {collab.annotations.length === 0 ? (
          <p className="text-muted-foreground text-xs">{access.draw ? t("annotations.emptyDraw") : t("annotations.empty")}</p>
        ) : (
          <ul className="space-y-0.5" data-testid="annotations">
            {collab.annotations.map((a) => (
              <AnnotationRow
                key={a.id}
                a={a}
                selected={a.id === props.selectedId}
                editable={canEditAnnotation(collab.accessOf(a), operator.id, a)}
                levels={relabelOptions(level, a.layer)}
                selectedBy={collab.peers.filter((p) => p.selection === a.id).map((p) => p.operator)}
                onSelect={() => props.onSelect(a.id === props.selectedId ? null : a.id)}
                onDelete={props.onDelete}
                onLabel={(label) => props.onLabel(a.id, label)}
                onRelabel={(l) => props.onRelabel(a.id, l)}
                onGeofence={(sev) => props.onGeofence(a.id, sev)}
              />
            ))}
          </ul>
        )}
      </Section>
    ),
    coas: () => (
      <Section title={t("section.coas", { count: props.coas.coas.length })} key="coas">
        <CoaPanel
          doc={collab.doc}
          coas={props.coas}
          access={access}
          me={{ sub: me.sub, name: operator.name }}
          annotations={collab.annotations.filter((a) => !a.layer).map((a) => ({ id: a.id, label: a.label, kind: KIND_LABEL[a.kind] }))}
          selectedId={props.selectedId}
          onSelect={(id) => props.onSelect(id)}
          follow={props.follow}
          onFollow={props.onFollow}
        />
      </Section>
    ),
    compare: () => (
      <Section title={t("section.compare")} key="compare">
        <AnalysisPanel doc={collab.doc} coas={props.coas} analysis={props.analysis} access={access} me={{ sub: me.sub, name: operator.name }} room={room.name} roomLevel={level} />
      </Section>
    ),
    reviews: () => (
      <Section title={t("section.reviews", { count: props.reviews.reviews.length })} key="reviews">
        <ReviewPanel
          doc={collab.doc}
          reviews={props.reviews}
          access={access}
          room={room.name}
          roomLevel={level}
          me={{ sub: me.sub, name: operator.name }}
          onReplay={(at) => (props.replay.active ? props.replay.seek(at) : props.replay.start(at))}
        />
      </Section>
    ),
    supervision: () => (
      <Section title={t("section.supervision")} key="supervision">
        <div className="space-y-2" data-testid="supervision">
          <p className="text-muted-foreground text-xs">{t("supervision.about")}</p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="border-destructive/60 text-destructive"
            disabled={administered === 0}
            onClick={() => {
              if (window.confirm(t("supervision.confirmClear", { count: administered, room: room.name }))) props.onClearAll();
            }}
          >
            <Trash2 />
            {t("supervision.clear")}
          </Button>
          <BundlePanel bundles={props.bundles} />
        </div>
      </Section>
    ),
    air: () => (
      <Section title={t("section.air")} key="air">
        <label className="flex items-center gap-2">
          <input type="checkbox" className="accent-primary" checked={props.showAircraft} onChange={(e) => props.onToggleAircraft(e.target.checked)} />
          <span>
            {t("air.aircraft")} <span data-testid="aircraft-count">{aircraft}</span>
          </span>
        </label>
        <p className="text-muted-foreground mt-1 text-xs" data-testid="air-scope">
          {airRegions.includes("outside") ? t("air.allRegions") : airRegions.map(regionLabel).join(", ")}
        </p>
        {withheld > 0 ? (
          <p className="text-muted-foreground mt-1 text-xs" data-testid="withheld-count">
            {t("air.withheld", { count: withheld })}
          </p>
        ) : null}
        <p className="text-muted-foreground my-1.5 text-xs" data-testid="feed-status">
          {!feed.connected && `${feed.problem ? t("air.retrying", { problem: feed.problem }) : t("air.unreachable")} `}
          {status && (
            <>
              {t("feed.source", { source: status.source, state: t(`feed.state.${status.state}`) })}
              {status.lastSuccessAt ? `, ${t("feed.updated", { ago: since(now - status.lastSuccessAt) })}` : ""}
              {status.state !== "ok" && status.lastError ? `. ${status.lastError}` : ""}
            </>
          )}
        </p>
        <p className="text-muted-foreground text-xs" data-testid="basemap">
          {props.tilePackage ? t("basemap.package", { name: props.tilePackage.name }) : t(props.basemap === "online" ? "basemap.online" : "basemap.offline")}
        </p>
        <TilePackageControls
          pkg={props.tilePackage}
          error={props.tileError}
          site={props.sitePackages}
          busy={props.tilesBusy}
          onLoad={props.onLoadTiles}
          onSite={props.onSiteTiles}
          onKeep={props.onKeepTiles}
          onRemove={props.onRemoveTiles}
        />
        <fieldset className="mt-2 space-y-0.5 text-xs" data-testid="dense-layers">
          <legend className="text-muted-foreground mb-0.5 font-medium">{t("dense.title")}</legend>
          {(["heatmap", "hexagons", "paths", "threeD"] as const).map((k) => (
            <label key={k} className="flex items-center gap-2">
              <input type="checkbox" className="accent-primary" checked={props.dense[k]} onChange={(e) => props.onDense({ ...props.dense, [k]: e.target.checked })} />
              <span>{t(`dense.${k}`)}</span>
            </label>
          ))}
        </fieldset>
        <ReplayControls replay={props.replay} />
      </Section>
    ),
    alerts: () => (
      <Section title={t("section.alerts", { count: feed.alerts.length + feed.anomalies.length })} key="alerts">
        {feed.alerts.length === 0 ? (
          <p className="text-muted-foreground text-xs">{t("alerts.none")}</p>
        ) : (
          <ul className="max-h-48 space-y-1 overflow-y-auto" data-testid="alerts" tabIndex={0} aria-label={t("alerts.label")}>
            {feed.alerts.map((al) => (
              <li key={al.id} className="text-xs">
                <Badge variant={al.severity === "critical" ? "destructive" : al.severity === "warning" ? "warning" : "secondary"} className="me-1.5">
                  {t(`severity.${al.severity}`)}
                </Badge>
                <span className="text-muted-foreground">{portion(al.classification)} </span>
                {t("alerts.entered", { track: al.track.callsign ?? al.track.id.toUpperCase(), geofence: al.geofence.label || t("alerts.unnamed") })}
                <span className="text-muted-foreground">
                  {" "}
                  · {t("room.name", { name: al.geofence.room })} · {since(now - al.time)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {feed.anomalies.length > 0 ? (
          <>
            <p className="text-muted-foreground mt-2 mb-1 text-xs font-medium">{t("anomalies.title", { count: feed.anomalies.length })}</p>
            <ul className="max-h-48 space-y-1 overflow-y-auto" data-testid="anomalies" tabIndex={0} aria-label={t("anomalies.label")}>
              {feed.anomalies.map((an) => (
                <li key={an.id} className="text-xs" data-kind={an.kind}>
                  <Badge variant={an.severity === "critical" ? "destructive" : an.severity === "warning" ? "warning" : "secondary"} className="me-1.5">
                    {t(`severity.${an.severity}`)}
                  </Badge>
                  <span className="text-muted-foreground">{portion(an.classification)} </span>
                  {an.track ? `${an.track.callsign ?? an.track.id.toUpperCase()} ` : `${t("anomaly.feed", { source: an.source })} `}
                  {t(`anomaly.${an.kind}`)}
                  <span className="text-muted-foreground">
                    {" "}
                    · {an.detail} · {since(now - an.time)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </Section>
    ),
    hazards: () => {
      const quakes = feed.quakes;
      return (
        <Section title={t("section.hazards")} key="hazards">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-primary" checked={props.showQuakes} onChange={(e) => props.onToggleQuakes(e.target.checked)} />
            <span>
              {t("hazards.quakes")} <span data-testid="quake-count">{quakes?.snapshot?.quakes.length ?? 0}</span>
            </span>
          </label>
          <p className="text-muted-foreground my-1.5 text-xs" data-testid="quake-status">
            {quakes
              ? `${t("feed.source", { source: quakes.status.source, state: t(`feed.state.${quakes.status.state}`) })}${quakes.status.lastSuccessAt ? `, ${t("feed.updated", { ago: since(now - quakes.status.lastSuccessAt) })}` : ""}`
              : t("hazards.none")}
          </p>
        </Section>
      );
    },
  };

  return (
    <aside className="bg-card flex min-h-0 flex-col overflow-y-auto border-e" data-testid="sidebar">
      {/* Marked with the highest classification of what's on screen. */}
      <ClassificationBanner level={props.onScreen} />
      <header className="border-b px-4 py-3">
        <h1 className="mb-1.5 text-lg font-semibold tracking-wide">
          {t("app.name")} <span className="text-muted-foreground text-xs font-normal">{t("app.tagline")}</span>
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={collab.synced ? "success" : "warning"} data-testid="collab-status">
            {linkState}
          </Badge>
          <RoomSwitcher room={room} rooms={props.rooms} />
        </div>
        {props.offline ? (
          <p className="mt-1 text-[11px] font-medium text-amber-600" data-testid="offline-start">
            {t("offline.start")}
          </p>
        ) : null}
        {!collab.synced && collab.status !== "connected" && (collab.localLoaded || collab.unsynced > 0) ? (
          <p className="text-muted-foreground mt-1 text-[11px]" data-testid="offline-note">
            {t("offline.copy")}{" "}
            {collab.unsynced === 0 ? t("offline.edits.none") : collab.unsynced === 1 ? t("offline.edits.one") : t("offline.edits.many", { count: collab.unsynced })}
          </p>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" data-testid="room-access">
            {access.admin ? <Shield /> : access.draw ? <Pencil /> : <Eye />}
            {accessLabel(access)}
          </Badge>
          <Badge variant="secondary" data-testid="room-classification" title="The room's classification">
            {t("room.classification", { level: classificationLabel(room.classification) })}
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
              {roleLabel(me.roles)} · {classificationLabel(me.clearance)} · {me.regions.map(regionLabel).join(", ") || t("profile.noRegions")}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <Button type="button" size="xs" variant="secondary" onClick={props.onSignOut}>
              <LogOut />
              {t("signout")}
            </Button>
            <select
              className="border-input bg-background h-6 rounded border px-1 text-[11px]"
              value={locale}
              aria-label={t("language")}
              data-testid="language"
              onChange={(e) => setLocale(e.target.value as Locale)}
            >
              {LOCALES.map((l) => (
                <option key={l} value={l} lang={l}>
                  {LOCALE_NAMES[l]}
                </option>
              ))}
            </select>
            {me.mayReadAudit ? (
              <Button asChild size="xs" variant="outline">
                <a href={`/audit?room=${encodeURIComponent(room.name)}`} data-testid="audit-link">
                  <ScrollText />
                  {t("audit.link")}
                </a>
              </Button>
            ) : null}
          </div>
        </div>
      </header>
      {panels.map((id) => sections[id]())}
    </aside>
  );
}
