import type { BBox, FeedStatus, TrackSnapshot } from "@nizam/core";
import { nextPollDelayMs } from "bayt-al-hikma/opensky";
import { RateLimitedError, type FeedSource } from "./source";

export interface PollerOptions<S extends { fetchedAt: number } = TrackSnapshot> {
  source: FeedSource<S>;
  bbox: BBox;
  intervalMs: number;
  /** Upper bound for exponential backoff after errors. */
  maxBackoffMs?: number;
  /** Abort a single request after this long. */
  requestTimeoutMs?: number;
  now?: () => number;
  onError?: (err: unknown) => void;
}

export type PollerListener<S = TrackSnapshot> = (snapshot: S | null, status: FeedStatus) => void;

/**
 * Polls one TrackSource on a schedule, keeps the latest snapshot and fans it
 * out to subscribers. Backs off exponentially on errors and honours the
 * upstream's retry-after on rate limits, so one server protects the feed's
 * quota no matter how many browsers are watching.
 */
export class FeedPoller<S extends { fetchedAt: number }> {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: AbortController | null = null;
  private failures = 0;
  private running = false;
  private readonly listeners = new Set<PollerListener<S>>();
  private readonly now: () => number;
  latest: S | null = null;
  status: FeedStatus;

  constructor(private readonly opts: PollerOptions<S>) {
    this.now = opts.now ?? Date.now;
    this.status = {
      source: opts.source.id,
      state: "starting",
      lastSuccessAt: null,
      lastError: null,
      nextPollAt: null,
    };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.poll();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.inflight?.abort();
    this.inflight = null;
  }

  subscribe(listener: PollerListener<S>): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Delay before the next poll given the outcome of the last one (the rule every platform's poller shares). */
  nextDelay(err: unknown): number {
    const rateLimited = err instanceof RateLimitedError;
    return nextPollDelayMs({
      intervalMs: this.opts.intervalMs,
      failures: err === undefined ? 0 : this.failures,
      rateLimited,
      retryAfterMs: rateLimited ? err.retryAfterMs : null,
      maxBackoffMs: this.opts.maxBackoffMs ?? 5 * 60_000,
    });
  }

  private async poll(): Promise<void> {
    if (!this.running) return;
    const controller = new AbortController();
    this.inflight = controller;
    const timeout = setTimeout(() => controller.abort(), this.opts.requestTimeoutMs ?? 20_000);
    let error: unknown = undefined;
    try {
      const snapshot = await this.opts.source.fetch(this.opts.bbox, controller.signal);
      if (!this.running) return;
      this.latest = snapshot;
      this.failures = 0;
      this.status = { ...this.status, state: "ok", lastSuccessAt: snapshot.fetchedAt, lastError: null };
    } catch (err) {
      if (!this.running) return;
      error = err;
      this.failures += 1;
      this.status = {
        ...this.status,
        state: err instanceof RateLimitedError ? "rate_limited" : "error",
        lastError: err instanceof Error ? err.message : String(err),
      };
      this.opts.onError?.(err);
    } finally {
      clearTimeout(timeout);
      if (this.inflight === controller) this.inflight = null;
    }

    const delay = this.nextDelay(error);
    this.status = { ...this.status, nextPollAt: this.now() + delay };
    this.emit();
    this.timer = setTimeout(() => void this.poll(), delay);
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener(this.latest, this.status);
      } catch (err) {
        this.opts.onError?.(err);
      }
    }
  }
}

/** Polls a TrackSource: the live air (and later maritime) picture. */
export class TrackPoller extends FeedPoller<TrackSnapshot> {}
