import type { Track, TrackSnapshot } from "@nizam/core";

/**
 * Plan 17: what the GPU layers draw for a dense picture, kept in the browser
 * from the pictures this operator already received (so nothing above their
 * clearance is ever added): each aircraft's recent path, and points for the
 * density heatmap and hexagon counts.
 */
export interface PathPoint {
  /** Unix ms of the report. */
  at: number;
  lon: number;
  lat: number;
  /** Metres, or null when unknown or withheld. */
  altitudeM: number | null;
}

export interface TrackPath {
  /** `${source}:${id}`. */
  key: string;
  callsign: string | null;
  points: PathPoint[];
}

/** How far back paths reach, and the most points one path keeps. */
export const PATH_WINDOW_MS = 30 * 60_000;
export const MAX_PATH_POINTS = 240;

export const trackKey = (t: Pick<Track, "source" | "id">) => `${t.source}:${t.id}`;

/**
 * The paths after a new picture: each aircraft in it gets its position
 * added (once per report time), points older than the window go, and
 * aircraft with nothing left in the window go too. Returns a new map; the old one is untouched.
 */
export function extendPaths(paths: ReadonlyMap<string, TrackPath>, snapshot: TrackSnapshot | null, now: number, windowMs = PATH_WINDOW_MS): Map<string, TrackPath> {
  const next = new Map<string, TrackPath>();
  const since = now - windowMs;
  const seen = new Set<string>();
  for (const t of snapshot?.tracks ?? []) {
    const key = trackKey(t);
    seen.add(key);
    const at = t.lastContact * 1000;
    const old = paths.get(key)?.points.filter((p) => p.at >= since) ?? [];
    const last = old.at(-1);
    const points = last && last.at >= at ? old : [...old, { at, lon: t.lon, lat: t.lat, altitudeM: t.altitudeM }];
    next.set(key, { key, callsign: t.callsign, points: points.slice(-MAX_PATH_POINTS) });
  }
  for (const [key, path] of paths) {
    if (seen.has(key)) continue;
    const points = path.points.filter((p) => p.at >= since);
    if (points.length > 0) next.set(key, { ...path, points });
  }
  return next;
}

/** Paths with at least two points, as [lon, lat] lists for a path layer. */
export function drawablePaths(paths: ReadonlyMap<string, TrackPath>): Array<{ key: string; path: [number, number][] }> {
  return [...paths.values()].filter((p) => p.points.length >= 2).map((p) => ({ key: p.key, path: p.points.map((q) => [q.lon, q.lat] as [number, number]) }));
}

/** Points for the density layers: airborne aircraft in the current picture. */
export function densityPoints(tracks: readonly Track[]): Array<[number, number]> {
  return tracks.filter((t) => !t.onGround).map((t) => [t.lon, t.lat]);
}

/** How much heights are stretched in the 3D view, so cruising altitudes read at regional zoom. */
export const HEIGHT_SCALE = 3;

/**
 * Aircraft at their altitude for the 3D view: metres times HEIGHT_SCALE.
 * An aircraft whose altitude is unknown or withheld stays on the ground,
 * marked as such, rather than placed at a made-up height.
 */
export function aircraftInThreeD(tracks: readonly Track[]): Array<{ key: string; position: [number, number, number]; known: boolean }> {
  return tracks.map((t) => {
    const known = t.altitudeM !== null && !t.onGround;
    return { key: trackKey(t), position: [t.lon, t.lat, known ? Math.max(0, t.altitudeM!) * HEIGHT_SCALE : 0], known };
  });
}

/** Paths with heights for the 3D view (points without a height sit on the ground). */
export function drawablePaths3d(paths: ReadonlyMap<string, TrackPath>): Array<{ key: string; path: [number, number, number][] }> {
  return [...paths.values()]
    .filter((p) => p.points.length >= 2)
    .map((p) => ({ key: p.key, path: p.points.map((q) => [q.lon, q.lat, Math.max(0, q.altitudeM ?? 0) * HEIGHT_SCALE] as [number, number, number]) }));
}
