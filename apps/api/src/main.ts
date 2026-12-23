import { AUDIENCES, createTokenVerifier, issuerFromEnv } from "@nizam/auth";
import { cerbosUrlFromEnv, createCerbosAuthorizer } from "@nizam/authz";
import { createPool, listGeofences, migrate, trackHistory } from "@nizam/db";
import { FeedPoller, TrackPoller } from "@nizam/feeds";
import { buildApi } from "./app";
import { loadConfig } from "./config";
import { GeofenceWatcher } from "./geofences";
import { startRecording } from "./history";

// Local settings from the repo-root .env, if there is one (real env vars win).
try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // No .env file: defaults apply.
}

const config = loadConfig();
const poller = new TrackPoller({
  source: config.source,
  bbox: config.bbox,
  intervalMs: config.pollIntervalMs,
  onError: (err) => console.warn(`[api] ${config.source.id} poll failed: ${err instanceof Error ? err.message : String(err)}`),
});

// Earthquakes (Plan 06b).
const quakes = config.quakes
  ? new FeedPoller({
      source: config.quakes.source,
      bbox: config.bbox,
      intervalMs: config.quakes.pollIntervalMs,
      onError: (err) => console.warn(`[api] ${config.quakes!.source.id} poll failed: ${err instanceof Error ? err.message : String(err)}`),
    })
  : undefined;

// The database: aircraft history (Plan 06b) and the geofences drawn on the maps (Plan 08).
const pool = createPool();
await migrate(pool);
const stopRecording = config.historyHours > 0 ? startRecording(poller, pool, config.historyHours, (msg) => console.warn(`[api] ${msg}`)) : () => {};

// Geofence alerts: on every poll, read the geofences and check the tracks against them.
const alerts = new GeofenceWatcher();
const stopAlerts = poller.subscribe((snapshot) => {
  if (!snapshot) return;
  listGeofences(pool)
    .then((fences) => {
      alerts.setGeofences(fences);
      alerts.evaluate(snapshot.tracks);
    })
    .catch((err: unknown) => console.warn(`[api] geofence check failed: ${err instanceof Error ? err.message : String(err)}`));
});

const verifier = createTokenVerifier({ issuer: issuerFromEnv(), audience: AUDIENCES.api });
const authorizer = createCerbosAuthorizer({ url: cerbosUrlFromEnv() });
const app = await buildApi({
  poller,
  bbox: config.bbox,
  corsOrigins: config.corsOrigins,
  verifier,
  authorizer,
  logger: true,
  ...(quakes ? { quakes } : {}),
  alerts,
  ...(config.historyHours > 0 ? { history: (n: string, since: number) => trackHistory(pool, n, since) } : {}),
});
poller.start();
quakes?.start();
await app.listen({ port: config.port, host: config.host });
app.log.info(`accepting operator tokens from ${verifier.issuer}; access decisions from Cerbos at ${authorizer.url}`);
app.log.info(`polling ${config.source.id} every ${config.pollIntervalMs / 1000}s for bbox ${JSON.stringify(config.bbox)}`);

const shutdown = async () => {
  poller.stop();
  quakes?.stop();
  stopRecording();
  stopAlerts();
  await app.close();
  await pool.end();
  process.exit(0);
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
