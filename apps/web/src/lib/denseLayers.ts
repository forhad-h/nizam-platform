import type { Layer } from "@deck.gl/core";
import { HeatmapLayer, HexagonLayer } from "@deck.gl/aggregation-layers";
import { PathLayer } from "@deck.gl/layers";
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
}

export interface DenseData {
  points: Array<[number, number]>;
  paths: Array<{ key: string; path: [number, number][] }>;
}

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
  return layers;
}

/** Adds the deck.gl overlay to a map, drawn over it on its own canvas. */
export function addOverlay(map: MapLibreMap): MapLibreOverlay {
  const overlay = new MapLibreOverlay({ interleaved: false, layers: [] });
  map.addControl(overlay);
  return overlay;
}
