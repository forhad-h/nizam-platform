import { z } from "zod";
import { levelSchema } from "./classification";
import { trackSchema } from "./tracks";

/**
 * Unusual behaviour on the live picture (Plan 10): a sharp change of course,
 * a track that stops reporting mid-picture ("goes dark"), or a feed that
 * falls silent. Sent to an operator like an alert, with the track as they may
 * see it.
 */
export const ANOMALY_KINDS = ["course_change", "went_dark", "feed_silent"] as const;
export type AnomalyKind = (typeof ANOMALY_KINDS)[number];

export const anomalySchema = z.object({
  id: z.string(),
  /** Unix ms when the server noticed. */
  time: z.number(),
  kind: z.enum(ANOMALY_KINDS),
  severity: z.enum(["info", "warning", "critical"]),
  /** One line for people, e.g. "turned 170° in 30 s". */
  detail: z.string(),
  /** The track involved (redacted for the operator), or null for a whole feed. */
  track: trackSchema.nullable(),
  /** The feed involved. */
  source: z.string(),
  classification: levelSchema,
});
export type Anomaly = z.infer<typeof anomalySchema>;
