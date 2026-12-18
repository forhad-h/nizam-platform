import { z } from "zod";

/**
 * A live sensor track as the dashboard sees it. Today this is one ADS-B
 * aircraft; later Track Fusion (Plan 09) produces the same shape from several
 * correlated sources.
 */
export const trackSchema = z.object({
  /** Stable id within the source, e.g. ICAO24 hex for ADS-B. */
  id: z.string(),
  source: z.string(),
  callsign: z.string().nullable(),
  country: z.string().nullable(),
  lon: z.number(),
  lat: z.number(),
  /** Metres, barometric if known, else geometric. */
  altitudeM: z.number().nullable(),
  velocityMps: z.number().nullable(),
  /** Degrees clockwise from north. */
  headingDeg: z.number().nullable(),
  verticalRateMps: z.number().nullable(),
  onGround: z.boolean(),
  /** Unix seconds of the last position report. */
  lastContact: z.number(),
});
export type Track = z.infer<typeof trackSchema>;

export const trackSnapshotSchema = z.object({
  source: z.string(),
  /** Unix ms when the server fetched this snapshot. */
  fetchedAt: z.number(),
  tracks: z.array(trackSchema),
});
export type TrackSnapshot = z.infer<typeof trackSnapshotSchema>;

export const feedStatusSchema = z.object({
  source: z.string(),
  state: z.enum(["starting", "ok", "rate_limited", "error"]),
  lastSuccessAt: z.number().nullable(),
  lastError: z.string().nullable(),
  nextPollAt: z.number().nullable(),
});
export type FeedStatus = z.infer<typeof feedStatusSchema>;

export function tracksToFeatureCollection(tracks: Track[]) {
  return {
    type: "FeatureCollection" as const,
    features: tracks.map((t) => ({
      type: "Feature" as const,
      id: t.id,
      geometry: { type: "Point" as const, coordinates: [t.lon, t.lat] as [number, number] },
      properties: {
        id: t.id,
        callsign: t.callsign ?? t.id,
        altitudeM: t.altitudeM ?? -1,
        headingDeg: t.headingDeg ?? 0,
        velocityMps: t.velocityMps ?? -1,
        onGround: t.onGround,
      },
    })),
  };
}
