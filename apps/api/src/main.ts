import { AUDIENCES, createTokenVerifier, issuerFromEnv } from "@nizam/auth";
import { cerbosUrlFromEnv, createCerbosAuthorizer } from "@nizam/authz";
import { TrackPoller } from "@nizam/feeds";
import { buildApi } from "./app";
import { loadConfig } from "./config";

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

const verifier = createTokenVerifier({ issuer: issuerFromEnv(), audience: AUDIENCES.api });
const authorizer = createCerbosAuthorizer({ url: cerbosUrlFromEnv() });
const app = await buildApi({ poller, bbox: config.bbox, corsOrigins: config.corsOrigins, verifier, authorizer, logger: true });
poller.start();
await app.listen({ port: config.port, host: config.host });
app.log.info(`accepting operator tokens from ${verifier.issuer}; access decisions from Cerbos at ${authorizer.url}`);
app.log.info(`polling ${config.source.id} every ${config.pollIntervalMs / 1000}s for bbox ${JSON.stringify(config.bbox)}`);

const shutdown = async () => {
  poller.stop();
  await app.close();
  process.exit(0);
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
