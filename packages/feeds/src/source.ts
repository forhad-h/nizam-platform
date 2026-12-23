import type { BBox, TrackSnapshot } from "@nizam/core";

/**
 * Anything that can return the current tracks inside a bounding box.
 *
 * Nizam reads feeds directly for now. When the al-Idrisi ingestion pipeline is
 * running, an IdrisiSource implementing this same interface replaces the
 * direct adapters without touching the poller, the API or the UI.
 */
export type TrackSource = FeedSource<TrackSnapshot>;

/** Anything a poller can ask for the current picture of one kind (tracks, earthquakes) inside a box. */
export interface FeedSource<S> {
  /** Short id used in snapshots and logs, e.g. "opensky". */
  readonly id: string;
  fetch(bbox: BBox, signal?: AbortSignal): Promise<S>;
}

/** The upstream told us to slow down. */
export class RateLimitedError extends Error {
  constructor(
    public readonly retryAfterMs: number,
    message = `rate limited, retry after ${Math.round(retryAfterMs / 1000)}s`,
  ) {
    super(message);
    this.name = "RateLimitedError";
  }
}

export class UpstreamError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "UpstreamError";
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
