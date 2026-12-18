import type { StyleSpecification } from "maplibre-gl";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import land110m from "world-atlas/land-110m.json";

/** 5° graticule as GeoJSON lines. */
function graticule(step = 5): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  for (let lon = -180; lon <= 180; lon += step) {
    features.push({
      type: "Feature",
      properties: { major: lon % 30 === 0 },
      geometry: { type: "LineString", coordinates: [[lon, -85], [lon, 85]] },
    });
  }
  for (let lat = -80; lat <= 80; lat += step) {
    const coords: [number, number][] = [];
    for (let lon = -180; lon <= 180; lon += 10) coords.push([lon, lat]);
    features.push({ type: "Feature", properties: { major: lat % 30 === 0 }, geometry: { type: "LineString", coordinates: coords } });
  }
  return { type: "FeatureCollection", features };
}

/**
 * A dark basemap built from Natural Earth land polygons bundled with the app.
 * It needs no tile server, so the dashboard still works air-gapped; it's also
 * the fallback when the online style can't be reached.
 */
export function offlineStyle(): StyleSpecification {
  const topology = land110m as unknown as Topology<{ land: GeometryCollection }>;
  const land = feature(topology, topology.objects.land);
  return {
    version: 8,
    name: "nizam-offline",
    sources: {
      land: { type: "geojson", data: land },
      graticule: { type: "geojson", data: graticule() },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#0b1622" } },
      {
        id: "graticule",
        type: "line",
        source: "graticule",
        paint: {
          "line-color": "#1e3346",
          "line-width": ["case", ["get", "major"], 1, 0.5],
        },
      },
      { id: "land", type: "fill", source: "land", paint: { "fill-color": "#1c2b3a" } },
      { id: "coastline", type: "line", source: "land", paint: { "line-color": "#4b6a85", "line-width": 1 } },
    ],
  };
}
