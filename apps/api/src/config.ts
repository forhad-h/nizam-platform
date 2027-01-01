import { parseBBox, parseTrustedKeys, type BBox } from "@nizam/core";
import {
  FusedSource,
  OpenSkySource,
  SyntheticQuakeSource,
  SyntheticRadarSource,
  SyntheticSource,
  UsgsQuakeSource,
  type QuakeSource,
  type TrackSource,
} from "@nizam/feeds";

/** Taiwan Strait, the example region from the spec; 12 sq deg, one OpenSky credit per request. */
export const DEFAULT_BBOX = "22,119,26,122";

export interface ApiConfig {
  port: number;
  host: string;
  corsOrigins: string[];
  bbox: BBox;
  source: TrackSource;
  pollIntervalMs: number;
  /** Earthquakes (Plan 06b), or null when switched off. */
  quakes: { source: QuakeSource; pollIntervalMs: number } | null;
  /** How long aircraft history is kept, in hours (0 keeps none). */
  historyHours: number;
  /**
   * Air-gap bundles (Plan 14): this site's name, its Ed25519 key pair (base64,
   * as bayt-al-hikma/signing makes them; null to make one at start, for
   * development), and the sites whose bundles it accepts.
   */
  bundles: { origin: string; keys: { publicKey: string; privateKey: string } | null; trusted: Map<string, string> };
  /** Folder of map tile packages served to operators (Plan 13), or null. */
  tilePackagesDir: string | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const bbox = parseBBox(env.TRACK_BBOX ?? DEFAULT_BBOX);
  const kind = (env.TRACK_SOURCE ?? "opensky").toLowerCase();

  let source: TrackSource;
  let defaultInterval: number;
  if (kind === "synthetic") {
    // SYNTHETIC_ANOMALIES=1 makes one aircraft turn back and another go dark now and then (Plan 10).
    source = new SyntheticSource(Number(env.SYNTHETIC_AIRCRAFT ?? 24), 7, Date.now, { anomalies: env.SYNTHETIC_ANOMALIES === "1" });
    defaultInterval = 5_000;
  } else if (kind === "opensky") {
    const opensky = new OpenSkySource({
      clientId: env.OPENSKY_CLIENT_ID || undefined,
      clientSecret: env.OPENSKY_CLIENT_SECRET || undefined,
    });
    source = opensky;
    // Anonymous OpenSky allows ~400 requests a day; an account allows ~4000.
    defaultInterval = opensky.authenticated ? 30_000 : 120_000;
  } else if (kind === "fusion") {
    // Track fusion (Plan 09): synthetic ADS-B and exercise radar, merged by the fusion service.
    const aircraft = new SyntheticSource(Number(env.SYNTHETIC_AIRCRAFT ?? 24));
    source = new FusedSource({ sources: [aircraft, new SyntheticRadarSource(aircraft)], url: env.FUSION_URL || "http://localhost:8090" });
    defaultInterval = 5_000;
  } else {
    throw new Error(`Unknown TRACK_SOURCE "${kind}" (expected "opensky", "synthetic" or "fusion")`);
  }

  const pollIntervalMs = Number(env.TRACK_POLL_INTERVAL_MS ?? defaultInterval);
  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 1_000) {
    throw new Error("TRACK_POLL_INTERVAL_MS must be at least 1000");
  }

  const quakeKind = (env.QUAKE_SOURCE ?? "usgs").toLowerCase();
  let quakes: ApiConfig["quakes"];
  if (quakeKind === "off") quakes = null;
  else if (quakeKind === "usgs") quakes = { source: new UsgsQuakeSource(env.USGS_FEED_URL ? { url: env.USGS_FEED_URL } : {}), pollIntervalMs: 300_000 };
  else if (quakeKind === "synthetic") quakes = { source: new SyntheticQuakeSource(), pollIntervalMs: 60_000 };
  else throw new Error(`Unknown QUAKE_SOURCE "${quakeKind}" (expected "usgs", "synthetic" or "off")`);
  if (quakes && env.QUAKE_POLL_INTERVAL_MS) {
    const ms = Number(env.QUAKE_POLL_INTERVAL_MS);
    if (!Number.isFinite(ms) || ms < 1_000) throw new Error("QUAKE_POLL_INTERVAL_MS must be at least 1000");
    quakes.pollIntervalMs = ms;
  }

  const historyHours = Number(env.TRACK_HISTORY_HOURS ?? 24);
  if (!Number.isFinite(historyHours) || historyHours < 0) throw new Error("TRACK_HISTORY_HOURS must be 0 or more");

  return {
    port: Number(env.API_PORT ?? 4000),
    host: env.API_HOST ?? "0.0.0.0",
    corsOrigins: (env.CORS_ORIGINS ?? "http://localhost:3000").split(",").map((s) => s.trim()).filter(Boolean),
    bbox,
    source,
    pollIntervalMs,
    quakes,
    historyHours,
    tilePackagesDir: env.NIZAM_TILE_PACKAGES_DIR || null,
    bundles: {
      origin: env.NIZAM_SITE_NAME || "nizam-dev",
      keys: env.NIZAM_BUNDLE_PUBLIC_KEY && env.NIZAM_BUNDLE_PRIVATE_KEY ? { publicKey: env.NIZAM_BUNDLE_PUBLIC_KEY, privateKey: env.NIZAM_BUNDLE_PRIVATE_KEY } : null,
      trusted: parseTrustedKeys(env.NIZAM_BUNDLE_TRUSTED_KEYS),
    },
  };
}
