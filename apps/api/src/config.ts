import { parseBBox, type BBox } from "@nizam/core";
import { OpenSkySource, SyntheticSource, type TrackSource } from "@nizam/feeds";

/** Taiwan Strait, the example region from the spec; 12 sq deg, one OpenSky credit per request. */
export const DEFAULT_BBOX = "22,119,26,122";

export interface ApiConfig {
  port: number;
  host: string;
  corsOrigins: string[];
  bbox: BBox;
  source: TrackSource;
  pollIntervalMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const bbox = parseBBox(env.TRACK_BBOX ?? DEFAULT_BBOX);
  const kind = (env.TRACK_SOURCE ?? "opensky").toLowerCase();

  let source: TrackSource;
  let defaultInterval: number;
  if (kind === "synthetic") {
    source = new SyntheticSource(Number(env.SYNTHETIC_AIRCRAFT ?? 24));
    defaultInterval = 5_000;
  } else if (kind === "opensky") {
    const opensky = new OpenSkySource({
      clientId: env.OPENSKY_CLIENT_ID || undefined,
      clientSecret: env.OPENSKY_CLIENT_SECRET || undefined,
    });
    source = opensky;
    // Anonymous OpenSky allows ~400 requests a day; an account allows ~4000.
    defaultInterval = opensky.authenticated ? 30_000 : 120_000;
  } else {
    throw new Error(`Unknown TRACK_SOURCE "${kind}" (expected "opensky" or "synthetic")`);
  }

  const pollIntervalMs = Number(env.TRACK_POLL_INTERVAL_MS ?? defaultInterval);
  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 1_000) {
    throw new Error("TRACK_POLL_INTERVAL_MS must be at least 1000");
  }

  return {
    port: Number(env.API_PORT ?? 4000),
    host: env.API_HOST ?? "0.0.0.0",
    corsOrigins: (env.CORS_ORIGINS ?? "http://localhost:3000").split(",").map((s) => s.trim()).filter(Boolean),
    bbox,
    source,
    pollIntervalMs,
  };
}
