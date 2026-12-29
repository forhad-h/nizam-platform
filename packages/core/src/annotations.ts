import * as Y from "yjs";
import { z } from "zod";
import { levelSchema, type Level } from "./classification";
import { lngLatSchema, type LngLat } from "./geo";

/**
 * Collaborative map annotations.
 *
 * Every operational map is one Yjs document. Annotations live in a top-level
 * Y.Map keyed by annotation id; each value is a plain JSON object. Concurrent
 * edits to *different* annotations merge cleanly; concurrent edits to the
 * *same* annotation resolve last-writer-wins, which is the right trade-off for
 * small shapes that one operator edits at a time.
 */
export const ANNOTATIONS_KEY = "annotations";

export const annotationKinds = ["point", "line", "polygon"] as const;
export type AnnotationKind = (typeof annotationKinds)[number];

const baseFields = {
  id: z.string().min(1).max(64),
  label: z.string().max(120).default(""),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  /** Display name of the operator who drew it. */
  createdBy: z.string().max(64),
  /**
   * Account id (OIDC sub) of the operator who drew it. Decides who may change
   * it (Plan 05); annotations from before Plan 05 have none and only room
   * admins may change them.
   */
  createdById: z.string().max(64).optional(),
  /**
   * Security label (Plan 06). Annotations from before Plan 06 have none and
   * count as their document's level (see annotationLevel).
   */
  classification: levelSchema.optional(),
  /**
   * What the annotation is for (Plan 08). A "geofence" area raises an alert
   * when a track the operator can see enters it.
   */
  role: z.enum(["geofence"]).optional(),
  /** How loud a geofence's alerts are. */
  severity: z.enum(["info", "warning", "critical"]).optional(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
};

const pointSchema = z.object({
  ...baseFields,
  kind: z.literal("point"),
  coordinates: z.array(lngLatSchema).length(1),
});

const lineSchema = z.object({
  ...baseFields,
  kind: z.literal("line"),
  coordinates: z.array(lngLatSchema).min(2).max(5000),
});

const polygonSchema = z.object({
  ...baseFields,
  kind: z.literal("polygon"),
  /** Open ring: the first vertex is NOT repeated at the end. */
  coordinates: z
    .array(lngLatSchema)
    .min(3)
    .max(5000)
    .refine((ring) => new Set(ring.map((p) => p.join(","))).size >= 3, {
      message: "polygon needs at least 3 distinct vertices",
    }),
});

export const annotationSchema = z.discriminatedUnion("kind", [
  pointSchema,
  lineSchema,
  polygonSchema,
]);

export type Annotation = z.infer<typeof annotationSchema>;

export interface NewAnnotation {
  kind: AnnotationKind;
  coordinates: LngLat[];
  color: string;
  createdBy: string;
  createdById?: string;
  classification?: Level;
  label?: string;
  id?: string;
}

export function getAnnotationsMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>(ANNOTATIONS_KEY);
}

/** Drops a repeated closing vertex so polygons are always stored as open rings. */
export function normalizeRing(coords: LngLat[]): LngLat[] {
  if (coords.length < 2) return coords;
  const first = coords[0]!;
  const last = coords[coords.length - 1]!;
  return first[0] === last[0] && first[1] === last[1] ? coords.slice(0, -1) : coords;
}

export function newAnnotationId(): string {
  return globalThis.crypto.randomUUID();
}

/** Validates and inserts an annotation. Throws if the input is invalid. */
export function addAnnotation(doc: Y.Doc, input: NewAnnotation, now = Date.now()): Annotation {
  const coordinates =
    input.kind === "polygon" ? normalizeRing(input.coordinates) : input.coordinates;
  const annotation = annotationSchema.parse({
    id: input.id ?? newAnnotationId(),
    kind: input.kind,
    coordinates,
    label: input.label ?? "",
    color: input.color,
    createdBy: input.createdBy,
    ...(input.createdById ? { createdById: input.createdById } : {}),
    ...(input.classification ? { classification: input.classification } : {}),
    createdAt: now,
    updatedAt: now,
  });
  getAnnotationsMap(doc).set(annotation.id, annotation);
  return annotation;
}

export type AnnotationPatch = Partial<Pick<Annotation, "label" | "color" | "coordinates" | "classification" | "role" | "severity">>;

export const SEVERITIES = ["info", "warning", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** An annotation's label; unlabelled ones (from before Plan 06) take their document's level. */
export function annotationLevel(a: Pick<Annotation, "classification">, documentLevel: Level): Level {
  return a.classification ?? documentLevel;
}

/** Applies a patch to an existing annotation. Returns the new value, or null if it is gone. */
export function updateAnnotation(
  doc: Y.Doc,
  id: string,
  patch: AnnotationPatch,
  now = Date.now(),
): Annotation | null {
  const map = getAnnotationsMap(doc);
  const current = annotationSchema.safeParse(map.get(id));
  if (!current.success) return null;
  const next = annotationSchema.parse({ ...current.data, ...patch, updatedAt: now });
  map.set(id, next);
  return next;
}

export function removeAnnotation(doc: Y.Doc, id: string): boolean {
  const map = getAnnotationsMap(doc);
  if (!map.has(id)) return false;
  map.delete(id);
  return true;
}

/**
 * Returns every valid annotation, oldest first. Entries that fail validation
 * (e.g. written by a buggy or malicious client) are skipped, never thrown.
 */
export function listAnnotations(doc: Y.Doc): Annotation[] {
  const out: Annotation[] = [];
  for (const value of getAnnotationsMap(doc).values()) {
    const parsed = annotationSchema.safeParse(value);
    if (parsed.success) out.push(parsed.data);
  }
  return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

export type AnnotationGeometry =
  | { type: "Point"; coordinates: LngLat }
  | { type: "LineString"; coordinates: LngLat[] }
  | { type: "Polygon"; coordinates: LngLat[][] };

export function annotationGeometry(a: Annotation): AnnotationGeometry {
  switch (a.kind) {
    case "point":
      return { type: "Point", coordinates: a.coordinates[0]! };
    case "line":
      return { type: "LineString", coordinates: a.coordinates };
    case "polygon":
      return { type: "Polygon", coordinates: [[...a.coordinates, a.coordinates[0]!]] };
  }
}

/**
 * A path as the map should draw it: each vertex shifted by whole turns so it
 * lies within 180° of the one before, so a shape across the date line is
 * drawn the short way round (longitudes may then pass ±180, which MapLibre
 * draws on the next copy of the world). Stored shapes keep -180..180; the
 * shared geofence index reads an edge of more than 180° the same way.
 */
export function displayPath(coordinates: readonly LngLat[]): LngLat[] {
  const out: LngLat[] = [];
  for (const [lon, lat] of coordinates) {
    const prev = out[out.length - 1];
    let l = lon;
    if (prev) {
      while (l - prev[0] > 180) l -= 360;
      while (l - prev[0] < -180) l += 360;
    }
    out.push([l, lat]);
  }
  return out;
}

export interface AnnotationFeature {
  type: "Feature";
  id: string;
  geometry: AnnotationGeometry;
  properties: { id: string; kind: AnnotationKind; label: string; color: string; createdBy: string; geofence: boolean };
}

export function annotationsToFeatureCollection(annotations: Annotation[]): {
  type: "FeatureCollection";
  features: AnnotationFeature[];
} {
  return {
    type: "FeatureCollection",
    features: annotations.map((a) => ({
      type: "Feature",
      id: a.id,
      geometry: annotationGeometry({ ...a, coordinates: displayPath(a.coordinates) }),
      properties: {
        id: a.id,
        kind: a.kind,
        label: a.label,
        color: a.color,
        createdBy: a.createdBy,
        geofence: a.role === "geofence",
      },
    })),
  };
}

/** Minimum vertices a draft needs before it can be committed. */
export function minVertices(kind: AnnotationKind): number {
  return kind === "point" ? 1 : kind === "line" ? 2 : 3;
}
