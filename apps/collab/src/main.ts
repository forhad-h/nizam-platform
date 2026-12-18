import { AUDIENCES, createTokenVerifier, issuerFromEnv } from "@nizam/auth";
import { createPool, migrate } from "@nizam/db";
import { createCollabServer } from "./server";

// Local settings from the repo-root .env, if there is one (real env vars win).
try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // No .env file: defaults apply.
}

const pool = createPool();
await migrate(pool);

const verifier = createTokenVerifier({ issuer: issuerFromEnv(), audience: AUDIENCES.collab });

const server = createCollabServer({
  pool,
  verifier,
  port: Number(process.env.COLLAB_PORT ?? 1234),
  stopOnSignals: false,
});
await server.listen();
console.log(`[collab] accepting operator tokens from ${verifier.issuer}`);

// Flush pending document writes to Postgres before closing the pool.
const shutdown = async () => {
  await server.destroy();
  await pool.end();
  process.exit(0);
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
