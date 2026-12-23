import { z } from "zod";
import { levelSchema } from "./classification";
import { trackSchema } from "./tracks";

/** A track entering a geofence (Plan 08), as the API sends it to one operator. */
export const alertSchema = z.object({
  id: z.string(),
  /** Unix ms when the server saw the track inside. */
  time: z.number(),
  severity: z.enum(["info", "warning", "critical"]),
  geofence: z.object({
    /** Collab document it lives in, e.g. "map-default.secret". */
    document: z.string(),
    room: z.string(),
    id: z.string(),
    label: z.string(),
    classification: levelSchema,
  }),
  /** The track as this operator may see it (redacted like the live picture). */
  track: trackSchema,
  /** The highest label in the alert: the geofence's and what they got of the track. */
  classification: levelSchema,
});
export type Alert = z.infer<typeof alertSchema>;
