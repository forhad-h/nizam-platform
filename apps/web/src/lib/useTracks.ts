"use client";

import { bboxSchema, feedStatusSchema, trackSnapshotSchema, type BBox, type FeedStatus, type TrackSnapshot } from "@nizam/core";
import { useEffect, useState } from "react";
import { z } from "zod";
import { apiUrl } from "./config";

const payloadSchema = z.object({ snapshot: trackSnapshotSchema.nullable(), status: feedStatusSchema });

export interface TrackFeed {
  snapshot: TrackSnapshot | null;
  status: FeedStatus | null;
  /** Whether the browser's stream to our API is up (separate from the upstream feed). */
  connected: boolean;
  region: BBox | null;
}

/** Subscribes to the API's Server-Sent Events stream of aircraft tracks. */
export function useTracks(): TrackFeed {
  const [feed, setFeed] = useState<TrackFeed>({ snapshot: null, status: null, connected: false, region: null });

  useEffect(() => {
    const base = apiUrl();
    let cancelled = false;

    fetch(`${base}/api/config`)
      .then((r) => r.json())
      .then((body: unknown) => {
        const region = bboxSchema.safeParse((body as { bbox?: unknown }).bbox);
        if (!cancelled && region.success) setFeed((f) => ({ ...f, region: region.data }));
      })
      .catch(() => undefined);

    const events = new EventSource(`${base}/api/tracks/stream`);
    events.addEventListener("open", () => setFeed((f) => ({ ...f, connected: true })));
    events.addEventListener("error", () => setFeed((f) => ({ ...f, connected: false })));
    events.addEventListener("tracks", (e) => {
      const parsed = payloadSchema.safeParse(JSON.parse((e as MessageEvent<string>).data));
      if (!parsed.success) return;
      setFeed((f) => ({
        ...f,
        connected: true,
        status: parsed.data.status,
        // Keep the last good picture while the upstream is rate limited or down.
        snapshot: parsed.data.snapshot ?? f.snapshot,
      }));
    });

    return () => {
      cancelled = true;
      events.close();
    };
  }, []);

  return feed;
}
