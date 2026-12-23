import { z } from "zod";
import { levelSchema } from "./classification";

/** Track fields that can carry their own security label (field-level redaction, Plan 06). */
export const LABELLED_TRACK_FIELDS = ["callsign", "country", "altitudeM", "velocityMps", "headingDeg", "verticalRateMps"] as const;
export type LabelledTrackField = (typeof LABELLED_TRACK_FIELDS)[number];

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
  /**
   * Security label of the track itself (that it exists, where it is). A
   * source may set it; the classification guide raises it where needed. As
   * sent to an operator, it is the aggregate: the highest label of what they
   * received of the track.
   */
  classification: levelSchema.optional(),
  /** Labels of individual fields that sit above the track's own label. */
  fieldLabels: z.partialRecord(z.enum(LABELLED_TRACK_FIELDS), levelSchema).optional(),
  /** Fused tracks (Plan 09): how sure the fusion is that this is one real object, 0 to 1. */
  confidence: z.number().min(0).max(1).optional(),
  /** Fused tracks: the reports that went into it, with each one's share of the estimate. */
  contributors: z.array(z.object({ source: z.string(), id: z.string(), weight: z.number() })).optional(),
  /** Fields withheld from this operator (set to null) because they're labelled above their clearance. */
  redacted: z.array(z.enum(LABELLED_TRACK_FIELDS)).optional(),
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
        classification: t.classification ?? "UNCLASSIFIED",
      },
    })),
  };
}
