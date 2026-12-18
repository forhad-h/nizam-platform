import { minVertices, type AnnotationKind, type LngLat } from "@nizam/core";

/** A shape the local operator is still drawing; not shared until committed. */
export interface Draft {
  kind: AnnotationKind;
  vertices: LngLat[];
}

const EPS = 1e-9;
const same = (a: LngLat, b: LngLat) => Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS;

export function startDraft(kind: AnnotationKind): Draft {
  return { kind, vertices: [] };
}

/**
 * Adds a vertex. A repeat of the last vertex is ignored: a double-click to
 * finish a shape also fires two clicks at the same spot.
 */
export function addVertex(draft: Draft, p: LngLat): Draft {
  const last = draft.vertices[draft.vertices.length - 1];
  if (last && same(last, p)) return draft;
  if (draft.kind === "point") return { ...draft, vertices: [p] };
  return { ...draft, vertices: [...draft.vertices, p] };
}

export function undoVertex(draft: Draft): Draft {
  return { ...draft, vertices: draft.vertices.slice(0, -1) };
}

export function canFinish(draft: Draft): boolean {
  const distinct = draft.vertices.filter((v, i, all) => all.findIndex((w) => same(v, w)) === i);
  return distinct.length >= minVertices(draft.kind);
}

/** Rubber-band preview: the vertices so far, plus the segment to the pointer. */
export function draftPreview(draft: Draft | null, pointer: LngLat | null): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  if (!draft || draft.vertices.length === 0) return { type: "FeatureCollection", features };

  const path = pointer ? [...draft.vertices, pointer] : [...draft.vertices];
  if (draft.kind === "polygon" && path.length >= 3) path.push(draft.vertices[0]!);
  if (path.length >= 2) {
    features.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: path } });
  }
  for (const v of draft.vertices) {
    features.push({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: v } });
  }
  return { type: "FeatureCollection", features };
}
