#!/usr/bin/env node
// The shared monitoring stack (bayt-al-hikma/infra/observability: the
// OpenTelemetry Collector and OpenObserve), for Nizam in development.
//
//   pnpm obs:up       start it (OpenObserve on http://localhost:5080)
//   pnpm obs:down     stop it
//   pnpm obs:alerts       import Nizam's alert rules (infra/observability/alerts) and check their SQL
//   pnpm obs:dashboards   import Nizam's dashboards (infra/observability/dashboards) and check their SQL
//
// Then start the API and collab server with OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../../packages/db/package.json"));
const shared = join(dirname(require.resolve("bayt-al-hikma/package.json")), "infra/observability");
const run = (cmd, args, env = {}) => process.exit(spawnSync(cmd, args, { stdio: "inherit", env: { ...process.env, ...env } }).status ?? 1);
const compose = ["compose", "-p", "nizam-obs", "-f", join(shared, "docker-compose.yml")];

switch (process.argv[2]) {
  case "up":
    run("docker", [...compose, "up", "-d", "--wait"], { OBS_PLATFORM: "nizam" });
    break;
  case "down":
    run("docker", [...compose, "down"]);
    break;
  case "dashboards":
    run(process.execPath, [join(shared, "dashboards.mjs"), join(here, "dashboards"), ...process.argv.slice(3)]);
    break;
  case "alerts":
    run(process.execPath, [join(shared, "alerts.mjs"), join(here, "alerts"), ...process.argv.slice(3)], { OBS_ALERT_DESTINATION: process.env.OBS_ALERT_DESTINATION ?? "nizam-alerts" });
    break;
  default:
    console.error("usage: obs.mjs up | down | dashboards [--verify] | alerts [--verify | --fire]");
    process.exit(2);
}
