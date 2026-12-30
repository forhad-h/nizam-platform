import { telemetrySettingsFromEnv } from "bayt-al-hikma/telemetry";
import { OtlpLogStream, startTelemetry, type RunningTelemetry } from "bayt-al-hikma/telemetry-node";
import { Writable } from "node:stream";
import type { AuditEntry } from "./audit-store";

/**
 * Shipping logs to the shared monitoring setup (bayt-al-hikma's OpenTelemetry
 * Collector and OpenObserve). When OTEL_EXPORTER_OTLP_ENDPOINT is set, a
 * service's log lines and every audit entry it writes are sent there as OTLP
 * logs by the shared `OtlpLogStream`, beside stdout and the audit table; the
 * table stays the record (its hash chain is what proves nothing changed).
 * Unset, nothing is sent.
 */
export interface LogShipping {
  /** A stream for the service's own pino logger: stdout, and the Collector. */
  stream: Writable;
  /** Sends one audit entry as a log line; pass to AuditLog as `onWritten`. */
  audit(entry: AuditEntry & { at: number }): void;
  /** Sends what waits; call before exiting. */
  close(): Promise<void>;
  stats(): { sent: number; dropped: number; failedSends: number };
}

/** One audit entry as a pino-style JSON line: refused and failed actions are warnings, so alerts can watch them. */
export function auditLogLine(entry: AuditEntry & { at: number }): string {
  return JSON.stringify({
    time: entry.at,
    level: entry.outcome === "allowed" ? 30 : entry.outcome === "denied" ? 40 : 50,
    msg: `${entry.actor} ${entry.action} ${entry.resource}: ${entry.outcome}`,
    event: "audit",
    audit_service: entry.service,
    actor: entry.actor,
    action: entry.action,
    resource: entry.resource,
    outcome: entry.outcome,
    ...(entry.detail ? { detail: entry.detail } : {}),
  });
}

export function shipLogs(serviceName: string, env: NodeJS.ProcessEnv = process.env, options: ConstructorParameters<typeof OtlpLogStream>[1] = {}): LogShipping | null {
  if (!env.OTEL_EXPORTER_OTLP_ENDPOINT) return null;
  const otlp = new OtlpLogStream(telemetrySettingsFromEnv(env, { serviceName, namespace: "nizam" }), options);
  const stream = new Writable({
    write(chunk: Buffer | string, _enc, done) {
      process.stdout.write(chunk);
      otlp.write(chunk, done);
    },
  });
  return {
    stream,
    audit: (entry) => void otlp.write(`${auditLogLine(entry)}\n`),
    close: () => new Promise((resolve) => otlp.end(() => resolve())),
    stats: () => ({ ...otlp.stats }),
  };
}

/**
 * Traces and metrics to the shared monitoring setup (Plan 18), with the shared
 * SDK start from bayt-al-hikma/telemetry-node: OTLP/HTTP to
 * OTEL_EXPORTER_OTLP_ENDPOINT. Unset, nothing starts and the instruments the
 * services declare stay no-ops. Call first thing in `main`.
 */
export function startTracing(serviceName: string, env: NodeJS.ProcessEnv = process.env): RunningTelemetry | null {
  if (!env.OTEL_EXPORTER_OTLP_ENDPOINT) return null;
  return startTelemetry(telemetrySettingsFromEnv(env, { serviceName, namespace: "nizam" }));
}
