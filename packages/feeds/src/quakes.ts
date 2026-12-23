import { bboxCenter } from "bayt-al-hikma/geo";
import { fetchUsgsFeed, USGS_FEEDS, UsgsFeedError, type Earthquake, type FetchFn } from "bayt-al-hikma/usgs";
import type { BBox, Quake, QuakeSnapshot } from "@nizam/core";
import { RateLimitedError, UpstreamError, type FeedSource } from "./source";

/** A feed of earthquakes, polled like the air picture. */
export type QuakeSource = FeedSource<QuakeSnapshot>;

/** One USGS earthquake as Nizam's Quake. */
export function quakeFromUsgs(q: Earthquake): Quake {
  return {
    id: q.id,
    source: "usgs",
    time: q.time,
    lon: q.lon,
    lat: q.lat,
    depthKm: q.depthKm,
    magnitude: q.magnitude,
    place: q.place,
    alert: q.alert,
    tsunami: q.tsunami,
  };
}

export interface UsgsOptions {
  /** A USGS GeoJSON summary feed; default M4.5+ of the past week. */
  url?: string;
  fetch?: FetchFn;
  now?: () => number;
}

/**
 * Earthquakes from a USGS summary feed, read with the reader every platform
 * shares (bayt-al-hikma/usgs). The feeds are worldwide; what each operator
 * sees is limited by region later, like aircraft. Asks with the last ETag,
 * so an unchanged feed costs a 304.
 */
export class UsgsQuakeSource implements QuakeSource {
  readonly id = "usgs";
  private etag: string | null = null;
  private last: Quake[] = [];
  private readonly now: () => number;

  constructor(private readonly opts: UsgsOptions = {}) {
    this.now = opts.now ?? Date.now;
  }

  async fetch(_bbox: BBox): Promise<QuakeSnapshot> {
    const result = await fetchUsgsFeed(this.opts.url ?? USGS_FEEDS.m45Week, {
      etag: this.etag,
      userAgent: "nizam-platform (api)",
      ...(this.opts.fetch ? { fetch: this.opts.fetch } : {}),
    }).catch((err: unknown) => {
      throw err instanceof UsgsFeedError ? new UpstreamError(0, err.message) : err;
    });
    if (result.kind === "http_error") {
      if (result.status === 429) throw new RateLimitedError(5 * 60_000);
      throw new UpstreamError(result.status, `USGS feed answered ${result.status}`);
    }
    if (result.kind === "ok") {
      this.etag = result.etag;
      this.last = result.feed.earthquakes.map(quakeFromUsgs).sort((a, b) => b.time - a.time);
    }
    return { source: this.id, fetchedAt: this.now(), quakes: this.last };
  }
}

/** A handful of fixed earthquakes around the box for offline work and tests, plus one far outside it. */
export class SyntheticQuakeSource implements QuakeSource {
  readonly id = "synthetic-quakes";
  constructor(private readonly now: () => number = Date.now) {}

  async fetch(bbox: BBox): Promise<QuakeSnapshot> {
    const t = this.now();
    const { lat, lon } = bboxCenter(bbox);
    const halfLat = (bbox.maxLat - bbox.minLat) / 2;
    const halfLon = (bbox.maxLon - bbox.minLon) / 2;
    const at = (i: number, dLat: number, dLon: number, magnitude: number, hoursAgo: number, place: string): Quake => ({
      id: `synq${i}`,
      source: this.id,
      time: t - hoursAgo * 3_600_000,
      lat: lat + dLat * halfLat,
      lon: lon + dLon * halfLon,
      depthKm: 10 + i * 5,
      magnitude,
      place,
      alert: magnitude >= 6 ? "yellow" : null,
      tsunami: false,
    });
    return {
      source: this.id,
      fetchedAt: t,
      quakes: [
        at(1, 0.5, 0.3, 4.8, 2, "Northern sector, offshore"),
        at(2, -0.6, -0.2, 5.4, 20, "Southern sector, offshore"),
        at(3, 0.2, -0.5, 6.1, 70, "Northern sector, coast"),
        { ...at(4, 0, 0, 4.6, 5, "Far away"), lat: -30, lon: -70 },
      ],
    };
  }
}
