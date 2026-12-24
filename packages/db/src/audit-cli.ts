import { verifyAuditLog } from "./audit-store";
import { createPool, databaseUrl } from "./pool";

// pnpm audit:verify: checks the whole audit chain; exits 1 if it is broken.
const pool = createPool();
try {
  const check = await verifyAuditLog(pool);
  const where = new URL(databaseUrl()).host;
  if (check.ok) {
    console.log(`Audit log on ${where}: ${check.count} entries, chain intact`);
  } else {
    const why = { hash_mismatch: "its content was changed", broken_link: "a row before it was removed, inserted or reordered", genesis: "the first row is not the start of a chain" }[check.reason];
    console.error(`Audit log on ${where}: chain broken at entry ${check.seq} (${why})`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 2;
} finally {
  await pool.end();
}
