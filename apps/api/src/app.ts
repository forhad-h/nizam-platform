import cors from "@fastify/cors";
import { AuthError, bearerToken, type Identity, type TokenVerifier } from "@nizam/auth";
import { ALL_TRACK_SLICES, AuthzUnavailable, visibleTracks, type Authorizer } from "@nizam/authz";
import { NO_ACCESS, ROOM_NAME, ROOMS, roomFor, type BBox, type FeedStatus, type Room, type RoomAccess, type TrackSnapshot } from "@nizam/core";
import type { TrackPoller } from "@nizam/feeds";
import Fastify, { type FastifyInstance } from "fastify";

declare module "fastify" {
  interface FastifyRequest {
    /** The signed-in operator, set for every /api/* request. */
    operator?: Identity;
  }
}

export interface TracksPayload {
  /** Only the tracks this operator may see. */
  snapshot: TrackSnapshot | null;
  status: FeedStatus;
  /** The slices of the picture ("region:compartment") the operator may view. */
  scope: string[];
}

export interface RoomEntry extends Room {
  access: RoomAccess;
}

export interface BuildApiOptions {
  poller: TrackPoller;
  bbox: BBox;
  /** Checks operators' access tokens (Keycloak). Every /api/* route requires one. */
  verifier: TokenVerifier;
  /** Asks the policies (Cerbos) what each operator may see and do. */
  authorizer: Authorizer;
  corsOrigins?: string[];
  logger?: boolean;
  /** Comment line sent to keep idle SSE connections open through proxies. */
  heartbeatMs?: number;
}

export async function buildApi(opts: BuildApiOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false });
  await app.register(cors, { origin: opts.corsOrigins ?? ["http://localhost:3000"] });

  /** The slices of the picture this operator may view. */
  const scopeFor = async (user: Identity) => opts.authorizer.trackSlices(user, ALL_TRACK_SLICES);
  const filtered = (snapshot: TrackSnapshot | null, scope: ReadonlySet<string>): TrackSnapshot | null =>
    snapshot && { ...snapshot, tracks: visibleTracks(snapshot.tracks, scope) };
  const payload = (scope: ReadonlySet<string>, snapshot = opts.poller.latest, status = opts.poller.status): TracksPayload => ({
    snapshot: filtered(snapshot, scope),
    status,
    scope: [...scope],
  });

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

  // No decision from the policies means no access, said plainly.
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AuthzUnavailable) {
      request.log.error({ err }, "cannot check access");
      return reply.code(503).send({ error: "authorization service unavailable" });
    }
    return reply.send(err);
  });

  app.get("/health", async () => ({ status: "ok", feed: opts.poller.status.state }));

  /** Who the API thinks you are, with the attributes the policies look at. */
  app.get("/api/me", async (request) => {
    const { sub, username, name, roles, clearance, regions, needToKnow } = request.operator!;
    return { sub, username, name, roles, clearance, regions, needToKnow };
  });

  app.get("/api/config", async () => ({ bbox: opts.bbox, source: opts.poller.status.source }));

  /** The known rooms this operator may open, with what they may do in each. */
  app.get("/api/rooms", async (request): Promise<{ rooms: RoomEntry[] }> => {
    const access = await opts.authorizer.rooms(request.operator!, ROOMS);
    return { rooms: ROOMS.flatMap((room) => (access.get(room.name)?.read ? [{ ...room, access: access.get(room.name)! }] : [])) };
  });

  /**
   * One room and this operator's access to it, also for ad-hoc rooms. Answers
   * for rooms they may not open too (access all false), so the web app can
   * say why.
   */
  app.get<{ Params: { name: string } }>("/api/rooms/:name", async (request, reply) => {
    if (!ROOM_NAME.test(request.params.name)) return reply.code(400).send({ error: "invalid room name" });
    const room = roomFor(request.params.name);
    const access = (await opts.authorizer.rooms(request.operator!, [room])).get(room.name)!;
    // Don't describe a room to someone who may not open it.
    return access.read ? { ...room, access } : { name: room.name, access: NO_ACCESS };
  });

  app.get("/api/tracks", async (request) => payload(await scopeFor(request.operator!)));

  /**
   * Server-Sent Events: the current picture on connect, then every poll.
   * The browser reads it with fetch (so the token travels in a header, not
   * the URL). The stream ends when the token expires; the browser reconnects
   * with a fresh one.
   */
  app.get("/api/tracks/stream", async (request, reply) => {
    // What this operator may see is fixed for the life of the stream, which
    // ends when their token does; the reconnect asks again.
    const scope = await scopeFor(request.operator!);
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
    send(payload(scope));
    const unsubscribe = opts.poller.subscribe((snapshot, status) => send(payload(scope, snapshot, status)));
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
