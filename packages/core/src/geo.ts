import { z } from "zod";

/** A WGS84 position as [longitude, latitude]. */
export type LngLat = [lng: number, lat: number];

export const lngLatSchema = z.tuple([
  z.number().finite().min(-180).max(180),
  z.number().finite().min(-90).max(90),
]);

/** A WGS84 bounding box. */
export interface BBox {
  minLat: number;
  minLon: number;
  maxLat: number;
  maxLon: number;
}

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
 * OpenSky lamin/lomin/lamax/lomax query parameters).
 */
export function parseBBox(value: string): BBox {
  const parts = value.split(",").map((p) => Number(p.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`Invalid bbox "${value}": expected "minLat,minLon,maxLat,maxLon"`);
  }
  const [minLat, minLon, maxLat, maxLon] = parts as [number, number, number, number];
  return bboxSchema.parse({ minLat, minLon, maxLat, maxLon });
}

/** Area of a bbox in square degrees (what OpenSky uses to price a request). */
export function bboxAreaSqDeg(b: BBox): number {
  return (b.maxLat - b.minLat) * (b.maxLon - b.minLon);
}

export function bboxContains(b: BBox, [lng, lat]: LngLat): boolean {
  return lng >= b.minLon && lng <= b.maxLon && lat >= b.minLat && lat <= b.maxLat;
}

export function bboxCenter(b: BBox): LngLat {
  return [(b.minLon + b.maxLon) / 2, (b.minLat + b.maxLat) / 2];
}
