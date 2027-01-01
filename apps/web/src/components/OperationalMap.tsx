"use client";

import {
  addAnnotation,
  annotationsToFeatureCollection,
  displayPath,
  canEditAnnotation,
  highest,
  levelLabel,
  portion,
  removeAnnotation,
  quakesToFeatureCollection,
  tracksToFeatureCollection,
  updateAnnotation,
  type LabelledTrackField,
  type Level,
  type LngLat,
  type Operator,
  type Quake,
  type RoomAccess,
  type Track,
  planMoment,
} from "@nizam/core";
import {
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  ScaleControl,
  setWorkerUrl,
  type GeoJSONSource,
  type MapLayerMouseEvent,
  type MapMouseEvent,
} from "maplibre-gl";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatAltitude, formatHeading, formatSpeed } from "bayt-al-hikma/format";
import { normalizeLon } from "bayt-al-hikma/geo";
import { aircraftIcon, altitudeColor } from "@/lib/aircraft";
import { DEFAULT_BOUNDS, OFFLINE_STYLE, WORKER_URL, apiUrl, mapStyle } from "@/lib/config";
import { addVertex, canFinish, draftPreview, startDraft, undoVertex, type Draft } from "@/lib/draft";
import { offlineStyle } from "@/lib/offline-style";
import { classificationLabel, roleLabel, type LayerInfo, type Me, type RoomInfo } from "@/lib/access";
import { drawableLevels, roomLevel } from "@/lib/layers";
import { useAccess } from "@/lib/useAccess";
import { useCollab } from "@/lib/useCollab";
import { useAnalysis } from "@/lib/useAnalysis";
import { useBundles } from "@/lib/useBundles";
import { useCoas } from "@/lib/useCoas";
import { useReviews } from "@/lib/useReviews";
import { useReplay } from "@/lib/useReplay";
import { useTracks } from "@/lib/useTracks";
import { Button } from "@/components/ui/button";
import { useAuth } from "./AuthProvider";
import { Loading, NoticeCard } from "./Screen";
import { Sidebar, type Mode } from "./Sidebar";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { packageStyle } from "@/lib/tilePackages";
import { useTilePackage } from "@/lib/useTilePackage";
import { aircraftInThreeD, densityPoints, drawablePaths, drawablePaths3d, extendPaths, type TrackPath } from "@/lib/densePicture";
import type { DenseChoice } from "@/lib/denseLayers";
import type { MapLibreOverlay } from "@deck.gl/maplibre";

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const ANNOTATION_LAYERS = ["annotations-fill", "annotations-line", "annotations-point"];

/** Adds our sources and layers. Runs on every style load, including a fallback swap. */
function installLayers(map: MapLibreMap) {
  if (!map.hasImage("aircraft")) map.addImage("aircraft", aircraftIcon(), { sdf: true, pixelRatio: 2 });

  map.addSource("annotations", { type: "geojson", data: EMPTY });
  map.addSource("draft", { type: "geojson", data: EMPTY });
  map.addSource("tracks", { type: "geojson", data: EMPTY });
  map.addSource("trail", { type: "geojson", data: EMPTY });
  map.addSource("quakes", { type: "geojson", data: EMPTY });

  map.addLayer({
    id: "annotations-fill",
    type: "fill",
    source: "annotations",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": ["get", "color"], "fill-opacity": 0.18 },
  });
  map.addLayer({
    id: "annotations-selected",
    type: "line",
    source: "annotations",
    filter: ["==", ["get", "id"], ""],
    paint: { "line-color": "#ffffff", "line-width": 6, "line-opacity": 0.6 },
  });
  // The drawings of the plan phase being stepped through (Plan 11).
  map.addLayer({
    id: "annotations-phase",
    type: "line",
    source: "annotations",
    filter: ["in", ["get", "id"], ["literal", []]],
    paint: { "line-color": "#f4a261", "line-width": 8, "line-opacity": 0.75 },
  });
  map.addLayer({
    id: "annotations-phase-point",
    type: "circle",
    source: "annotations",
    filter: ["all", ["==", ["geometry-type"], "Point"], ["in", ["get", "id"], ["literal", []]]],
    paint: { "circle-radius": 13, "circle-color": "#f4a261", "circle-opacity": 0.5 },
  });
  map.addLayer({
    id: "annotations-line",
    type: "line",
    source: "annotations",
    filter: ["!=", ["geometry-type"], "Point"],
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": ["get", "color"], "line-width": 2.5 },
  });
  // Geofences: a dashed red edge over their own colour.
  map.addLayer({
    id: "annotations-geofence",
    type: "line",
    source: "annotations",
    filter: ["==", ["get", "geofence"], true],
    paint: { "line-color": "#e63946", "line-width": 2, "line-dasharray": [3, 2], "line-offset": -3 },
  });
  map.addLayer({
    id: "annotations-point",
    type: "circle",
    source: "annotations",
    filter: ["==", ["geometry-type"], "Point"],
    paint: {
      "circle-radius": 7,
      "circle-color": ["get", "color"],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 2,
    },
  });
  // Earthquakes (Plan 06b): sized by magnitude, red when PAGER raised an alert.
  map.addLayer({
    id: "quakes-circles",
    type: "circle",
    source: "quakes",
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["get", "magnitude"], 2, 4, 5, 9, 8, 22],
      "circle-color": ["case", ["!=", ["get", "alert"], ""], "#e63946", "#f4a261"],
      "circle-opacity": 0.55,
      "circle-stroke-color": ["case", ["get", "tsunami"], "#4cc9f0", "#ffffff"],
      "circle-stroke-width": ["case", ["get", "tsunami"], 3, 1],
    },
  });
  // The selected aircraft's recent path.
  map.addLayer({
    id: "trail-line",
    type: "line",
    source: "trail",
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#ffffff", "line-width": 2, "line-opacity": 0.7, "line-dasharray": [1, 1.5] },
  });
  map.addLayer({
    id: "tracks-icons",
    type: "symbol",
    source: "tracks",
    layout: {
      "icon-image": "aircraft",
      "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.45, 10, 0.8],
      "icon-rotate": ["get", "headingDeg"],
      "icon-rotation-alignment": "map",
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
    paint: { "icon-color": altitudeColor, "icon-halo-color": "#000000", "icon-halo-width": 1 },
  });
  map.addLayer({
    id: "draft-line",
    type: "line",
    source: "draft",
    filter: ["==", ["geometry-type"], "LineString"],
    paint: { "line-color": "#ffffff", "line-width": 2, "line-dasharray": [2, 2] },
  });
  map.addLayer({
    id: "draft-vertices",
    type: "circle",
    source: "draft",
    filter: ["==", ["geometry-type"], "Point"],
    paint: { "circle-radius": 4, "circle-color": "#ffffff", "circle-stroke-color": "#000000", "circle-stroke-width": 1 },
  });
}

function setData(map: MapLibreMap | null, source: string, data: GeoJSON.FeatureCollection) {
  (map?.getSource(source) as GeoJSONSource | undefined)?.setData(data);
}

function cursorElement(name: string, color: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "peer-cursor";
  el.style.setProperty("--peer-color", color);
  const dot = document.createElement("span");
  dot.className = "peer-cursor-dot";
  const label = document.createElement("span");
  label.className = "peer-cursor-label";
  label.textContent = name;
  el.append(dot, label);
  return el;
}

/** What the operator sees in place of a field labelled above their clearance. */
type Tr = (key: MessageKey, vars?: Record<string, string | number>) => string;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** What the operator sees in place of a field labelled above their clearance. */
const withheldHtml = (t: Tr) => `<span class="withheld" data-testid="withheld">${esc(t("popup.withheld"))}</span>`;

function quakePopupHtml(q: Quake, t: Tr): string {
  return `<strong>${esc(t("popup.quake", { magnitude: q.magnitude?.toFixed(1) ?? "?" }))}</strong>
    <dl>
      ${q.place ? `<dt>${t("popup.where")}</dt><dd>${esc(q.place)}</dd>` : ""}
      <dt>${t("popup.when")}</dt><dd>${new Date(q.time).toISOString().slice(0, 16).replace("T", " ")} UTC</dd>
      <dt>${t("popup.depth")}</dt><dd>${q.depthKm === null ? t("popup.na") : `${Math.round(q.depthKm)} km`}</dd>
      ${q.alert ? `<dt>${t("popup.alert")}</dt><dd>${esc(q.alert)}</dd>` : ""}
      ${q.tsunami ? `<dt>${t("popup.tsunami")}</dt><dd>${t("popup.possible")}</dd>` : ""}
      <dt>${t("popup.source")}</dt><dd>${esc(q.source)}</dd>
    </dl>`;
}

function trackPopupHtml(tr: Track, t: Tr): string {
  const withheld = (field: LabelledTrackField) => tr.redacted?.includes(field) ?? false;
  const level: Level = tr.classification ?? "UNCLASSIFIED";
  const WITHHELD = withheldHtml(t);
  return `<strong>${portion(level)} ${esc(tr.callsign ?? tr.id.toUpperCase())}</strong>
    <dl>
      <dt>ICAO24</dt><dd>${esc(tr.id)}</dd>
      <dt>${t("popup.callsign")}</dt><dd>${withheld("callsign") ? WITHHELD : esc(tr.callsign ?? t("popup.na"))}</dd>
      <dt>${t("popup.altitude")}</dt><dd>${withheld("altitudeM") ? WITHHELD : formatAltitude(tr.altitudeM)}</dd>
      <dt>${t("popup.speed")}</dt><dd>${withheld("velocityMps") ? WITHHELD : formatSpeed(tr.velocityMps)}</dd>
      <dt>${t("popup.heading")}</dt><dd>${withheld("headingDeg") ? WITHHELD : formatHeading(tr.headingDeg)}</dd>
      ${withheld("country") ? `<dt>${t("popup.origin")}</dt><dd>${WITHHELD}</dd>` : tr.country ? `<dt>${t("popup.origin")}</dt><dd>${esc(tr.country)}</dd>` : ""}
      ${
        tr.confidence !== undefined
          ? `<dt>${t("popup.confidence")}</dt><dd>${Math.round(tr.confidence * 100)}%</dd>
             <dt>${t("popup.seenBy")}</dt><dd>${esc([...new Set((tr.contributors ?? []).map((c) => c.source))].join(", ") || tr.source)}</dd>`
          : ""
      }
      <dt>${t("popup.marking")}</dt><dd>${levelLabel(level)}</dd>
    </dl>
    ${tr.redacted?.length ? `<p class="withheld-note">${t("popup.someWithheld")}</p>` : ""}`;
}

/**
 * Asks the policies what this operator may do in the room before anything
 * connects: no read access, no map. The collab server and the API enforce the
 * same decisions; this decides what to show.
 */
export default function OperationalMap({ room }: { room: string }) {
  const { t } = useI18n();
  const auth = useAuth();
  const access = useAccess(room, auth.getAccessToken, auth.onTokenRenewed, auth.operator?.id ?? "");

  if (access.status === "loading") return <Loading>{t("access.checking", { room })}</Loading>;
  if (access.status === "error" || !access.me || !access.room) {
    return (
      <NoticeCard title={t("access.cantCheck")} description={access.error ?? t("access.noAnswer")}>
        <p className="text-muted-foreground text-sm">{t("access.retrying")}</p>
        <Button variant="secondary" onClick={() => void auth.signOut()}>
          {t("signout")}
        </Button>
      </NoticeCard>
    );
  }
  if (!access.access.read) {
    return (
      <div data-testid="access-denied">
        <NoticeCard
          title={t("access.denied", { room })}
          description={t("access.deniedWhy", { role: roleLabel(access.me.roles), clearance: classificationLabel(access.me.clearance) })}
        >
          {access.rooms.length > 0 ? (
            <ul className="grid gap-1.5" data-testid="allowed-rooms">
              {access.rooms.map((r) => (
                <li key={r.name}>
                  <a className="text-primary underline-offset-4 hover:underline" href={`/?room=${encodeURIComponent(r.name)}`}>
                    {r.title ?? r.name}
                  </a>{" "}
                  <span className="text-muted-foreground text-xs">{classificationLabel(r.classification)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <Button variant="secondary" onClick={() => void auth.signOut()}>
            {t("signout")}
          </Button>
        </NoticeCard>
      </div>
    );
  }
  return <MapView room={room} me={access.me} roomInfo={access.room} rooms={access.rooms} access={access.access} layers={access.layers} offline={access.offline} />;
}

function MapView({
  room,
  me,
  roomInfo,
  rooms,
  access,
  layers,
  offline,
}: {
  room: string;
  me: Me;
  roomInfo: RoomInfo;
  rooms: RoomInfo[];
  access: RoomAccess;
  layers: LayerInfo[];
  /** The room's details came from this device's copy: no network (Plan 13). */
  offline: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const auth = useAuth();
  // For the map's event handlers, which are bound once.
  const authRef = useRef(auth);
  const { t } = useI18n();
  const tRef = useRef(t);
  useLayoutEffect(() => {
    authRef.current = auth;
    tRef.current = t;
  });
  // Rendered only inside <RequireOperator>, so there is always a signed-in operator.
  const operator: Operator = auth.operator!;
  // Bumped on every style load so the effects below re-populate fresh sources.
  const [styleVersion, setStyleVersion] = useState(0);
  const [basemap, setBasemap] = useState<"online" | "offline">(mapStyle() === OFFLINE_STYLE ? "offline" : "online");
  // A map tile package kept on this device (Plan 13), drawn over the bundled basemap.
  const tiles = useTilePackage(auth.getAccessToken);
  const shownPackage = useRef<string | null>(null);
  const [mode, setMode] = useState<Mode>("select");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Stepping through a plan's timeline (Plan 11): the map picks out that moment's drawings.
  const [follow, setFollow] = useState<{ coaId: string; at: number } | null>(null);
  const [showAircraft, setShowAircraft] = useState(true);
  const [showQuakes, setShowQuakes] = useState(true);
  // GPU layers for a dense picture (Plan 17), off until an operator turns one on.
  const [dense, setDense] = useState<DenseChoice>({ heatmap: false, hexagons: false, paths: false, threeD: false });

  const level = roomLevel(roomInfo.classification);
  const collab = useCollab(room, level, access, layers, operator, auth);
  const liveFeed = useTracks(auth.getAccessToken);
  // In replay (Plan 16) the map shows the recorded picture at the chosen moment instead of the live one.
  const replay = useReplay(room, auth.getAccessToken);
  const coas = useCoas(room, collab.doc, auth.getAccessToken);
  const analysis = useAnalysis(collab.doc, coas.coas);
  const bundles = useBundles(room, level, collab, auth.getAccessToken);
  const reviews = useReviews(room, collab.doc, auth.getAccessToken);
  const feed = replay.active ? { ...liveFeed, snapshot: replay.snapshot, classification: replay.classification } : liveFeed;

  // The labels this operator may draw at here, and the one new annotations get.
  // It starts at the room's own level: marking too high is the safe mistake.
  const drawable = drawableLevels(level, access, layers);
  const [markAs, setMarkAs] = useState<Level>(level);
  const marking: Level | null = drawable.includes(markAs) ? markAs : (drawable.at(-1) ?? null);
  const canDraw = drawable.length > 0;

  // What's on screen, and so the classification across the top: the highest
  // label among the annotations shown, the aircraft shown and the room itself.
  // In replay the map shows the drawings as they stood then (Plan 16), where the server keeps map history.
  const shownAnnotations = replay.annotations ?? collab.annotations;
  const aircraftShown = showAircraft && (feed.snapshot?.tracks.length ?? 0) > 0;
  const quakesShown = showQuakes && (feed.quakes?.snapshot?.quakes.length ?? 0) > 0;
  const onScreen = highest(
    level,
    ...shownAnnotations.map((a) => a.classification),
    aircraftShown ? feed.classification : null,
    quakesShown ? feed.quakes!.classification : null,
  );

  // A selection disappears if someone else deletes the annotation.
  const activeSelection = selectedId && collab.annotations.some((a) => a.id === selectedId) ? selectedId : null;

  // Latest values for the map's event handlers, which are bound once.
  const live = useRef({ mode, draft, collab, operator, feed, canDraw, marking, selectedId: activeSelection, pointer: null as LngLat | null });
  useLayoutEffect(() => {
    live.current = { ...live.current, mode, draft, collab, operator, feed, canDraw, marking, selectedId: activeSelection };
  });

  /** Whether this operator may change an annotation (the collab server undoes it otherwise). */
  const mayEdit = useCallback((id: string | null) => {
    const { collab, operator } = live.current;
    const a = id ? collab.annotations.find((x) => x.id === id) : undefined;
    return !!a && canEditAnnotation(collab.accessOf(a), operator.id, a);
  }, []);

  const commitDraft = useCallback((d: Draft | null) => {
    const { collab, operator, marking } = live.current;
    if (!d || !canFinish(d) || !marking) return;
    // Into the room's own document or the layer for its label.
    const target = collab.docForLevel(marking);
    if (!target) return;
    addAnnotation(target, {
      kind: d.kind,
      // Clicks on the next copy of the world give longitudes past ±180; shapes are stored in -180..180.
      coordinates: d.vertices.map(([lon, lat]) => [normalizeLon(lon), lat] as LngLat),
      color: operator.color,
      createdBy: operator.name,
      createdById: operator.id,
      classification: marking,
    });
    setDraft(d.kind === "point" ? null : startDraft(d.kind));
  }, []);

  const changeMode = useCallback((next: Mode) => {
    if (next !== "select" && !live.current.canDraw) return;
    setMode(next);
    setDraft(next === "select" ? null : startDraft(next));
  }, []);

  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    live.current.collab.setSelection(id);
  }, []);

  const deleteSelected = useCallback(() => {
    const id = live.current.selectedId;
    const doc = id ? live.current.collab.docOf(id) : null;
    if (!id || !doc || !mayEdit(id)) return;
    removeAnnotation(doc, id);
    setSelectedId(null);
    live.current.collab.setSelection(null);
  }, [mayEdit]);

  // Supervisors only: everything they administer off the map (the room and its layers they're cleared for).
  const clearAll = useCallback(() => {
    const { collab } = live.current;
    for (const a of collab.annotations) {
      const doc = collab.docOf(a.id);
      if (doc && collab.accessOf(a).admin) removeAnnotation(doc, a.id);
    }
    select(null);
  }, [select]);

  // If a renewed token takes drawing rights away, put the tools down.
  useEffect(() => {
    if (!canDraw) changeMode("select");
  }, [canDraw, changeMode]);

  // Create the map once.
  useEffect(() => {
    if (!containerRef.current) return;
    setWorkerUrl(WORKER_URL);
    const styleUrl = mapStyle();
    const map = new MapLibreMap({
      container: containerRef.current,
      style: styleUrl === OFFLINE_STYLE ? offlineStyle() : styleUrl,
      bounds: DEFAULT_BOUNDS,
      fitBoundsOptions: { padding: 40 },
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new NavigationControl({ visualizePitch: false }), "top-right");
    map.addControl(new ScaleControl({ unit: "nautical" }), "bottom-right");

    let styleLoaded = false;
    map.on("style.load", () => {
      styleLoaded = true;
      installLayers(map);
      setStyleVersion((v) => v + 1);
    });
    // If the online style can't be fetched (offline, blocked), fall back to the bundled one.
    map.on("error", (e) => {
      if (!styleLoaded) {
        console.warn("Basemap style failed to load; using the offline style", e.error);
        styleLoaded = true;
        setBasemap("offline");
        map.setStyle(offlineStyle());
      }
    });

    const popup = new Popup({ closeButton: true, closeOnClick: true, maxWidth: "240px", className: "track-popup" });
    // The trail belongs to the open aircraft popup.
    let trailFor = "";
    popup.on("close", () => {
      trailFor = "";
      setData(map, "trail", EMPTY);
    });
    const showTrail = async (t: Track) => {
      const key = `${t.source}/${t.id}`;
      trailFor = key;
      setData(map, "trail", EMPTY);
      try {
        const res = await fetch(`${apiUrl()}/api/tracks/${encodeURIComponent(t.source)}/${encodeURIComponent(t.id)}/history?minutes=30`, {
          headers: { authorization: `Bearer ${await authRef.current.getAccessToken()}` },
          cache: "no-store",
        });
        if (!res.ok || trailFor !== key) return;
        const body = (await res.json()) as { points: Array<{ lon: number; lat: number }> };
        const coords = [...body.points.map((p) => [p.lon, p.lat]), [t.lon, t.lat]];
        if (coords.length < 2) return;
        setData(map, "trail", { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } }] });
      } catch {
        // No history (switched off or unreachable): the popup still shows the aircraft.
      }
    };

    map.on("click", (e: MapMouseEvent) => {
      const { mode, draft } = live.current;
      const p: LngLat = [e.lngLat.lng, e.lngLat.lat];
      if (mode === "select") {
        const layers = [...ANNOTATION_LAYERS, "tracks-icons", "quakes-circles"].filter((id) => map.getLayer(id));
        const hits = map.queryRenderedFeatures(e.point, { layers });
        const track = hits.find((f) => f.layer.id === "tracks-icons");
        if (track) {
          const t = live.current.feed.snapshot?.tracks.find((x) => x.id === track.properties.id);
          if (t) {
            popup.setLngLat([t.lon, t.lat]).setHTML(trackPopupHtml(t, tRef.current)).addTo(map);
            void showTrail(t);
          }
          return;
        }
        const quake = hits.find((f) => f.layer.id === "quakes-circles");
        if (quake) {
          const q = live.current.feed.quakes?.snapshot?.quakes.find((x) => x.id === quake.properties.id);
          if (q) popup.setLngLat([q.lon, q.lat]).setHTML(quakePopupHtml(q, tRef.current)).addTo(map);
          return;
        }
        const hit = hits.find((f) => ANNOTATION_LAYERS.includes(f.layer.id));
        select(typeof hit?.properties.id === "string" ? hit.properties.id : null);
        return;
      }
      const next = addVertex(draft ?? startDraft(mode), p);
      if (mode === "point") commitDraft(next);
      else setDraft(next);
    });

    map.on("dblclick", (e: MapMouseEvent) => {
      if (live.current.mode === "line" || live.current.mode === "polygon") {
        e.preventDefault();
        commitDraft(live.current.draft);
      }
    });

    map.on("mousemove", (e: MapMouseEvent) => {
      const p: LngLat = [e.lngLat.lng, e.lngLat.lat];
      live.current.pointer = p;
      live.current.collab.setCursor([normalizeLon(p[0]), p[1]]);
      if (live.current.draft?.vertices.length) setData(map, "draft", draftPreview(live.current.draft, p));
    });
    map.getCanvas().addEventListener("mouseleave", () => {
      live.current.pointer = null;
      live.current.collab.setCursor(null);
    });

    const pointer = (e: MapLayerMouseEvent) => {
      if (live.current.mode === "select") map.getCanvas().style.cursor = e.type === "mouseenter" ? "pointer" : "";
    };
    for (const layer of [...ANNOTATION_LAYERS, "tracks-icons", "quakes-circles"]) {
      map.on("mouseenter", layer, pointer);
      map.on("mouseleave", layer, pointer);
    }

    return () => {
      popup.remove();
      map.remove();
      mapRef.current = null;
    };
  }, [commitDraft, select]);

  // Zoom to the feed's region once the API tells us what it is.
  const fitted = useRef(false);
  useEffect(() => {
    const r = feed.region;
    if (!r || !mapRef.current || fitted.current) return;
    fitted.current = true;
    mapRef.current.fitBounds([[r.minLon, r.minLat], [r.maxLon, r.maxLat]], { padding: 40, duration: 0 });
  }, [feed.region]);

  // Interaction mode: crosshair and no double-click zoom while drawing.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = mode === "select" ? "" : "crosshair";
    if (mode === "select") map.doubleClickZoom.enable();
    else map.doubleClickZoom.disable();
  }, [mode]);

  // Push state into map sources whenever it (or the style) changes.
  useEffect(() => {
    if (styleVersion > 0) setData(mapRef.current, "annotations", annotationsToFeatureCollection(shownAnnotations) as GeoJSON.FeatureCollection);
  }, [shownAnnotations, styleVersion]);

  useEffect(() => {
    if (styleVersion > 0) setData(mapRef.current, "draft", draftPreview(draft, live.current.pointer));
  }, [draft, styleVersion]);

  useEffect(() => {
    if (styleVersion > 0) setData(mapRef.current, "tracks", tracksToFeatureCollection(feed.snapshot?.tracks ?? []) as GeoJSON.FeatureCollection);
  }, [feed.snapshot, styleVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (styleVersion === 0 || !map?.getLayer("tracks-icons")) return;
    map.setLayoutProperty("tracks-icons", "visibility", showAircraft ? "visible" : "none");
    map.setLayoutProperty("trail-line", "visibility", showAircraft ? "visible" : "none");
  }, [showAircraft, styleVersion]);

  useEffect(() => {
    if (styleVersion > 0) setData(mapRef.current, "quakes", quakesToFeatureCollection(feed.quakes?.snapshot?.quakes ?? []) as GeoJSON.FeatureCollection);
  }, [feed.quakes, styleVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (styleVersion === 0 || !map?.getLayer("quakes-circles")) return;
    map.setLayoutProperty("quakes-circles", "visibility", showQuakes ? "visible" : "none");
  }, [showQuakes, styleVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (styleVersion === 0 || !map?.getLayer("annotations-selected")) return;
    map.setFilter("annotations-selected", ["==", ["get", "id"], activeSelection ?? ""]);
  }, [activeSelection, styleVersion]);

  // The dense-picture layers: paths built from the pictures received, drawn with deck.gl (loaded on first use).
  const overlayRef = useRef<MapLibreOverlay | null>(null);
  const pathsRef = useRef(new Map<string, TrackPath>());
  const pathsMode = useRef(replay.active);
  useEffect(() => {
    // Live and replayed pictures don't mix in one path.
    if (pathsMode.current !== replay.active) {
      pathsMode.current = replay.active;
      pathsRef.current = new Map();
    }
    pathsRef.current = extendPaths(pathsRef.current, feed.snapshot, replay.active ? (feed.snapshot?.fetchedAt ?? Date.now()) : Date.now());
  }, [feed.snapshot, replay.active]);
  useEffect(() => {
    const map = mapRef.current;
    const wanted = dense.heatmap || dense.hexagons || dense.paths || dense.threeD;
    if (!map || (!wanted && !overlayRef.current)) return;
    let live = true;
    void import("@/lib/denseLayers").then(({ addOverlay, denseLayers }) => {
      if (!live) return;
      const overlay = (overlayRef.current ??= addOverlay(map));
      const tracks = showAircraft ? (feed.snapshot?.tracks ?? []) : [];
      const paths = !showAircraft ? [] : dense.threeD ? drawablePaths3d(pathsRef.current) : drawablePaths(pathsRef.current);
      const threeD = dense.threeD
        ? {
            aircraft: aircraftInThreeD(tracks),
            geofences: shownAnnotations.flatMap((a) =>
              a.role === "geofence" && a.kind === "polygon" ? [{ id: a.id, ring: displayPath(a.coordinates), severity: a.severity ?? "warning" }] : [],
            ),
          }
        : undefined;
      overlay.setProps({ layers: denseLayers(dense, { points: densityPoints(tracks), paths, threeD }) });
    });
    return () => {
      live = false;
    };
  }, [dense, feed.snapshot, showAircraft, shownAnnotations]);

  // The 3D view tilts the map (and turns it a little, so heights read); 2D lays it flat again.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo(dense.threeD ? { pitch: 55, bearing: -15, duration: 700 } : { pitch: 0, bearing: 0, duration: 500 });
  }, [dense.threeD]);

  // Switch to the tile package when one is loaded, and back when it's removed.
  const packageKey = tiles.pkg?.key ?? null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || shownPackage.current === packageKey) return;
    const had = shownPackage.current;
    shownPackage.current = packageKey;
    if (tiles.pkg) {
      map.setStyle(packageStyle(tiles.pkg.key, tiles.pkg.header, tiles.pkg.metadata), { diff: false });
      const h = tiles.pkg.header;
      map.fitBounds([[h.minLon, h.minLat], [h.maxLon, h.maxLat]], { padding: 40, maxZoom: Math.max(h.minZoom, Math.min(h.maxZoom, 9)), duration: 0 });
    } else if (had) {
      map.setStyle(basemap === "offline" ? offlineStyle() : mapStyle(), { diff: false });
    }
  }, [packageKey, tiles.pkg, basemap]);

  // The drawings of the plan moment being stepped through: picked out on the map, which moves to show them.
  const followCoa = follow ? coas.coas.find((c) => c.id === follow.coaId) : undefined;
  const followIds = useMemo(() => {
    if (!follow || !followCoa) return [];
    return planMoment(followCoa, follow.at, new Set(collab.annotations.map((a) => a.id))).annotationIds;
  }, [follow, followCoa, collab.annotations]);
  const followKey = followIds.join(",");
  useEffect(() => {
    const map = mapRef.current;
    if (styleVersion === 0 || !map?.getLayer("annotations-phase")) return;
    const ids = followKey ? followKey.split(",") : [];
    map.setFilter("annotations-phase", ["in", ["get", "id"], ["literal", ids]]);
    map.setFilter("annotations-phase-point", ["all", ["==", ["geometry-type"], "Point"], ["in", ["get", "id"], ["literal", ids]]]);
    if (!followKey) return;
    const shown = new Set(followKey.split(","));
    const coords = live.current.collab.annotations.filter((a) => shown.has(a.id)).flatMap((a) => a.coordinates);
    if (coords.length === 0) return;
    const lons = coords.map((c) => c[0]);
    const lats = coords.map((c) => c[1]);
    map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 80, maxZoom: 10, duration: 600 });
  }, [followKey, styleVersion]);


  // Other operators' cursors.
  const cursors = useRef(new Map<number, Marker>());
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const seen = new Set<number>();
    for (const peer of collab.peers) {
      if (!peer.cursor) continue;
      seen.add(peer.clientId);
      let marker = cursors.current.get(peer.clientId);
      if (!marker) {
        marker = new Marker({ element: cursorElement(peer.operator.name, peer.operator.color), anchor: "top-left" });
        marker.setLngLat(peer.cursor).addTo(map);
        cursors.current.set(peer.clientId, marker);
      } else {
        marker.setLngLat(peer.cursor);
        const el = marker.getElement();
        el.style.setProperty("--peer-color", peer.operator.color);
        el.querySelector(".peer-cursor-label")!.textContent = peer.operator.name;
      }
    }
    for (const [id, marker] of cursors.current) {
      if (!seen.has(id)) {
        marker.remove();
        cursors.current.delete(id);
      }
    }
  }, [collab.peers]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      const { draft } = live.current;
      if (e.key === "Escape") changeMode("select");
      else if (e.key === "Enter" && draft) commitDraft(draft);
      else if (e.key === "Backspace" && draft?.vertices.length) setDraft(undoVertex(draft));
      else if ((e.key === "Delete" || e.key === "Backspace") && !draft) deleteSelected();
      else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        const shortcuts: Record<string, Mode> = { v: "select", p: "point", l: "line", g: "polygon" };
        const next = shortcuts[e.key.toLowerCase()];
        if (next) changeMode(next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [changeMode, commitDraft, deleteSelected]);

  const flyTo = useCallback((id: string) => {
    const a = live.current.collab.annotations.find((x) => x.id === id);
    const map = mapRef.current;
    if (!a || !map) return;
    if (a.kind === "point") map.easeTo({ center: a.coordinates[0]! });
    else {
      const path = displayPath(a.coordinates);
      const lons = path.map((c) => c[0]);
      const lats = path.map((c) => c[1]);
      map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 80, maxZoom: 10 });
    }
  }, []);

  return (
    <div className="grid h-screen grid-cols-[300px_1fr]" data-room={room}>
      <Sidebar
        room={roomInfo}
        rooms={rooms}
        access={access}
        me={me}
        operator={operator}
        onSignOut={() => void auth.signOut()}
        collab={collab}
        feed={feed}
        basemap={basemap}
        tilePackage={tiles.pkg ? { name: tiles.pkg.name, size: tiles.pkg.size, from: tiles.pkg.from } : null}
        tileError={tiles.error}
        sitePackages={tiles.site}
        tilesBusy={tiles.busy}
        onLoadTiles={(f) => void tiles.load(f)}
        onSiteTiles={(p) => void tiles.useSitePackage(p)}
        onKeepTiles={() => void tiles.keepOnDevice()}
        onRemoveTiles={() => void tiles.remove()}
        mode={mode}
        onMode={changeMode}
        draft={draft}
        onFinish={() => commitDraft(draft)}
        onCancel={() => changeMode("select")}
        selectedId={activeSelection}
        onSelect={(id) => {
          select(id);
          if (id) flyTo(id);
        }}
        onDelete={deleteSelected}
        onLabel={(id, label) => {
          const doc = collab.docOf(id);
          if (doc && mayEdit(id)) updateAnnotation(doc, id, { label });
        }}
        onRelabel={(id, classification) => {
          const doc = collab.docOf(id);
          if (doc && mayEdit(id)) updateAnnotation(doc, id, { classification });
        }}
        onGeofence={(id, severity) => {
          const doc = collab.docOf(id);
          if (doc && mayEdit(id)) updateAnnotation(doc, id, severity ? { role: "geofence", severity } : { role: undefined, severity: undefined });
        }}
        drawable={drawable}
        marking={marking}
        onMarking={setMarkAs}
        onScreen={onScreen}
        onClearAll={clearAll}
        showAircraft={showAircraft}
        showQuakes={showQuakes}
        onToggleQuakes={setShowQuakes}
        onToggleAircraft={setShowAircraft}
        dense={dense}
        onDense={setDense}
        replay={replay}
        coas={coas}
        follow={follow}
        onFollow={setFollow}
        analysis={analysis}
        bundles={bundles}
        offline={offline || auth.status === "offline"}
        reviews={reviews}
      />
      <div className="relative h-full">
        <div ref={containerRef} className="relative h-full" data-testid="map" />
        {replay.active ? (
          <div
            className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-md bg-amber-500/90 px-3 py-1 text-sm font-semibold text-black shadow"
            data-testid="replay-banner"
          >
            Replay · {new Date(replay.at).toLocaleString()}
          </div>
        ) : null}
      </div>
    </div>
  );
}

