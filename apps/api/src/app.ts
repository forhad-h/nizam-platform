import cors from "@fastify/cors";
import type { BBox, FeedStatus, TrackSnapshot } from "@nizam/core";
import type { TrackPoller } from "@nizam/feeds";
import Fastify, { type FastifyInstance } from "fastify";

export interface TracksPayload {
  snapshot: TrackSnapshot | null;
  status: FeedStatus;
}

export interface BuildApiOptions {
  poller: TrackPoller;
  bbox: BBox;
  corsOrigins?: string[];
  logger?: boolean;
  /** Comment line sent to keep idle SSE connections open through proxies. */
  heartbeatMs?: number;
}

export async function buildApi(opts: BuildApiOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false });
  await app.register(cors, { origin: opts.corsOrigins ?? ["http://localhost:3000"] });

  const payload = (): TracksPayload => ({ snapshot: opts.poller.latest, status: opts.poller.status });

  // Open SSE streams, ended when the server shuts down.
  const streams = new Set<() => void>();
  app.addHook("onClose", async () => {
    for (const end of streams) end();
  });

  app.get("/health", async () => ({ status: "ok", feed: opts.poller.status.state }));

  app.get("/api/config", async () => ({ bbox: opts.bbox, source: opts.poller.status.source }));

  app.get("/api/tracks", async () => payload());

  /** Server-Sent Events: the current picture on connect, then every poll. */
  app.get("/api/tracks/stream", (request, reply) => {
    reply.hijack();
    const res = reply.raw;
    const origin = request.headers.origin;
    const allowed = origin && (opts.corsOrigins ?? []).includes(origin) ? origin : undefined;
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      ...(allowed ? { "access-control-allow-origin": allowed, vary: "Origin" } : {}),
    });

    const send = (data: TracksPayload) => res.write(`event: tracks\ndata: ${JSON.stringify(data)}\n\n`);
    send(payload());
    const unsubscribe = opts.poller.subscribe((snapshot, status) => send({ snapshot, status }));
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), opts.heartbeatMs ?? 15_000);

    const close = () => {
      clearInterval(heartbeat);
      unsubscribe();
      streams.delete(end);
    };
    const end = () => {
      close();
      res.end();
    };
    streams.add(end);
    request.raw.on("close", close);
  });

  return app;
}
