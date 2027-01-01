import type { Layer } from "@deck.gl/core";
import { HeatmapLayer, HexagonLayer } from "@deck.gl/aggregation-layers";
import { LineLayer, PathLayer, PolygonLayer, ScatterplotLayer } from "@deck.gl/layers";
import { MapLibreOverlay } from "@deck.gl/maplibre";
import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * Plan 17: GPU-drawn layers for a dense air picture, over the MapLibre map
 * with deck.gl. Loaded only when an operator turns one on.
 */
export interface DenseChoice {
  heatmap: boolean;
  hexagons: boolean;
  paths: boolean;
  /** The 3D view: the map tilts, aircraft stand at their altitude and geofences become walls. */
  threeD: boolean;
}

export interface DenseData {
  points: Array<[number, number]>;
  paths: Array<{ key: string; path: Array<[number, number] | [number, number, number]> }>;
  /** The 3D view: aircraft and geofences drawn at height. */
  threeD?: ThreeDData;
}

export interface ThreeDData {
  aircraft: Array<{ key: string; position: [number, number, number]; known: boolean }>;
  geofences: Array<{ id: string; ring: [number, number][]; severity: "info" | "warning" | "critical" }>;
}

/** How tall a geofence wall stands in the 3D view, in metres. */
export const WALL_HEIGHT_M = 6_000;
const WALL_COLOUR = { info: [76, 201, 240, 50], warning: [244, 162, 97, 60], critical: [230, 57, 70, 70] } as const;

/** Dark-map colours, low to high. */
const RAMP: [number, number, number][] = [
  [23, 57, 89],
  [35, 110, 150],
  [64, 170, 180],
  [240, 200, 90],
  [244, 140, 70],
  [230, 57, 70],
];

export function denseLayers(choice: DenseChoice, data: DenseData): Layer[] {
  const layers: Layer[] = [];
  if (choice.heatmap) {
    layers.push(
      new HeatmapLayer<[number, number]>({
        id: "dense-heatmap",
        data: data.points,
        getPosition: (p) => p,
        radiusPixels: 40,
        intensity: 1,
        threshold: 0.05,
        colorRange: RAMP,
      }),
    );
  }
  if (choice.hexagons) {
    layers.push(
      new HexagonLayer<[number, number]>({
        id: "dense-hexagons",
        data: data.points,
        getPosition: (p) => p,
        radius: 15_000,
        coverage: 0.9,
        opacity: 0.45,
        colorRange: RAMP,
        extruded: false,
        pickable: false,
      }),
    );
  }
  if (choice.paths) {
    layers.push(
      new PathLayer<{ key: string; path: [number, number][] }>({
        id: "dense-paths",
        data: data.paths,
        getPath: (d) => d.path,
        getColor: [120, 200, 230, 150],
        getWidth: 1.5,
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
      }),
    );
  }
  if (data.threeD) {
    const { aircraft, geofences } = data.threeD;
    layers.push(
      new PolygonLayer<ThreeDData["geofences"][number]>({
        id: "three-d-geofences",
        data: geofences,
        getPolygon: (g) => g.ring,
        extruded: true,
        wireframe: true,
        getElevation: WALL_HEIGHT_M,
        getFillColor: (g) => [...WALL_COLOUR[g.severity]],
        getLineColor: (g) => [...WALL_COLOUR[g.severity].slice(0, 3), 200] as [number, number, number, number],
      }),
      new LineLayer<ThreeDData["aircraft"][number]>({
        id: "three-d-stalks",
        data: aircraft.filter((a) => a.known),
        getSourcePosition: (a) => [a.position[0], a.position[1], 0],
        getTargetPosition: (a) => a.position,
        getColor: [150, 190, 220, 110],
        getWidth: 1,
      }),
      new ScatterplotLayer<ThreeDData["aircraft"][number]>({
        id: "three-d-aircraft",
        data: aircraft,
        getPosition: (a) => a.position,
        getRadius: 5,
        radiusUnits: "pixels",
        getFillColor: (a) => (a.known ? [240, 240, 240, 230] : [140, 150, 160, 180]),
        billboard: true,
      }),
    );
  }
  return layers;
}

/** Adds the deck.gl overlay to a map, drawn over it on its own canvas. */
export function addOverlay(map: MapLibreMap): MapLibreOverlay {
  const overlay = new MapLibreOverlay({ interleaved: false, layers: [] });
  map.addControl(overlay);
  return overlay;
}
