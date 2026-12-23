import { parseBBox as sharedParseBBox, type BBox } from "bayt-al-hikma/geo";
import { z } from "zod";

/** A WGS84 position as [longitude, latitude]. */
export type LngLat = [lng: number, lat: number];

export const lngLatSchema = z.tuple([
  z.number().finite().min(-180).max(180),
  z.number().finite().min(-90).max(90),
]);

/**
 * A WGS84 bounding box, the shape every platform shares (bayt-al-hikma/geo).
 * Box helpers (contains, centre, area, OpenSky parameters) come from there too.
 */
export type { BBox } from "bayt-al-hikma/geo";

export const bboxSchema = z
  .object({
    minLat: z.number().min(-90).max(90),
    minLon: z.number().min(-180).max(180),
    maxLat: z.number().min(-90).max(90),
    maxLon: z.number().min(-180).max(180),
  })
  .refine((b) => b.minLat < b.maxLat && b.minLon < b.maxLon, {
    message: "bbox min values must be smaller than max values",
  });

/**
 * Parses a bbox from "minLat,minLon,maxLat,maxLon" (the same order as the
 * OpenSky lamin/lomin/lamax/lomax query parameters, and TRACK_BBOX).
 */
export function parseBBox(value: string): BBox {
  return sharedParseBBox(value, { order: "latlon", allowAntimeridian: false });
}
