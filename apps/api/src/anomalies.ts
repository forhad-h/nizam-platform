import { bboxContains } from "bayt-al-hikma/geo";
import { labelTrack, type Anomaly, type BBox, type Track, type TrackSnapshot } from "@nizam/core";

export interface AnomalyRules {
  /** A turn sharper than this many degrees... */
  turnDeg: number;
  /** ...within this many seconds is a course change. */
  turnWindowS: number;
  /** Only for tracks faster than this (m/s): slow or hovering ones turn on the spot. */
  minSpeedMps: number;
  /** A track that vanishes this far (degrees) inside the box has gone dark; nearer the edge it just flew out. */
  edgeMarginDeg: number;
}

export const DEFAULT_RULES: AnomalyRules = { turnDeg: 60, turnWindowS: 60, minSpeedMps: 50, edgeMarginDeg: 0.3 };

/** The smallest angle between two headings, 0 to 180. */
export function headingChange(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

interface Seen {
  track: Track;
  /** Recent headings with their report times (unix s), for the turn window. */
  headings: Array<{ at: number; deg: number }>;
}

/**
 * Watches the polls of the air picture for anomalies (Plan 10). Each one is
 * raised once: a track's course change when it happens, going dark when it
 * vanishes mid-picture (cleared when it returns), a feed falling silent when
 * a poll that had tracks comes back empty.
 */
export class AnomalyDetector {
  private seen = new Map<string, Seen>();
  private dark = new Set<string>();
  private feedHadTracks = false;
  private readonly anomalies: Anomaly[] = [];
  private readonly listeners = new Set<(a: Anomaly) => void>();
  private seq = 0;

  constructor(
    private readonly bbox: BBox,
    private readonly rules: AnomalyRules = DEFAULT_RULES,
    private readonly keep = 200,
  ) {}

  recent(): readonly Anomaly[] {
    return this.anomalies;
  }

  subscribe(listener: (a: Anomaly) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Looks at one poll's snapshot; returns what it raised. */
  observe(snapshot: TrackSnapshot, now = Date.now()): Anomaly[] {
    const raised: Anomaly[] = [];
    const raise = (kind: Anomaly["kind"], severity: Anomaly["severity"], detail: string, track: Track | null) =>
      raised.push({
        id: `n${now.toString(36)}-${(this.seq++).toString(36)}`,
        time: now,
        kind,
        severity,
        detail,
        track,
        source: track?.source ?? snapshot.source,
        classification: track?.classification ?? "UNCLASSIFIED",
      });

    const current = new Map<string, Track>();
    for (const raw of snapshot.tracks) current.set(`${raw.source}:${raw.id}`, labelTrack(raw));

    // Feed silence: tracks last time, none now.
    if (this.feedHadTracks && current.size === 0) raise("feed_silent", "warning", `${snapshot.source} sent no tracks`, null);
    this.feedHadTracks = current.size > 0;

    for (const [key, track] of current) {
      this.dark.delete(key);
      const prev = this.seen.get(key);
      const headings = (prev?.headings ?? []).filter((h) => track.lastContact - h.at <= this.rules.turnWindowS);
      if (track.headingDeg !== null && (prev?.track.lastContact ?? -1) !== track.lastContact) {
        const fast = (track.velocityMps ?? 0) >= this.rules.minSpeedMps;
        const sharpest = headings.reduce<{ at: number; deg: number; turn: number } | null>((best, h) => {
          const turn = headingChange(h.deg, track.headingDeg!);
          return turn > (best?.turn ?? 0) ? { ...h, turn } : best;
        }, null);
        if (fast && sharpest && sharpest.turn >= this.rules.turnDeg) {
          raise("course_change", "warning", `turned ${Math.round(sharpest.turn)}° in ${Math.max(1, Math.round(track.lastContact - sharpest.at))} s`, track);
          headings.length = 0; // One alert per turn.
        }
        headings.push({ at: track.lastContact, deg: track.headingDeg });
      }
      this.seen.set(key, { track, headings });
    }

    // Gone dark: last seen well inside the box, missing now.
    const { minLat, minLon, maxLat, maxLon } = this.bbox;
    const m = this.rules.edgeMarginDeg;
    const inner = { minLat: minLat + m, minLon: minLon + m, maxLat: maxLat - m, maxLon: maxLon - m };
    for (const [key, { track }] of this.seen) {
      if (current.has(key)) continue;
      if (!this.dark.has(key) && bboxContains(inner, track)) {
        raise("went_dark", "critical", "stopped reporting inside the picture", track);
        this.dark.add(key);
      }
      // Forget it once it has been gone a while; it alerts again only after it returns.
      if (now / 1000 - track.lastContact > 3_600) {
        this.seen.delete(key);
        this.dark.delete(key);
      }
    }

    for (const a of raised) {
      this.anomalies.push(a);
      for (const l of this.listeners) l(a);
    }
    if (this.anomalies.length > this.keep) this.anomalies.splice(0, this.anomalies.length - this.keep);
    return raised;
  }
}
