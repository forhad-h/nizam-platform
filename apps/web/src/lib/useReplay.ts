"use client";

import { annotationSchema, levelSchema, trackSnapshotSchema, type Annotation, type Level, type TrackSnapshot } from "@nizam/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { apiUrl } from "./config";
import { apiErrorOf } from "./apiErrors";

const spanSchema = z.object({ span: z.object({ from: z.number(), to: z.number() }).nullable() });
const pictureSchema = z.object({ at: z.number(), snapshot: trackSnapshotSchema, classification: levelSchema });
const mapSchema = z.object({
  annotations: z.array(z.intersection(annotationSchema, z.object({ classification: levelSchema, layer: levelSchema.nullable() }))),
  classification: levelSchema,
});

const eventsSchema = z.object({
  events: z.array(
    z.object({ at: z.number(), kind: z.enum(["alert", "anomaly", "decision"]), severity: z.string(), text: z.string(), classification: levelSchema }),
  ),
});
/** Something that happened during the recorded span: an alert, an anomaly or a decision on a plan. */
export type TimelineEvent = z.infer<typeof eventsSchema>["events"][number];

/** A drawing as it stood at the replayed moment, with its label and layer. */
export type ReplayedAnnotation = Annotation & { classification: Level; layer: Level | null };

/** How far replay moves per second of playback, in ms of recorded time. */
export const SPEEDS = [1, 10, 60] as const;

export interface Replay {
  /** Replay is on: the map shows the recorded picture at `at`, not the live one. */
  active: boolean;
  /** The recorded span, once asked (null when nothing is recorded or replay is off at the API). */
  span: { from: number; to: number } | null;
  at: number;
  playing: boolean;
  speed: (typeof SPEEDS)[number];
  snapshot: TrackSnapshot | null;
  classification: Level;
  /** The room's drawings at that moment (Plan 16), or null where the server keeps no map history. */
  annotations: ReplayedAnnotation[] | null;
  mapClassification: Level;
  /** Alerts, anomalies and decisions over the recorded span, for the timeline (empty where the server keeps none). */
  events: TimelineEvent[];
  error: string | null;
  /** Starts replay, at `at` if given (kept within the record), else near its end. */
  start(at?: number): void;
  stop(): void;
  seek(at: number): void;
  setPlaying(playing: boolean): void;
  setSpeed(speed: (typeof SPEEDS)[number]): void;
}

/** Where replay starts: ten minutes before the end of the record, or its start if shorter. */
export function startOf(span: { from: number; to: number }): number {
  return Math.max(span.from, span.to - 10 * 60_000);
}

/** One step of playback: `ms` of wall time at `speed`, stopping at the end of the record. */
export function step(at: number, span: { from: number; to: number }, speed: number, ms: number): number {
  return Math.min(span.to, at + speed * ms);
}

/**
 * Replay of the recorded air picture (Plan 16). Asks the API how far back the
 * record goes, then the picture at each moment the operator scrubs or plays
 * to. The API filters and redacts it for them exactly as the live picture.
 */
export function useReplay(room: string, getAccessToken: () => Promise<string>): Replay {
  const [active, setActive] = useState(false);
  const [span, setSpan] = useState<{ from: number; to: number } | null>(null);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(10);
  const [picture, setPicture] = useState<{ snapshot: TrackSnapshot; classification: Level } | null>(null);
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [map, setMap] = useState<{ annotations: ReplayedAnnotation[]; classification: Level } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const get = useCallback(
    async (path: string) => {
      const res = await fetch(`${apiUrl()}${path}`, { headers: { authorization: `Bearer ${await getAccessToken()}` }, cache: "no-store" });
      if (!res.ok) throw new Error(await apiErrorOf(res, res.status === 404 ? "Replay is switched off on this server." : undefined));
      return res.json() as Promise<unknown>;
    },
    [getAccessToken],
  );

  const start = useCallback((startAt?: number) => {
    setError(null);
    get("/api/replay")
      .then((body) => {
        const { span } = spanSchema.parse(body);
        if (!span) throw new Error("Nothing has been recorded yet.");
        setSpan(span);
        setAt(startAt === undefined ? startOf(span) : Math.min(span.to, Math.max(span.from, startAt)));
        setPicture(null);
        setActive(true);
        get(`/api/replay/events?room=${encodeURIComponent(room)}&from=${span.from}&to=${span.to}`)
          .then((b) => setEvents(eventsSchema.parse(b).events))
          .catch(() => setEvents([]));
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [get, room]);

  const stop = useCallback(() => {
    setActive(false);
    setPlaying(false);
    setPicture(null);
    setMap(null);
    setEvents([]);
  }, []);

  // The picture at the current moment; a request in flight is dropped when a newer one starts.
  const latest = useRef(0);
  useEffect(() => {
    if (!active) return;
    const asked = ++latest.current;
    const t = setTimeout(() => {
      get(`/api/replay/picture?at=${Math.round(at)}`)
        .then((body) => {
          if (asked !== latest.current) return;
          const p = pictureSchema.parse(body);
          setPicture({ snapshot: p.snapshot, classification: p.classification });
          setError(null);
        })
        .catch((err: unknown) => {
          if (asked === latest.current) setError(err instanceof Error ? err.message : String(err));
        });
      // The map as it stood then; a server without map history leaves the live drawings up.
      get(`/api/replay/map?room=${encodeURIComponent(room)}&at=${Math.round(at)}`)
        .then((body) => {
          if (asked === latest.current) setMap(mapSchema.parse(body));
        })
        .catch(() => {
          if (asked === latest.current) setMap(null);
        });
    }, 150);
    return () => clearTimeout(t);
  }, [active, at, get, room]);

  // Playback: a step every second, pausing at the end of the record.
  useEffect(() => {
    if (!active || !playing || !span) return;
    const i = setInterval(() => {
      setAt((a) => {
        const next = step(a, span, speed, 1_000);
        if (next >= span.to) setPlaying(false);
        return next;
      });
    }, 1_000);
    return () => clearInterval(i);
  }, [active, playing, span, speed]);

  return {
    active,
    span,
    at,
    playing,
    speed,
    snapshot: active ? (picture?.snapshot ?? null) : null,
    classification: picture?.classification ?? "UNCLASSIFIED",
    annotations: active ? (map?.annotations ?? null) : null,
    mapClassification: map?.classification ?? "UNCLASSIFIED",
    events: active ? events : [],
    error,
    start,
    stop,
    seek: (t: number) => setAt(span ? Math.min(span.to, Math.max(span.from, t)) : t),
    setPlaying,
    setSpeed,
  };
}
