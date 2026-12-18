"use client";

import {
  addAnnotation,
  annotationsToFeatureCollection,
  removeAnnotation,
  tracksToFeatureCollection,
  updateAnnotation,
  type LngLat,
  type Operator,
  type Track,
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
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { aircraftIcon, altitudeColor, formatAltitude, formatSpeed } from "@/lib/aircraft";
import { DEFAULT_BOUNDS, OFFLINE_STYLE, WORKER_URL, mapStyle } from "@/lib/config";
import { addVertex, canFinish, draftPreview, startDraft, undoVertex, type Draft } from "@/lib/draft";
import { offlineStyle } from "@/lib/offline-style";
import { loadOperator, saveOperator } from "@/lib/operator";
import { useCollab } from "@/lib/useCollab";
import { useTracks } from "@/lib/useTracks";
import { Sidebar, type Mode } from "./Sidebar";

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const ANNOTATION_LAYERS = ["annotations-fill", "annotations-line", "annotations-point"];

/** Adds our sources and layers. Runs on every style load, including a fallback swap. */
function installLayers(map: MapLibreMap) {
  if (!map.hasImage("aircraft")) map.addImage("aircraft", aircraftIcon(), { sdf: true, pixelRatio: 2 });

  map.addSource("annotations", { type: "geojson", data: EMPTY });
  map.addSource("draft", { type: "geojson", data: EMPTY });
  map.addSource("tracks", { type: "geojson", data: EMPTY });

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
  map.addLayer({
    id: "annotations-line",
    type: "line",
    source: "annotations",
    filter: ["!=", ["geometry-type"], "Point"],
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": ["get", "color"], "line-width": 2.5 },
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

function trackPopupHtml(t: Track): string {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<strong>${esc(t.callsign ?? t.id.toUpperCase())}</strong>
    <dl>
      <dt>ICAO24</dt><dd>${esc(t.id)}</dd>
      <dt>Altitude</dt><dd>${formatAltitude(t.altitudeM)}</dd>
      <dt>Speed</dt><dd>${formatSpeed(t.velocityMps)}</dd>
      <dt>Heading</dt><dd>${t.headingDeg === null ? "n/a" : `${Math.round(t.headingDeg)}°`}</dd>
      ${t.country ? `<dt>Origin</dt><dd>${esc(t.country)}</dd>` : ""}
    </dl>`;
}

export default function OperationalMap({ room }: { room: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [operator, setOperator] = useState<Operator>(() => loadOperator());
  // Bumped on every style load so the effects below re-populate fresh sources.
  const [styleVersion, setStyleVersion] = useState(0);
  const [basemap, setBasemap] = useState<"online" | "offline">(mapStyle() === OFFLINE_STYLE ? "offline" : "online");
  const [mode, setMode] = useState<Mode>("select");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAircraft, setShowAircraft] = useState(true);

  const collab = useCollab(room, operator);
  const feed = useTracks();

  // A selection disappears if someone else deletes the annotation.
  const activeSelection = selectedId && collab.annotations.some((a) => a.id === selectedId) ? selectedId : null;

  // Latest values for the map's event handlers, which are bound once.
  const live = useRef({ mode, draft, collab, operator, feed, pointer: null as LngLat | null });
  useLayoutEffect(() => {
    live.current = { ...live.current, mode, draft, collab, operator, feed };
  });

  const renameOperator = useCallback((name: string) => {
    setOperator((op) => {
      const next = { ...op, name: name.slice(0, 32) || op.name };
      saveOperator(next);
      return next;
    });
  }, []);

  const commitDraft = useCallback((d: Draft | null) => {
    const { collab, operator } = live.current;
    if (!d || !canFinish(d)) return;
    addAnnotation(collab.doc, {
      kind: d.kind,
      coordinates: d.vertices,
      color: operator.color,
      createdBy: operator.name,
    });
    setDraft(d.kind === "point" ? null : startDraft(d.kind));
  }, []);

  const changeMode = useCallback((next: Mode) => {
    setMode(next);
    setDraft(next === "select" ? null : startDraft(next));
  }, []);

  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    live.current.collab.setSelection(id);
  }, []);

  const deleteSelected = useCallback(() => {
    const doc = live.current.collab.doc;
    setSelectedId((id) => {
      if (id) removeAnnotation(doc, id);
      return null;
    });
    live.current.collab.setSelection(null);
  }, []);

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

    map.on("click", (e: MapMouseEvent) => {
      const { mode, draft } = live.current;
      const p: LngLat = [e.lngLat.lng, e.lngLat.lat];
      if (mode === "select") {
        const layers = [...ANNOTATION_LAYERS, "tracks-icons"].filter((id) => map.getLayer(id));
        const hits = map.queryRenderedFeatures(e.point, { layers });
        const track = hits.find((f) => f.layer.id === "tracks-icons");
        if (track) {
          const t = live.current.feed.snapshot?.tracks.find((x) => x.id === track.properties.id);
          if (t) popup.setLngLat([t.lon, t.lat]).setHTML(trackPopupHtml(t)).addTo(map);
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
      live.current.collab.setCursor(p);
      if (live.current.draft?.vertices.length) setData(map, "draft", draftPreview(live.current.draft, p));
    });
    map.getCanvas().addEventListener("mouseleave", () => {
      live.current.pointer = null;
      live.current.collab.setCursor(null);
    });

    const pointer = (e: MapLayerMouseEvent) => {
      if (live.current.mode === "select") map.getCanvas().style.cursor = e.type === "mouseenter" ? "pointer" : "";
    };
    for (const layer of [...ANNOTATION_LAYERS, "tracks-icons"]) {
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
    if (styleVersion > 0) setData(mapRef.current, "annotations", annotationsToFeatureCollection(collab.annotations) as GeoJSON.FeatureCollection);
  }, [collab.annotations, styleVersion]);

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
  }, [showAircraft, styleVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (styleVersion === 0 || !map?.getLayer("annotations-selected")) return;
    map.setFilter("annotations-selected", ["==", ["get", "id"], activeSelection ?? ""]);
  }, [activeSelection, styleVersion]);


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
      const lons = a.coordinates.map((c) => c[0]);
      const lats = a.coordinates.map((c) => c[1]);
      map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 80, maxZoom: 10 });
    }
  }, []);

  return (
    <div className="layout">
      <Sidebar
        room={room}
        operator={operator}
        onRename={renameOperator}
        collab={collab}
        feed={feed}
        basemap={basemap}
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
        onLabel={(id, label) => updateAnnotation(collab.doc, id, { label })}
        showAircraft={showAircraft}
        onToggleAircraft={setShowAircraft}
      />
      <div ref={containerRef} className="map" data-testid="map" />
    </div>
  );
}

