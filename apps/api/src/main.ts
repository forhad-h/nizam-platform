import { AUDIENCES, createTokenVerifier, issuerFromEnv } from "@nizam/auth";
import { cerbosUrlFromEnv, createCerbosAuthorizer } from "@nizam/authz";
import { createPool, migrate, trackHistory } from "@nizam/db";
import { FeedPoller, TrackPoller } from "@nizam/feeds";
import { buildApi } from "./app";
import { loadConfig } from "./config";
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

// Aircraft history in the track store (Plan 06b).
const pool = config.historyHours > 0 ? createPool() : null;
if (pool) await migrate(pool);
const stopRecording = pool ? startRecording(poller, pool, config.historyHours, (msg) => console.warn(`[api] ${msg}`)) : () => {};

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
  ...(pool ? { history: (n: string, since: number) => trackHistory(pool, n, since) } : {}),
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
  await app.close();
  await pool?.end();
  process.exit(0);
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
