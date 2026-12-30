# 0011. Monitoring through the shared OpenTelemetry Collector

Status: Accepted (Plans 15 and 18); supersedes the README's Grafana, Tempo and Loki

## Context
The README names Grafana, Tempo and Loki. The five platforms already share one monitoring setup in bayt-al-hikma: an OpenTelemetry Collector in front of OpenObserve.

## Decision
Nizam sends traces, metrics, logs and audit entries over OTLP to the shared Collector, using bayt-al-hikma's telemetry helpers, when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Its dashboards and alert rules live in `infra/observability` and are loaded with the shared scripts.

## Consequences
- One place to look across the platforms; the backend can change behind the Collector without touching the apps.
- Without the setting nothing is sent, so development needs nothing extra.
