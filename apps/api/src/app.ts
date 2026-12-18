import cors from "@fastify/cors";
import { AuthError, bearerToken, type Identity, type TokenVerifier } from "@nizam/auth";
import type { BBox, FeedStatus, TrackSnapshot } from "@nizam/core";
import type { TrackPoller } from "@nizam/feeds";
import Fastify, { type FastifyInstance } from "fastify";

declare module "fastify" {
  interface FastifyRequest {
    /** The signed-in operator, set for every /api/* request. */
    operator?: Identity;
  }
}

export interface TracksPayload {
  snapshot: TrackSnapshot | null;
  status: FeedStatus;
}

export interface BuildApiOptions {
  poller: TrackPoller;
  bbox: BBox;
  /** Checks operators' access tokens (Keycloak). Every /api/* route requires one. */
  verifier: TokenVerifier;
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

  // Everything under /api needs a signed-in operator; /health stays open for probes.
  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/api/") || request.method === "OPTIONS") return;
    try {
      request.operator = await opts.verifier.verify(bearerToken(request.headers.authorization));
    } catch (err) {
      const code = err instanceof AuthError ? err.code : "invalid";
      if (code === "unavailable") {
        request.log.error({ err }, "cannot check operator tokens");
        return reply.code(503).send({ error: "identity provider unavailable" });
      }
      const challenge = code === "missing" ? 'Bearer realm="nizam"' : `Bearer realm="nizam", error="invalid_token"`;
      return reply.code(401).header("www-authenticate", challenge).send({ error: code === "expired" ? "token expired" : "unauthorized" });
    }
  });

  app.get("/health", async () => ({ status: "ok", feed: opts.poller.status.state }));

  /** Who the API thinks you are. */
  app.get("/api/me", async (request) => {
    const { sub, username, name, roles } = request.operator!;
    return { sub, username, name, roles };
  });

  app.get("/api/config", async () => ({ bbox: opts.bbox, source: opts.poller.status.source }));

  app.get("/api/tracks", async () => payload());

  /**
   * Server-Sent Events: the current picture on connect, then every poll.
   * The browser reads it with fetch (so the token travels in a header, not
   * the URL). The stream ends when the token expires; the browser reconnects
   * with a fresh one.
   */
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
    const expiry = setTimeout(() => {
      res.write("event: expired\ndata: {}\n\n");
      end();
    }, Math.max(0, request.operator!.expiresAt - Date.now()));

    const close = () => {
      clearInterval(heartbeat);
      clearTimeout(expiry);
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
