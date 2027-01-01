import { AUDIENCES, createTokenVerifier, issuerFromEnv } from "@nizam/auth";
import { cerbosUrlFromEnv, createCerbosAuthorizer } from "@nizam/authz";
import { cerbosReadyUrl, httpReady, issuerReadyUrl } from "@nizam/core";
import { AuditLog, createPool, databaseReady, migrateWhenReady } from "@nizam/db";
import { shipLogs, startTracing } from "@nizam/db/log-shipping";
import { createCollabServer } from "./server";

// Local settings from the repo-root .env, if there is one (real env vars win).
try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // No .env file: defaults apply.
}

// Traces and metrics to the shared monitoring setup (Plan 18), when OTEL_EXPORTER_OTLP_ENDPOINT is set.
const telemetry = startTracing("nizam-collab");

const pool = createPool(undefined, { onIdleError: (err) => console.warn(`[collab] database connection lost: ${err.message}`) });
await migrateWhenReady(pool, { log: (msg) => console.warn(`[collab] ${msg}`) });

const verifier = createTokenVerifier({ issuer: issuerFromEnv(), audience: AUDIENCES.collab });

const authorizer = createCerbosAuthorizer({ url: cerbosUrlFromEnv() });

// The hash-chained audit log (Plan 15), shared with the API.
// Audit entries also go to the shared monitoring setup, when OTEL_EXPORTER_OTLP_ENDPOINT is set.
const logs = shipLogs("nizam-collab");
const audit = new AuditLog(pool, (msg) => console.error(`[collab] audit: ${msg}`), undefined, logs?.audit);

const server = createCollabServer({
  pool,
  audit,
  verifier,
  authorizer,
  port: Number(process.env.COLLAB_PORT ?? 1234),
  stopOnSignals: false,
  // Several collab servers behind one address share maps through Postgres (Plan 18).
  relay: process.env.NIZAM_COLLAB_RELAY === "postgres",
  dependencies: {
    database: () => databaseReady(pool),
    authorization: () => httpReady(cerbosReadyUrl(authorizer.url)),
    identity: () => httpReady(issuerReadyUrl(verifier.issuer)),
  },
});
await server.listen();
console.log(`[collab] accepting operator tokens from ${verifier.issuer}; room access from Cerbos at ${authorizer.url}`);

// Flush pending document writes to Postgres before closing the pool.
const shutdown = async () => {
  await server.destroy();
  await audit.flush();
  await logs?.close();
  await telemetry?.shutdown();
  await pool.end();
  process.exit(0);
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
