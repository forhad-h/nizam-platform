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

const server = createCollabServer({
  pool,
  port: Number(process.env.COLLAB_PORT ?? 1234),
  stopOnSignals: false,
});
await server.listen();

// Flush pending document writes to Postgres before closing the pool.
const shutdown = async () => {
  await server.destroy();
  await pool.end();
  process.exit(0);
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
