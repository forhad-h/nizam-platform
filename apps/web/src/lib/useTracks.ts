"use client";

import {
  bboxSchema,
  feedStatusSchema,
  levelSchema,
  quakeSnapshotSchema,
  trackSnapshotSchema,
  type BBox,
  type FeedStatus,
  type Level,
  alertSchema,
  anomalySchema,
  type Alert,
  type Anomaly,
  type QuakeSnapshot,
  type TrackSnapshot,
} from "@nizam/core";
import { useEffect, useState } from "react";
import { z } from "zod";
import { apiUrl } from "./config";
import { createSseParser } from "./sse";
import { apiErrorOf } from "./apiErrors";

const payloadSchema = z.object({
  snapshot: trackSnapshotSchema.nullable(),
  status: feedStatusSchema,
  /** Slices of the picture ("region:compartment") the policies let this operator see; the API sends only those tracks. */
  scope: z.array(z.string()).default([]),
  /** Aggregate classification of the tracks sent (Plan 06). */
  classification: levelSchema.default("UNCLASSIFIED"),
});

const quakesPayloadSchema = z.object({
  snapshot: quakeSnapshotSchema.nullable(),
  status: feedStatusSchema,
  classification: levelSchema.default("UNCLASSIFIED"),
});

/** Earthquakes from the same stream (Plan 06b), when the API has them switched on. */
export interface QuakeFeed {
  snapshot: QuakeSnapshot | null;
  status: FeedStatus;
  classification: Level;
}

export interface TrackFeed {
  snapshot: TrackSnapshot | null;
  status: FeedStatus | null;
  /** Whether the browser's stream to our API is up (separate from the upstream feed). */
  connected: boolean;
  /** Why the stream is down, when the API said (e.g. access checks unavailable); null otherwise. */
  problem: string | null;
  region: BBox | null;
  /** What the operator may see of the picture, e.g. ["strait-north:air"]. */
  scope: string[];
  /** The highest label among the tracks received. */
  classification: Level;
  quakes: QuakeFeed | null;
  /** Geofence alerts this operator may see, newest first (Plan 08). */
  alerts: Alert[];
  /** Anomalies on tracks this operator may see, newest first (Plan 10). */
  anomalies: Anomaly[];
}

class Unauthorized extends Error {}
/** The API answered but can't serve the stream; the message says why, for the operator. */
class ApiProblem extends Error {}

/** How many geofence alerts the panel keeps. */
const MAX_ALERTS = 30;

const sameScope = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Subscribes to the API's Server-Sent Events stream of aircraft tracks.
 * Read with fetch rather than EventSource so the access token goes in the
 * Authorization header. The API ends the stream when the token expires; we
 * reconnect at once with a renewed one, and back off on other failures.
 */
export function useTracks(getAccessToken: () => Promise<string>): TrackFeed {
  const [feed, setFeed] = useState<TrackFeed>({
    snapshot: null,
    status: null,
    connected: false,
    problem: null,
    region: null,
    scope: [],
    classification: "UNCLASSIFIED",
    quakes: null,
    alerts: [],
    anomalies: [],
  });

  useEffect(() => {
    const base = apiUrl();
    const abort = new AbortController();
    const { signal } = abort;

    const authed = async (path: string) => {
      const res = await fetch(`${base}${path}`, {
        headers: { authorization: `Bearer ${await getAccessToken()}` },
        cache: "no-store",
        signal,
      });
      if (res.status === 401) throw new Unauthorized();
      if (!res.ok || !res.body) throw new ApiProblem(await apiErrorOf(res));
      return res;
    };

    authed("/api/config")
      .then((r) => r.json())
      .then((body: unknown) => {
        const region = bboxSchema.safeParse((body as { bbox?: unknown }).bbox);
        if (region.success) setFeed((f) => ({ ...f, region: region.data }));
      })
      .catch(() => undefined);

    const stream = async () => {
      let failures = 0;
      while (!signal.aborted) {
        try {
          const res = await authed("/api/tracks/stream");
          failures = 0;
          setFeed((f) => ({ ...f, connected: true, problem: null }));
          const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
          const parse = createSseParser();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            for (const e of parse(value)) {
              if (e.event === "alerts" || e.event === "alert") {
                const body = JSON.parse(e.data) as unknown;
                const list = e.event === "alerts" ? z.object({ alerts: z.array(alertSchema) }).safeParse(body) : z.array(alertSchema).safeParse([body]);
                const incoming = list.success ? (Array.isArray(list.data) ? list.data : list.data.alerts) : [];
                if (incoming.length > 0) {
                  setFeed((f) => {
                    const known = new Set(f.alerts.map((a) => a.id));
                    const merged = [...incoming.filter((a) => !known.has(a.id)), ...f.alerts].sort((a, b) => b.time - a.time);
                    return { ...f, alerts: merged.slice(0, MAX_ALERTS) };
                  });
                }
                continue;
              }
              if (e.event === "anomalies" || e.event === "anomaly") {
                const body = JSON.parse(e.data) as unknown;
                const list = e.event === "anomalies" ? z.object({ anomalies: z.array(anomalySchema) }).safeParse(body) : z.array(anomalySchema).safeParse([body]);
                const incoming = list.success ? (Array.isArray(list.data) ? list.data : list.data.anomalies) : [];
                if (incoming.length > 0) {
                  setFeed((f) => {
                    const known = new Set(f.anomalies.map((a) => a.id));
                    const merged = [...incoming.filter((a) => !known.has(a.id)), ...f.anomalies].sort((a, b) => b.time - a.time);
                    return { ...f, anomalies: merged.slice(0, MAX_ALERTS) };
                  });
                }
                continue;
              }
              if (e.event === "quakes") {
                const q = quakesPayloadSchema.safeParse(JSON.parse(e.data));
                // Keep the last earthquakes while the feed is down.
                if (q.success) setFeed((f) => ({ ...f, quakes: { ...q.data, snapshot: q.data.snapshot ?? f.quakes?.snapshot ?? null } }));
                continue;
              }
              if (e.event !== "tracks") continue;
              const parsed = payloadSchema.safeParse(JSON.parse(e.data));
              if (!parsed.success) continue;
              setFeed((f) => {
                // Keep the last good picture (and its marking) while the upstream is rate limited or down.
                const kept = !parsed.data.snapshot && sameScope(f.scope, parsed.data.scope);
                return {
                  ...f,
                  connected: true,
                  status: parsed.data.status,
                  scope: parsed.data.scope,
                  snapshot: parsed.data.snapshot ?? (kept ? f.snapshot : null),
                  classification: kept ? f.classification : parsed.data.classification,
                };
              });
            }
          }
          // Stream ended (token expired or API restarting): reconnect straight away.
        } catch (err) {
          if (signal.aborted) return;
          setFeed((f) => ({ ...f, connected: false, problem: err instanceof ApiProblem ? err.message : null }));
          // A refused token means getAccessToken couldn't renew it; the sign-in screen takes over.
          failures += 1;
          const delay = err instanceof Unauthorized ? 5_000 : Math.min(30_000, 1_000 * 2 ** Math.min(failures, 5));
          await new Promise((r) => setTimeout(r, delay));
        }
      }
    };
    void stream();

    return () => abort.abort();
  }, [getAccessToken]);

  return feed;
}
