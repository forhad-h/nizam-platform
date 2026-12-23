import { z } from "zod";
import { levelSchema } from "./classification";

/**
 * An earthquake on the hazard picture (Plan 06b), as the API sends it. The
 * feed itself is read with bayt-al-hikma/usgs; this is Nizam's shape for it.
 */
export const quakeSchema = z.object({
  /** Event id within the source, e.g. the USGS id "us7000abcd". */
  id: z.string(),
  source: z.string(),
  /** Origin time, epoch ms. */
  time: z.number(),
  lon: z.number(),
  lat: z.number(),
  depthKm: z.number().nullable(),
  magnitude: z.number().nullable(),
  place: z.string().nullable(),
  /** PAGER alert level: green, yellow, orange, red, or null. */
  alert: z.string().nullable(),
  tsunami: z.boolean(),
  /** Security label, from the classification guide. */
  classification: levelSchema.optional(),
});
export type Quake = z.infer<typeof quakeSchema>;

export const quakeSnapshotSchema = z.object({
  source: z.string(),
  /** Unix ms when the server fetched this snapshot. */
  fetchedAt: z.number(),
  quakes: z.array(quakeSchema),
});
export type QuakeSnapshot = z.infer<typeof quakeSnapshotSchema>;

export function quakesToFeatureCollection(quakes: readonly Quake[]) {
  return {
    type: "FeatureCollection" as const,
    features: quakes.map((q) => ({
      type: "Feature" as const,
      id: q.id,
      geometry: { type: "Point" as const, coordinates: [q.lon, q.lat] as [number, number] },
      properties: { id: q.id, magnitude: q.magnitude ?? 0, alert: q.alert ?? "", tsunami: q.tsunami },
    })),
  };
}
