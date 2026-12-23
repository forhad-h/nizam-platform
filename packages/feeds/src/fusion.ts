import { labelTrack, trackSchema, type BBox, type Track, type TrackSnapshot } from "@nizam/core";
import { z } from "zod";
import { UpstreamError, type FetchLike, type TrackSource } from "./source";

/** What the fusion service knows about a feed (see services/fusion/nizam_fusion/model.py). */
export interface SourceModel {
  /** Position error, one standard deviation, metres. */
  sigmaM: number;
  /** Whether the feed's ids name the same object every time (ADS-B does, radar plots don't). */
  identified: boolean;
  /** How often a report from it is a real object, 0 to 1. */
  reliability: number;
}

/** The demo feeds' models. A deployment tunes these per sensor. */
export const SOURCE_MODELS: Readonly<Record<string, SourceModel>> = {
  opensky: { sigmaM: 50, identified: true, reliability: 0.9 },
  synthetic: { sigmaM: 50, identified: true, reliability: 0.9 },
  "synthetic-radar": { sigmaM: 500, identified: false, reliability: 0.6 },
};

/** Fields a Track always has, possibly null; the service leaves empty ones out of its answer. */
const NULLABLE = ["callsign", "country", "altitudeM", "velocityMps", "headingDeg", "verticalRateMps"] as const;
const responseSchema = z.object({
  tracks: z.array(
    z.preprocess(
      (t) => (t && typeof t === "object" ? { ...Object.fromEntries(NULLABLE.map((k) => [k, null])), onGround: false, ...t } : t),
      trackSchema,
    ),
  ),
});

export interface FusedSourceOptions {
  /** The feeds to fuse, polled together. */
  sources: TrackSource[];
  /** The fusion service, e.g. http://localhost:8090. */
  url: string;
  models?: Readonly<Record<string, SourceModel>>;
  fetch?: FetchLike;
  now?: () => number;
}

/**
 * Track fusion (Plan 09) as one TrackSource: asks every feed for its picture,
 * labels each report per the classification guide, and has the fusion service
 * (services/fusion, probabilistic data association) merge them into one set
 * of tracks. A feed that fails is left out of that cycle; if all fail, so
 * does the poll.
 */
export class FusedSource implements TrackSource {
  readonly id = "fusion";
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;

  constructor(private readonly opts: FusedSourceOptions) {
    this.fetchImpl = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.now = opts.now ?? Date.now;
  }

  async fetch(bbox: BBox, signal?: AbortSignal): Promise<TrackSnapshot> {
    const results = await Promise.allSettled(this.opts.sources.map((s) => s.fetch(bbox, signal)));
    const snapshots = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    if (snapshots.length === 0) {
      const first = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
      throw first?.reason ?? new Error("no feeds to fuse");
    }
    const models = this.opts.models ?? SOURCE_MODELS;
    const res = await this.fetchImpl(`${this.opts.url.replace(/\/$/, "")}/fuse`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        snapshots: snapshots.map((s) => ({ source: s.source, tracks: s.tracks.map((t) => labelTrack(t)) })),
        sources: Object.fromEntries(snapshots.filter((s) => models[s.source]).map((s) => [s.source, models[s.source]])),
      }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) throw new UpstreamError(res.status, `fusion service answered ${res.status}`);
    const body = responseSchema.parse(await res.json());
    return { source: this.id, fetchedAt: this.now(), tracks: body.tracks as Track[] };
  }
}
