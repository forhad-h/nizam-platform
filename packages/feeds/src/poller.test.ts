import type { BBox, TrackSnapshot } from "@nizam/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrackPoller } from "./poller";
import { RateLimitedError, type TrackSource } from "./source";

const bbox: BBox = { minLat: 0, minLon: 0, maxLat: 1, maxLon: 1 };
const snapshot = (n: number): TrackSnapshot => ({ source: "fake", fetchedAt: n, tracks: [] });

/** A source whose outcomes are scripted call by call. */
function scripted(outcomes: Array<TrackSnapshot | Error>): TrackSource & { calls: number } {
  return {
    id: "fake",
    calls: 0,
    async fetch() {
      const outcome = outcomes[Math.min(this.calls++, outcomes.length - 1)]!;
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
  };
}

describe("TrackPoller", () => {
  beforeEach(() => vi.useFakeTimers({ now: 0 }));
  afterEach(() => vi.useRealTimers());

  it("polls on the interval and publishes snapshots", async () => {
    const source = scripted([snapshot(1), snapshot(2)]);
    const poller = new TrackPoller({ source, bbox, intervalMs: 10_000 });
    const seen: Array<number | undefined> = [];
    poller.subscribe((s) => seen.push(s?.fetchedAt));
    poller.start();

    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([1]);
    expect(poller.status).toMatchObject({ state: "ok", lastSuccessAt: 1, nextPollAt: 10_000 });

    await vi.advanceTimersByTimeAsync(9_999);
    expect(source.calls).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual([1, 2]);
    poller.stop();
  });

  it("backs off exponentially on errors and resets after a success", async () => {
    const boom = new Error("boom");
    const source = scripted([boom, boom, boom, snapshot(9), snapshot(10)]);
    const poller = new TrackPoller({ source, bbox, intervalMs: 1_000, maxBackoffMs: 3_000 });
    poller.start();

    await vi.advanceTimersByTimeAsync(0); // call 1 fails -> wait 2s
    expect(poller.status.state).toBe("error");
    expect(poller.status.lastError).toBe("boom");
    await vi.advanceTimersByTimeAsync(2_000); // call 2 fails -> wait min(4s, 3s cap)
    expect(source.calls).toBe(2);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(source.calls).toBe(2);
    await vi.advanceTimersByTimeAsync(1); // call 3 fails -> capped 3s
    await vi.advanceTimersByTimeAsync(3_000); // call 4 succeeds -> back to 1s
    expect(poller.status.state).toBe("ok");
    expect(poller.latest?.fetchedAt).toBe(9);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(source.calls).toBe(5);
    poller.stop();
  });

  it("waits for the upstream's retry-after when rate limited", async () => {
    const source = scripted([new RateLimitedError(120_000), snapshot(1)]);
    const poller = new TrackPoller({ source, bbox, intervalMs: 15_000 });
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(poller.status.state).toBe("rate_limited");
    expect(poller.status.nextPollAt).toBe(120_000);
    await vi.advanceTimersByTimeAsync(119_999);
    expect(source.calls).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(source.calls).toBe(2);
    poller.stop();
  });

  it("stops cleanly and ignores late results", async () => {
    const source = scripted([snapshot(1)]);
    const poller = new TrackPoller({ source, bbox, intervalMs: 1_000 });
    const listener = vi.fn();
    poller.subscribe(listener);
    poller.start();
    poller.stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(listener).not.toHaveBeenCalled();
    expect(poller.latest).toBeNull();
  });
});
