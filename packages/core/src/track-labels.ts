import { dominates, highest, type Level } from "./classification";
import { LABELLED_TRACK_FIELDS, type LabelledTrackField, type Track } from "./tracks";

/**
 * How each feed's tracks are labelled: a small security classification guide.
 * The label a track ends up with is the higher of what its source said and
 * what the guide sets, so the guide can only raise labels, never lower them.
 * A real deployment would load its guide; this one covers the demo feeds.
 */
export interface GuideEntry {
  /** The lowest label for any track from this source. */
  track: Level;
  /** The lowest label for individual fields. */
  fields: Partial<Record<LabelledTrackField, Level>>;
}

export const CLASSIFICATION_GUIDE: Readonly<Record<string, GuideEntry>> = {
  // Public ADS-B.
  opensky: { track: "UNCLASSIFIED", fields: {} },
  // Exercise traffic: who is flying is Controlled Unclassified Information (CUI). The source also
  // marks some aircraft SECRET (see SyntheticSource).
  synthetic: { track: "UNCLASSIFIED", fields: { callsign: "CUI", country: "CUI" } },
  // Exercise radar plots (no identity fields), and what the fusion makes of
  // the feeds: a fused track carries the highest label of its reports.
  "synthetic-radar": { track: "UNCLASSIFIED", fields: {} },
  fusion: { track: "UNCLASSIFIED", fields: {} },
  // Earthquakes, public.
  usgs: { track: "UNCLASSIFIED", fields: {} },
  "synthetic-quakes": { track: "UNCLASSIFIED", fields: {} },
};

/** The lowest label for anything from a source, per the guide (SECRET for sources it doesn't know). */
export function sourceLevel(source: string, guide: Readonly<Record<string, GuideEntry>> = CLASSIFICATION_GUIDE): Level {
  return (guide[source] ?? UNKNOWN_SOURCE).track;
}

/** Unknown sources are treated as SECRET until someone writes them a guide entry. */
export const UNKNOWN_SOURCE: GuideEntry = { track: "SECRET", fields: {} };

/** Labels a track per the guide. Field labels below the track's own are dropped (the track's label already covers them). */
export function labelTrack(track: Track, guide: Readonly<Record<string, GuideEntry>> = CLASSIFICATION_GUIDE): Track {
  const entry = guide[track.source] ?? UNKNOWN_SOURCE;
  const level = highest(track.classification, entry.track);
  const fieldLabels: Partial<Record<LabelledTrackField, Level>> = {};
  for (const field of LABELLED_TRACK_FIELDS) {
    const l = highest(track.fieldLabels?.[field], entry.fields[field]);
    if (!dominates(level, l)) fieldLabels[field] = l;
  }
  const { fieldLabels: _ignored, ...rest } = track;
  return Object.keys(fieldLabels).length > 0 ? { ...rest, classification: level, fieldLabels } : { ...rest, classification: level };
}

/**
 * What one operator may receive of a labelled track: nothing if the track
 * itself is above what they may read (no read up), otherwise the track with
 * every field they may not read set to null and listed in `redacted`. The
 * result's classification is the aggregate of what they got.
 */
export function redactTrack(track: Track, mayRead: (level: Level) => boolean): Track | null {
  const level = track.classification ?? "UNCLASSIFIED";
  if (!mayRead(level)) return null;
  const out: Track = { ...track };
  delete out.fieldLabels;
  const redacted: LabelledTrackField[] = [];
  let aggregate = level;
  for (const field of LABELLED_TRACK_FIELDS) {
    const l = track.fieldLabels?.[field];
    if (!l) continue;
    if (mayRead(l)) {
      if (out[field] !== null) aggregate = highest(aggregate, l);
    } else {
      out[field] = null;
      redacted.push(field);
    }
  }
  out.classification = aggregate;
  if (redacted.length > 0) out.redacted = redacted;
  return out;
}

