import type { LayerSpecification, StyleSpecification } from "maplibre-gl";
import { TileType, type Header } from "pmtiles";
import { offlineStyle } from "./offline-style";

/**
 * Map tile packages (Plan 13): a PMTiles archive the operator loads from the
 * device, drawn over the bundled offline basemap so the map has detail with no
 * network. Raster packages (PNG, JPEG, WebP, AVIF) are drawn as they are; vector
 * packages get plain dark styling for each of their layers, with water, roads
 * and boundaries told apart by the layer's name.
 */
export const PACKAGE_SOURCE = "package";

interface VectorLayer {
  id: string;
}

/** The vector layers a package's metadata lists. */
export function vectorLayersOf(metadata: unknown): string[] {
  const layers = (metadata as { vector_layers?: unknown } | null)?.vector_layers;
  if (!Array.isArray(layers)) return [];
  return layers.filter((l): l is VectorLayer => typeof (l as VectorLayer)?.id === "string").map((l) => l.id);
}

const RASTER = new Set([TileType.Png, TileType.Jpeg, TileType.Webp, TileType.Avif]);

/** Whether the map can draw a package of this tile type. */
export const drawable = (type: TileType) => RASTER.has(type) || type === TileType.Mvt;

function vectorLayers(id: string, minzoom: number): LayerSpecification[] {
  const name = id.toLowerCase();
  const base = { source: PACKAGE_SOURCE, "source-layer": id, minzoom } as const;
  if (/water|ocean|lake|river/.test(name)) {
    return [
      { id: `pkg-${id}-fill`, type: "fill", ...base, filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#0e2233" } },
      { id: `pkg-${id}-line`, type: "line", ...base, filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#1d3a52", "line-width": 1 } },
    ];
  }
  if (/road|transport|highway|street|rail/.test(name)) {
    return [{ id: `pkg-${id}-line`, type: "line", ...base, filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#3a5068", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.4, 14, 2.5] } }];
  }
  if (/boundar|admin|border/.test(name)) {
    return [{ id: `pkg-${id}-line`, type: "line", ...base, paint: { "line-color": "#6b7f94", "line-width": 1, "line-dasharray": [3, 2] } }];
  }
  if (/place|label|poi|name/.test(name)) {
    return [{ id: `pkg-${id}-point`, type: "circle", ...base, filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 2, "circle-color": "#8aa0b6" } }];
  }
  if (/building/.test(name)) {
    return [{ id: `pkg-${id}-fill`, type: "fill", ...base, filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#243546" } }];
  }
  return [
    { id: `pkg-${id}-fill`, type: "fill", ...base, filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#1f3042", "fill-opacity": 0.6 } },
    { id: `pkg-${id}-line`, type: "line", ...base, filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#34495e", "line-width": 0.8 } },
  ];
}

/**
 * The map style for a loaded package: the bundled offline basemap underneath
 * (so the world outside the package still shows) and the package's tiles on
 * top, read through the `pmtiles://` protocol under `key`.
 */
export function packageStyle(key: string, header: Pick<Header, "tileType" | "minZoom" | "maxZoom" | "minLon" | "minLat" | "maxLon" | "maxLat">, metadata: unknown): StyleSpecification {
  const base = offlineStyle();
  const url = `pmtiles://${key}`;
  const bounds: [number, number, number, number] = [header.minLon, header.minLat, header.maxLon, header.maxLat];
  if (RASTER.has(header.tileType)) {
    base.sources[PACKAGE_SOURCE] = { type: "raster", url, tileSize: 256, bounds, minzoom: header.minZoom, maxzoom: header.maxZoom };
    base.layers.push({ id: "pkg-raster", type: "raster", source: PACKAGE_SOURCE, paint: { "raster-opacity": 0.9 } });
  } else if (header.tileType === TileType.Mvt) {
    base.sources[PACKAGE_SOURCE] = { type: "vector", url, bounds, minzoom: header.minZoom, maxzoom: header.maxZoom };
    for (const id of vectorLayersOf(metadata)) base.layers.push(...vectorLayers(id, header.minZoom));
  } else {
    throw new Error("This tile package's format can't be drawn (use PNG, JPEG, WebP, AVIF or vector tiles).");
  }
  base.name = "nizam-package";
  return base;
}
