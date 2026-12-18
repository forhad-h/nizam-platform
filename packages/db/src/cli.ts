import { createPool, databaseUrl } from "./pool";
import { migrate } from "./migrate";

const pool = createPool();
try {
  const applied = await migrate(pool);
  const where = new URL(databaseUrl()).host;
  console.log(applied.length ? `Applied ${applied.join(", ")} on ${where}` : `Database on ${where} is up to date`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
