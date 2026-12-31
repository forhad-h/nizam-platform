import { SpanKind, SpanStatusCode, type Span } from "@opentelemetry/api";
import { extractTraceContext, getTracer, lazyHistogram, lazyUpDownCounter } from "bayt-al-hikma/telemetry";
import type { FastifyInstance, FastifyRequest } from "fastify";

/**
 * Traces and metrics for the API (Plan 18), on the shared helpers in
 * bayt-al-hikma/telemetry. They do nothing until the SDK is started
 * (startTracing in main, when OTEL_EXPORTER_OTLP_ENDPOINT is set).
 *
 * One SERVER span per request (health probes aside), named by method and route (never the query,
 * which can name a room or a time), continuing a `traceparent` the caller
 * sent; the request duration as the standard HTTP histogram; open live
 * streams as a gauge.
 */
const tracer = getTracer("nizam-api");
const duration = lazyHistogram("nizam-api", "http.server.request.duration", { unit: "s", description: "How long API requests take" });
export const openStreams = lazyUpDownCounter("nizam-api", "nizam.stream.connections", { description: "Open live picture streams" });

const spans = new WeakMap<FastifyRequest, { span: Span; started: number }>();

export function instrumentApi(app: FastifyInstance): void {
  // Report the gauge from the start, so a dashboard shows 0 rather than nothing.
  openStreams.add(0);
  app.addHook("onRequest", async (request) => {
    const route = request.routeOptions.url ?? "unmatched";
    // Health probes come every few seconds and say nothing worth a trace.
    if (route === "/health" || route === "/health/ready") return;
    const span = tracer.startSpan(
      `${request.method} ${route}`,
      { kind: SpanKind.SERVER, attributes: { "http.request.method": request.method, "http.route": route } },
      extractTraceContext(request.headers as Record<string, string | undefined>),
    );
    spans.set(request, { span, started: performance.now() });
  });
  app.addHook("onResponse", async (request, reply) => {
    const entry = spans.get(request);
    if (!entry) return;
    spans.delete(request);
    const route = request.routeOptions.url ?? "unmatched";
    const status = reply.statusCode;
    entry.span.setAttribute("http.response.status_code", status);
    if (request.operator) entry.span.setAttribute("enduser.id", request.operator.username);
    if (status >= 500) entry.span.setStatus({ code: SpanStatusCode.ERROR });
    entry.span.end();
    duration.record((performance.now() - entry.started) / 1000, { "http.request.method": request.method, "http.route": route, "http.response.status_code": status });
  });
}
