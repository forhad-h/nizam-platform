import { AUDIENCES, createTokenVerifier, issuerFromEnv } from "@nizam/auth";
import { cerbosUrlFromEnv, createCerbosAuthorizer } from "@nizam/authz";
import { AuditLog, coaDecisionsBetween, databaseReady, migrateWhenReady, coaHistory, coaStatuses, createPool, eventsBetween, recordEvent, decideCoa, documentStateAt, historySpan, importTrackReports, loadDocumentState, reportsBetween, listGeofences, pictureAt, readAudit, trackHistory, verifyAuditLog } from "@nizam/db";
import { FeedPoller, TrackPoller } from "@nizam/feeds";
import { cerbosReadyUrl, httpReady, issuerReadyUrl, listAnnotations, listCoas, type Track } from "@nizam/core";
import { shipLogs, startTracing } from "@nizam/db/log-shipping";
import { generateSigningKeyPair } from "bayt-al-hikma/signing";
import * as Y from "yjs";
import { buildApi } from "./app";
import { loadConfig } from "./config";
import { AnomalyDetector } from "./anomalies";
import { GeofenceWatcher } from "./geofences";
import { startRecording } from "./history";

// Local settings from the repo-root .env, if there is one (real env vars win).
try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // No .env file: defaults apply.
}

// Traces and metrics to the shared monitoring setup (Plan 18), when OTEL_EXPORTER_OTLP_ENDPOINT is set.
const telemetry = startTracing("nizam-api");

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
const pool = createPool(undefined, { onIdleError: (err) => console.warn(`[api] database connection lost: ${err.message}`) });
await migrateWhenReady(pool, { log: (msg) => console.warn(`[api] ${msg}`) });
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

// Anomalies on the air picture (Plan 10).
const anomalies = new AnomalyDetector(config.bbox);
let lastObserved = 0;
const stopAnomalies = poller.subscribe((snapshot) => {
  if (!snapshot || snapshot.fetchedAt === lastObserved) return;
  lastObserved = snapshot.fetchedAt;
  anomalies.observe(snapshot);
});

const verifier = createTokenVerifier({ issuer: issuerFromEnv(), audience: AUDIENCES.api });
const authorizer = createCerbosAuthorizer({ url: cerbosUrlFromEnv() });
// Alerts and anomalies are kept as raised, for the replay timeline (Plan 16).
const keepEvent = (e: Parameters<typeof recordEvent>[1]) =>
  recordEvent(pool, e).catch((err: unknown) => console.warn(`[api] could not keep a ${e.kind}: ${err instanceof Error ? err.message : String(err)}`));
const stopKeepingAlerts = config.historyHours > 0 ? alerts.subscribe((a) => void keepEvent({ kind: "alert", at: a.time, body: a })) : () => {};
const stopKeepingAnomalies = config.historyHours > 0 ? anomalies.subscribe((a) => void keepEvent({ kind: "anomaly", at: a.time, body: a })) : () => {};

// The hash-chained audit log of every request (Plan 15), shared with the collab server.
// Air-gap bundles (Plan 14). Without a configured key, make one for this run and trust it, for development.
let bundleKeys = config.bundles.keys;
const trustedBundles = new Map(config.bundles.trusted);
if (!bundleKeys) {
  bundleKeys = await generateSigningKeyPair();
  trustedBundles.set(config.bundles.origin, bundleKeys.publicKey);
  console.warn("[api] no NIZAM_BUNDLE_PUBLIC_KEY/NIZAM_BUNDLE_PRIVATE_KEY: bundles are signed with a key made for this run, which only this run trusts");
}

// Logs and audit entries to the shared monitoring setup, when OTEL_EXPORTER_OTLP_ENDPOINT is set.
const logs = shipLogs("nizam-api");
const auditLog = new AuditLog(pool, (msg) => console.error(`[api] audit: ${msg}`), undefined, logs?.audit);

const app = await buildApi({
  poller,
  bbox: config.bbox,
  corsOrigins: config.corsOrigins,
  tilePackagesDir: config.tilePackagesDir,
  verifier,
  authorizer,
  logger: logs ? { stream: logs.stream } : true,
  ...(quakes ? { quakes } : {}),
  alerts,
  anomalies,
  ...(config.historyHours > 0
    ? {
        history: (n: string, since: number) => trackHistory(pool, n, since),
        replay: {
          pictureAt: (at: number) => pictureAt(pool, at, Math.max(180_000, 3 * config.pollIntervalMs)),
          span: () => historySpan(pool),
          events: (from: number, to: number) => eventsBetween(pool, from, to),
          mapAt: async (document: string, at: number) => {
            const state = await documentStateAt(pool, document, at);
            const ydoc = new Y.Doc();
            if (state) Y.applyUpdate(ydoc, state);
            return listAnnotations(ydoc);
          },
        },
      }
    : {}),
  bundles: {
    origin: config.bundles.origin,
    ...bundleKeys,
    trusted: trustedBundles,
    load: (document: string) => loadDocumentState(pool, document),
    ...(config.historyHours > 0
      ? { reportsBetween: (from: number, to: number) => reportsBetween(pool, from, to), importReports: (r: readonly Track[]) => importTrackReports(pool, r) }
      : {}),
  },
  coas: {
    statuses: (doc) => coaStatuses(pool, doc),
    history: (doc, id) => coaHistory(pool, doc, id),
    decide: (d) => decideCoa(pool, d),
    between: (doc, from, to) => coaDecisionsBetween(pool, doc, from, to),
    saved: async (doc) => {
      const state = await loadDocumentState(pool, doc);
      const ydoc = new Y.Doc();
      if (state) Y.applyUpdate(ydoc, state);
      return listCoas(ydoc);
    },
  },
  dependencies: {
    database: () => databaseReady(pool),
    authorization: () => httpReady(cerbosReadyUrl(authorizer.url)),
    identity: () => httpReady(issuerReadyUrl(verifier.issuer)),
  },
  audit: { record: (e) => auditLog.record(e), recent: (o) => readAudit(pool, o), verify: () => verifyAuditLog(pool) },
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
  stopAnomalies();
  stopKeepingAlerts();
  stopKeepingAnomalies();
  await app.close();
  await auditLog.flush();
  await logs?.close();
  await telemetry?.shutdown();
  await pool.end();
  process.exit(0);
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
