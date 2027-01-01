import cors from "@fastify/cors";
import { AuthError, bearerToken, type Identity, type TokenVerifier } from "@nizam/auth";
import { aggregateOf, ALL_LABELLED_TRACK_SLICES, AuthzUnavailable, TrackView, type Authorizer } from "@nizam/authz";
import {
  BUNDLE_FORMAT,
  type Bundle,
  bundleFileName,
  dominates,
  encodeState,
  signBundle,
  verifyBundle,
  coaDigest,
  coaContent,
  COA_STATUSES,
  annotationLevel,
  highest,
  isLevel,
  transitionFor,
  parseMapDocument,
  levelsAbove,
  levelSlug,
  mapDocumentName,
  NO_ACCESS,
  ROOM_NAME,
  ROOMS,
  roomFor,
  roomForDocument,
  type Alert,
  type Annotation,
  type Coa,
  type CoaStatus,
  type Anomaly,
  type BBox,
  type FeedStatus,
  type Level,
  type Room,
  type RoomAccess,
  type QuakeSnapshot,
  type Track,
  type TrackSnapshot,
} from "@nizam/core";
import { CoaConflict, isDatabaseUnavailable, type AuditCheck, type AuditEntry, type AuditRow, type CoaDecision, type PictureEvent } from "@nizam/db";
import type { FeedPoller, TrackPoller } from "@nizam/feeds";
import Fastify, { type FastifyInstance } from "fastify";
import type { AlertSource, RawAlert } from "./geofences";
import { instrumentApi, openStreams } from "./telemetry";
import { registerTilePackages } from "./tiles";

declare module "fastify" {
  interface FastifyRequest {
    /** The signed-in operator, set for every /api/* request. */
    operator?: Identity;
  }
}

export interface TracksPayload {
  /** Only the tracks this operator may see, with fields above their clearance withheld. */
  snapshot: TrackSnapshot | null;
  status: FeedStatus;
  /** The slices of the picture ("region:compartment") the operator may view. */
  scope: string[];
  /** Aggregate classification of the tracks sent: the highest label among them. */
  classification: Level;
}

export interface QuakesPayload {
  /** Only the earthquakes this operator may see. */
  snapshot: QuakeSnapshot | null;
  status: FeedStatus;
  classification: Level;
}

/** One aircraft's recent path, as this operator may see it. */
export interface HistoryPayload {
  track: string;
  points: Array<{ time: number; lon: number; lat: number; altitudeM: number | null }>;
  classification: Level;
}

export interface RoomEntry extends Room {
  access: RoomAccess;
}

/** A classified layer of a room (annotations labelled above the room) that the operator may open. */
export interface LayerEntry {
  level: Level;
  /** Its collab document, e.g. "map-default.secret". */
  document: string;
  access: RoomAccess;
}

export interface BuildApiOptions {
  poller: TrackPoller;
  bbox: BBox;
  /** Checks operators' access tokens (Keycloak). Every /api/* route requires one. */
  verifier: TokenVerifier;
  /** Asks the policies (Cerbos) what each operator may see and do. */
  authorizer: Authorizer;
  /** Earthquakes (Plan 06b), when switched on. */
  quakes?: FeedPoller<QuakeSnapshot>;
  /** Unusual behaviour on the live picture (Plan 10), when switched on. */
  anomalies?: { recent(): readonly Anomaly[]; subscribe(listener: (a: Anomaly) => void): () => void };
  /** Tracks entering geofences (Plan 08), when switched on. */
  alerts?: AlertSource;
  /** A track's recorded reports since a time (epoch ms), from the track store (Plan 06b). */
  history?: (trackNumber: string, sinceMs: number) => Promise<Track[]>;
  /** Decisions on courses of action (Plan 11), and the plans as last saved by the collab server. */
  coas?: {
    statuses(document: string): Promise<Map<string, CoaDecision>>;
    history(document: string, coaId: string): Promise<CoaDecision[]>;
    decide(d: Parameters<typeof import("@nizam/db").decideCoa>[1]): Promise<CoaDecision>;
    saved(document: string): Promise<Coa[]>;
    /** Every decision in a document between two times, for the replay timeline. */
    between?(document: string, fromMs: number, toMs: number): Promise<CoaDecision[]>;
  };
  /** Replay of the recorded picture (Plan 16), from the track store. */
  replay?: {
    pictureAt(atMs: number): Promise<Track[]>;
    span(): Promise<{ from: number; to: number } | null>;
    /** A map document's annotations as last saved at or before a time, from its snapshots. */
    mapAt?(document: string, atMs: number): Promise<Annotation[]>;
    /** Geofence alerts and anomalies raised between two times, as kept. */
    events?(fromMs: number, toMs: number): Promise<PictureEvent[]>;
  };
  /**
   * Air-gap bundles (Plan 14): this site's name and Ed25519 key pair (keys as
   * in bayt-al-hikma/signing), the sites whose bundles it accepts (name to
   * public key), and each map document's state as the collab server last saved it.
   */
  bundles?: {
    origin: string;
    publicKey: string;
    privateKey: string;
    trusted: ReadonlyMap<string, string>;
    load(document: string): Promise<Uint8Array | null>;
    /** Recorded aircraft reports between two times (epoch ms), when history is kept. */
    reportsBetween?(fromMs: number, toMs: number): Promise<{ reports: Track[]; truncated: boolean }>;
    /** Adds reports carried in to the history; resolves to how many were new. */
    importReports?(reports: readonly Track[]): Promise<number>;
  };
  /** The hash-chained audit log (Plan 15), when switched on: every /api request is recorded. */
  audit?: {
    record(entry: AuditEntry): void;
    recent(opts: { limit?: number; before?: number; actor?: string }): Promise<AuditRow[]>;
    verify(): Promise<AuditCheck>;
  };
  corsOrigins?: string[];
  /** Folder of map tile packages (.pmtiles) served to signed-in operators (Plan 13), or none. */
  tilePackagesDir?: string | null;
  /** Fastify's logger: on, off, or writing to a stream (e.g. stdout and the shared monitoring setup). */
  logger?: boolean | { stream: NodeJS.WritableStream };
  /** Comment line sent to keep idle SSE connections open through proxies. */
  heartbeatMs?: number;
  /**
   * What the API needs to answer, each checked by /health/ready (Plan 18
   * failure drills): e.g. the database, the access rules, the identity provider.
   * Each check resolves true when that dependency answers.
   */
  dependencies?: Record<string, () => Promise<boolean>>;
}

/** The most aircraft history a bundle carries, in hours. */
export const MAX_BUNDLE_HOURS = 6;

export async function buildApi(opts: BuildApiOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false });
  // The bundle route names its file (with its marking) in content-disposition, which the web app reads.
  await app.register(cors, { origin: opts.corsOrigins ?? ["http://localhost:3000"], exposedHeaders: ["content-disposition", "content-range", "content-length", "etag", "accept-ranges"] });

  /** What of the picture this operator may view: slices, and labels within them. */
  const viewFor = async (user: Identity) => new TrackView(await opts.authorizer.trackSlices(user, ALL_LABELLED_TRACK_SLICES));
  const payload = (view: TrackView, snapshot = opts.poller.latest, status = opts.poller.status): TracksPayload => {
    const tracks = snapshot ? view.tracks(snapshot.tracks) : [];
    return {
      snapshot: snapshot && { ...snapshot, tracks },
      status,
      scope: view.scope,
      classification: aggregateOf(tracks),
    };
  };

  const quakesPayload = (view: TrackView, snapshot = opts.quakes?.latest ?? null, status = opts.quakes!.status): QuakesPayload => {
    const quakes = snapshot ? view.quakes(snapshot.quakes) : [];
    return { snapshot: snapshot && { ...snapshot, quakes }, status, classification: aggregateOf(quakes) };
  };

  /** The resource the policies are asked about for a collab document: a room, or a layer as "<room>.<level>". */
  const documentResource = (document: string): Room => {
    const doc = parseMapDocument(document);
    return { ...roomForDocument(doc), name: doc.layer ? `${doc.room}.${levelSlug(doc.layer)}` : doc.room };
  };

  /**
   * Filters alerts for one operator: they get an alert only when they may
   * read the map the geofence is drawn on and may see the track, which comes
   * redacted like the live picture. Map access is asked once per map.
   */
  const alertFilter = (user: Identity, view: TrackView) => {
    const maps = new Map<string, Promise<boolean>>();
    const mayRead = (document: string) => {
      let ok = maps.get(document);
      if (!ok) {
        const resource = documentResource(document);
        ok = opts.authorizer.rooms(user, [resource]).then((a) => a.get(resource.name)?.read === true);
        maps.set(document, ok);
      }
      return ok;
    };
    return async (alert: RawAlert): Promise<Alert | null> => {
      const [track] = view.tracks([alert.track]);
      if (!track || !(await mayRead(alert.geofence.document))) return null;
      return { ...alert, track, classification: highest(alert.geofence.classification, track.classification) };
    };
  };
  const visibleAlerts = async (filter: ReturnType<typeof alertFilter>, limit = 50) =>
    (await Promise.all((opts.alerts?.recent() ?? []).slice(-limit).map(filter))).filter((a): a is Alert => a !== null);

  /** An anomaly as one operator may see it: about a track they may see (redacted), or a feed when they see any of the picture. */
  const anomalyFor = (view: TrackView) => (a: Anomaly): Anomaly | null => {
    if (!a.track) return view.scope.length > 0 ? a : null;
    const [track] = view.tracks([a.track]);
    return track ? { ...a, track, classification: track.classification ?? "UNCLASSIFIED" } : null;
  };
  const visibleAnomalies = (view: TrackView, limit = 50) =>
    (opts.anomalies?.recent() ?? []).slice(-limit).flatMap((a) => anomalyFor(view)(a) ?? []);

  // Traces and request metrics (Plan 18): first, so a request's span covers its sign-in check.
  instrumentApi(app);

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

  // Every request is audited once answered: who, what, on which resource, and whether it was allowed.
  const STREAM_ROUTE = "/api/tracks/stream";
  // Tile reads come by the hundred as the map moves; listing the packages is audited, reading one isn't.
  const TILE_ROUTE = "/api/tiles/:name";
  const resourceOf = (params: unknown, path: string) => {
    const p = (params ?? {}) as Record<string, string>;
    if (p.source && p.id) return `${p.source}:${p.id}`;
    return p.name ?? path;
  };
  if (opts.audit) {
    const audit = opts.audit;
    app.addHook("onResponse", async (request, reply) => {
      if (!request.url.startsWith("/api/") || request.method === "OPTIONS" || request.routeOptions.url === STREAM_ROUTE || request.routeOptions.url === TILE_ROUTE) return;
      const status = reply.statusCode;
      const path = request.url.split("?")[0]!;
      audit.record({
        service: "api",
        actor: request.operator?.username ?? "anonymous",
        action: `${request.method} ${request.routeOptions.url ?? path}`,
        resource: resourceOf(request.params, path),
        outcome: status < 400 ? "allowed" : status === 401 || status === 403 ? "denied" : "error",
        detail: { status },
      });
    });
  }

  // No decision from the policies means no access, said plainly.
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AuthzUnavailable) {
      request.log.error({ err }, "cannot check access");
      return reply.code(503).send({ error: "authorization service unavailable" });
    }
    if (isDatabaseUnavailable(err)) {
      request.log.error({ err }, "cannot reach the database");
      return reply.code(503).send({ error: "database unavailable" });
    }
    return reply.send(err);
  });

  // Liveness: the process answers. Readiness: what it needs answers too, so a
  // load balancer stops sending operators here while, say, the database is down.
  app.get("/health", async () => ({ status: "ok", feed: opts.poller.status.state }));
  app.get("/health/ready", async (_request, reply) => {
    const names = Object.keys(opts.dependencies ?? {});
    const results = await Promise.all(names.map((n) => opts.dependencies![n]!().catch(() => false)));
    const dependencies = Object.fromEntries(names.map((n, i) => [n, results[i] ? "ok" : "down"]));
    const ready = results.every(Boolean);
    return reply.code(ready ? 200 : 503).send({ status: ready ? "ready" : "not ready", dependencies, feed: opts.poller.status.state });
  });

  /** Who the API thinks you are, with the attributes the policies look at. */
  app.get("/api/me", async (request) => {
    const { sub, username, name, roles, clearance, regions, needToKnow } = request.operator!;
    // Whether to offer the audit log screen; no decision means no offer, not a failed page.
    const mayReadAudit = opts.audit ? await opts.authorizer.mayReadAudit(request.operator!).catch(() => false) : false;
    return { sub, username, name, roles, clearance, regions, needToKnow, mayReadAudit };
  });

  app.get("/api/config", async () => ({ bbox: opts.bbox, source: opts.poller.status.source }));

  registerTilePackages(app, opts.tilePackagesDir ?? null);

  /** The known rooms this operator may open, with what they may do in each. */
  app.get("/api/rooms", async (request): Promise<{ rooms: RoomEntry[] }> => {
    const access = await opts.authorizer.rooms(request.operator!, ROOMS);
    return { rooms: ROOMS.flatMap((room) => (access.get(room.name)?.read ? [{ ...room, access: access.get(room.name)! }] : [])) };
  });

  /**
   * One room and this operator's access to it, also for ad-hoc rooms. Answers
   * for rooms they may not open too (access all false), so the web app can
   * say why. Lists the room's classified layers the operator may open.
   */
  /** A room, the operator's access to it, and the classified layers of it they may open. */
  const roomWithLayers = async (user: Identity, name: string) => {
    const room = roomFor(name);
    // The room and each level above it, asked about in one go.
    // Layers are asked about as "<room>.<level>", classified at their level.
    const docs = [null, ...levelsAbove(room.classification)].map((layer) => ({
      layer,
      document: mapDocumentName(room.name, layer),
      resource: { ...roomForDocument({ room: room.name, layer }), name: layer ? `${room.name}.${levelSlug(layer)}` : room.name },
    }));
    const access = await opts.authorizer.rooms(user, docs.map((d) => d.resource));
    const roomAccess = access.get(room.name)!;
    const layers: LayerEntry[] = docs.flatMap(({ layer, document, resource }) => {
      const a = access.get(resource.name)!;
      return layer && a.read ? [{ level: layer, document, access: a }] : [];
    });
    return { room, access: roomAccess, layers };
  };

  app.get<{ Params: { name: string } }>("/api/rooms/:name", async (request, reply) => {
    if (!ROOM_NAME.test(request.params.name)) return reply.code(400).send({ error: "invalid room name" });
    const { room, access, layers } = await roomWithLayers(request.operator!, request.params.name);
    // Don't describe a room to someone who may not open it.
    if (!access.read) return { name: room.name, access: NO_ACCESS };
    return { ...room, access, layers };
  });

  /** This site's bundle key, for the other side of an air gap to trust (Plan 14). */
  app.get("/api/bundles/key", async (_request, reply) => {
    if (!opts.bundles) return reply.code(404).send({ error: "air-gap bundles are switched off" });
    return { origin: opts.bundles.origin, publicKey: opts.bundles.publicKey };
  });

  /**
   * A signed bundle of a room's map: its own document and every classified
   * layer of it this supervisor may open, as last saved, marked with the
   * highest level among them. Room supervisors only: it takes the map out.
   */
  app.get<{ Params: { name: string }; Querystring: { hours?: string } }>("/api/rooms/:name/bundle", async (request, reply) => {
    const b = opts.bundles;
    if (!b) return reply.code(404).send({ error: "air-gap bundles are switched off" });
    if (!ROOM_NAME.test(request.params.name)) return reply.code(400).send({ error: "invalid room name" });
    const user = request.operator!;
    const { room, access, layers } = await roomWithLayers(user, request.params.name);
    if (!access.admin) return reply.code(403).send({ error: "only a supervisor of this room may export it" });
    const wanted = [{ name: mapDocumentName(room.name, null), level: room.classification }, ...layers.map((l) => ({ name: l.document, level: l.level }))];
    const documents = (await Promise.all(wanted.map(async (d) => ({ ...d, state: await b.load(d.name) })))).flatMap((d) =>
      d.state ? [{ name: d.name, level: d.level, state: encodeState(d.state) }] : [],
    );
    if (documents.length === 0) return reply.code(409).send({ error: "nothing of this room is saved yet; try again in a few seconds" });
    // Aircraft history for the last few hours, as this supervisor may see it (fields above their clearance withheld).
    const hours = request.query.hours === undefined ? 0 : Number(request.query.hours);
    if (!Number.isFinite(hours) || hours < 0 || hours > MAX_BUNDLE_HOURS) return reply.code(400).send({ error: `hours must be 0 to ${MAX_BUNDLE_HOURS}` });
    let tracks: Bundle["tracks"];
    if (hours > 0) {
      if (!b.reportsBetween) return reply.code(409).send({ error: "this server keeps no aircraft history" });
      const to = Date.now();
      const from = to - hours * 3_600_000;
      const found = await b.reportsBetween(from, to);
      tracks = { from, to, reports: (await viewFor(user)).tracks(found.reports), truncated: found.truncated };
    }
    const bundle = await signBundle(
      {
        format: BUNDLE_FORMAT,
        origin: b.origin,
        room: room.name,
        classification: highest(...documents.map((d) => d.level), tracks ? aggregateOf(tracks.reports) : null),
        exportedAt: Date.now(),
        exportedBy: user.username,
        documents,
        ...(tracks ? { tracks } : {}),
        signer: b.publicKey,
      },
      b.privateKey,
    );
    return reply.header("content-disposition", `attachment; filename="${bundleFileName(bundle)}"`).send(bundle);
  });

  /**
   * Checks a bundle carried in: well formed, signed by a site this one trusts,
   * unchanged since, and marked no higher than the operator's clearance. The
   * web app then merges its documents into the maps the operator may edit,
   * where the collab server checks every change as usual.
   */
  app.post("/api/bundles/verify", { bodyLimit: 60_000_000 }, async (request, reply) => {
    const b = opts.bundles;
    if (!b) return reply.code(404).send({ error: "air-gap bundles are switched off" });
    const check = await verifyBundle(request.body, b.trusted);
    if (!check.ok) return reply.code(422).send({ ok: false, reason: check.reason });
    const user = request.operator!;
    if (!isLevel(user.clearance) || !dominates(user.clearance, check.bundle.classification)) {
      return reply.code(403).send({ ok: false, reason: `This bundle is marked ${check.bundle.classification}, above your clearance.` });
    }
    const { signature: _s, documents, tracks, ...rest } = check.bundle;
    return {
      ok: true,
      signedBy: check.signedBy,
      ...rest,
      documents: documents.map(({ name, level }) => ({ name, level })),
      ...(tracks ? { tracks: { from: tracks.from, to: tracks.to, count: tracks.reports.length, truncated: tracks.truncated } } : {}),
    };
  });

  /**
   * Adds a bundle's aircraft history to this site's record, after the same
   * checks as above. A supervisor of the room it is imported into only, as
   * the record is shared; reports already held are skipped.
   */
  app.post<{ Querystring: { room?: string } }>("/api/bundles/import-tracks", { bodyLimit: 60_000_000 }, async (request, reply) => {
    const b = opts.bundles;
    if (!b?.importReports) return reply.code(404).send({ error: "this server keeps no aircraft history" });
    const room = request.query.room ?? "";
    if (!ROOM_NAME.test(room)) return reply.code(400).send({ error: "invalid room name" });
    const user = request.operator!;
    const { access } = await roomWithLayers(user, room);
    if (!access.admin) return reply.code(403).send({ error: "only a supervisor of this room may import into it" });
    const check = await verifyBundle(request.body, b.trusted);
    if (!check.ok) return reply.code(422).send({ ok: false, reason: check.reason });
    if (!isLevel(user.clearance) || !dominates(user.clearance, check.bundle.classification)) {
      return reply.code(403).send({ ok: false, reason: `This bundle is marked ${check.bundle.classification}, above your clearance.` });
    }
    const added = await b.importReports(check.bundle.tracks?.reports ?? []);
    return { ok: true, added, of: check.bundle.tracks?.reports.length ?? 0 };
  });

  /** A room and this operator's access to it, for the COA routes (COAs live in the room's own document). */
  const coaRoom = async (request: { operator?: Identity }, name: string) => {
    if (!ROOM_NAME.test(name)) return null;
    const room = roomFor(name);
    const access = (await opts.authorizer.rooms(request.operator!, [room])).get(room.name)!;
    return { room, access, document: mapDocumentName(room.name, null) };
  };
  const withoutContent = ({ content: _content, ...d }: CoaDecision) => d;

  /** The latest decision on each course of action in a room (those never decided on are drafts). */
  app.get<{ Params: { name: string } }>("/api/rooms/:name/coas", async (request, reply) => {
    if (!opts.coas) return reply.code(404).send({ error: "courses of action are switched off" });
    const r = await coaRoom(request, request.params.name);
    if (!r) return reply.code(400).send({ error: "invalid room name" });
    if (!r.access.read) return reply.code(403).send({ error: "you may not open this room" });
    const statuses = await opts.coas.statuses(r.document);
    return { decisions: Object.fromEntries([...statuses].map(([id, d]) => [id, withoutContent(d)])) };
  });

  /** Every decision on one course of action, with the content each was made on. */
  app.get<{ Params: { name: string; id: string } }>("/api/rooms/:name/coas/:id/history", async (request, reply) => {
    if (!opts.coas) return reply.code(404).send({ error: "courses of action are switched off" });
    const r = await coaRoom(request, request.params.name);
    if (!r) return reply.code(400).send({ error: "invalid room name" });
    if (!r.access.read) return reply.code(403).send({ error: "you may not open this room" });
    return { history: await opts.coas.history(r.document, request.params.id) };
  });

  /**
   * Moves a course of action to a new status. Operators who may draw submit
   * and withdraw; room admins approve, reject and reopen, but not a plan they
   * submitted themselves. The decision covers the plan as the collab server
   * last saved it, and only applies if `from` is still its status.
   */
  app.post<{ Params: { name: string; id: string }; Body: { from?: string; to?: string; note?: string } }>(
    "/api/rooms/:name/coas/:id/decision",
    async (request, reply) => {
      if (!opts.coas) return reply.code(404).send({ error: "courses of action are switched off" });
      const r = await coaRoom(request, request.params.name);
      if (!r) return reply.code(400).send({ error: "invalid room name" });
      const { from, to, note } = request.body ?? {};
      const isStatus = (s: unknown): s is CoaStatus => (COA_STATUSES as readonly unknown[]).includes(s);
      if (!isStatus(from) || !isStatus(to) || (note !== undefined && (typeof note !== "string" || note.length > 1_000))) {
        return reply.code(400).send({ error: "invalid decision" });
      }
      const transition = transitionFor(from, to);
      if (!transition) return reply.code(400).send({ error: `a plan can't go from ${from} to ${to}` });
      if (!r.access[transition.needs]) {
        return reply.code(403).send({ error: transition.needs === "admin" ? "only a supervisor of this room may decide on plans" : "you may not change plans in this room" });
      }
      const user = request.operator!;
      if (transition.needs === "admin" && from === "under_review") {
        const submitted = (await opts.coas.statuses(r.document)).get(request.params.id);
        if (submitted?.actorId === user.sub) return reply.code(403).send({ error: "someone other than the person who submitted a plan must decide on it" });
      }
      const coa = (await opts.coas.saved(r.document)).find((c) => c.id === request.params.id);
      if (!coa) return reply.code(409).send({ error: "the plan isn't saved yet; try again in a few seconds" });
      try {
        const decision = await opts.coas.decide({
          document: r.document,
          coaId: coa.id,
          from,
          to,
          actor: user.username,
          actorId: user.sub,
          ...(note ? { note } : {}),
          content: coaContent(coa),
          digest: await coaDigest(coa),
        });
        return withoutContent(decision);
      } catch (err) {
        if (err instanceof CoaConflict) return reply.code(409).send({ error: err.message, current: err.current });
        throw err;
      }
    },
  );

  app.get("/api/tracks", async (request) => payload(await viewFor(request.operator!)));

  /** The latest geofence alerts this operator may see, oldest first. */
  app.get("/api/alerts", async (request, reply) => {
    if (!opts.alerts) return reply.code(404).send({ error: "geofence alerts are switched off" });
    return { alerts: await visibleAlerts(alertFilter(request.operator!, await viewFor(request.operator!))) };
  });

  /** The latest anomalies on the picture this operator may see, oldest first. */
  app.get("/api/anomalies", async (request, reply) => {
    if (!opts.anomalies) return reply.code(404).send({ error: "anomaly detection is switched off" });
    return { anomalies: visibleAnomalies(await viewFor(request.operator!)) };
  });

  /** Earthquakes in the regions this operator covers. */
  app.get("/api/quakes", async (request, reply) => {
    if (!opts.quakes) return reply.code(404).send({ error: "earthquakes are switched off" });
    return quakesPayload(await viewFor(request.operator!));
  });

  /** How far back the recorded picture goes, for the replay slider. */
  app.get("/api/replay", async (_request, reply) => {
    if (!opts.replay) return reply.code(404).send({ error: "replay is switched off" });
    return { span: await opts.replay.span() };
  });

  /**
   * The picture as it stood at `at` (epoch ms): each track's latest report
   * then, filtered and redacted for this operator exactly as the live picture.
   */
  app.get<{ Querystring: { at?: string } }>("/api/replay/picture", async (request, reply) => {
    if (!opts.replay) return reply.code(404).send({ error: "replay is switched off" });
    const at = Number(request.query.at);
    if (!Number.isFinite(at) || at <= 0 || at > Date.now() + 60_000) return reply.code(400).send({ error: "invalid time" });
    const view = await viewFor(request.operator!);
    const tracks = view.tracks(await opts.replay.pictureAt(at));
    const body: TracksPayload & { at: number } = {
      at,
      snapshot: { source: opts.poller.status.source, fetchedAt: at, tracks },
      status: opts.poller.status,
      scope: view.scope,
      classification: aggregateOf(tracks),
    };
    return body;
  });

  /**
   * A room's map as it stood at `at`: the annotations in the room's document
   * and in each classified layer this operator may open now, from the saved
   * snapshots. Asked about like the live map, so replay shows nothing they
   * couldn't see live.
   */
  app.get<{ Querystring: { room?: string; at?: string } }>("/api/replay/map", async (request, reply) => {
    if (!opts.replay?.mapAt) return reply.code(404).send({ error: "map replay is switched off" });
    const name = request.query.room ?? "";
    const at = Number(request.query.at);
    if (!ROOM_NAME.test(name) || !Number.isFinite(at) || at <= 0) return reply.code(400).send({ error: "invalid room or time" });
    const room = roomFor(name);
    const docs = [null, ...levelsAbove(room.classification)].map((layer) => ({
      layer,
      document: mapDocumentName(room.name, layer),
      resource: { ...roomForDocument({ room: room.name, layer }), name: layer ? `${room.name}.${levelSlug(layer)}` : room.name },
    }));
    const access = await opts.authorizer.rooms(request.operator!, docs.map((d) => d.resource));
    if (!access.get(room.name)?.read) return reply.code(403).send({ error: "you may not open this room" });
    const readable = docs.filter((d) => access.get(d.resource.name)?.read);
    const annotations = (
      await Promise.all(
        readable.map(async (d) =>
          (await opts.replay!.mapAt!(d.document, at)).map((a) => ({ ...a, classification: annotationLevel(a, d.layer ?? room.classification), layer: d.layer })),
        ),
      )
    ).flat();
    return { at, annotations, classification: highest(room.classification, ...annotations.map((a) => a.classification)) };
  });

  /**
   * What happened in a room between two times, for the replay timeline:
   * geofence alerts on the room's maps and anomalies on the picture, each only
   * if this operator could have seen it live (and redacted the same way), and
   * the decisions on the room's courses of action.
   */
  app.get<{ Querystring: { room?: string; from?: string; to?: string; level?: string } }>("/api/replay/events", async (request, reply) => {
    if (!opts.replay?.events) return reply.code(404).send({ error: "the replay timeline is switched off" });
    const name = request.query.room ?? "";
    const from = Number(request.query.from);
    const to = Number(request.query.to);
    if (!ROOM_NAME.test(name) || !Number.isFinite(from) || !Number.isFinite(to) || to < from) return reply.code(400).send({ error: "invalid room or times" });
    const room = roomFor(name);
    const user = request.operator!;
    if (!(await opts.authorizer.rooms(user, [room])).get(room.name)?.read) return reply.code(403).send({ error: "you may not open this room" });
    // With `level`, as someone cleared no higher would see it: for text going where such readers are.
    const cap = request.query.level;
    if (cap !== undefined && !isLevel(cap)) return reply.code(400).send({ error: "invalid level" });
    const full = await viewFor(user);
    const view = cap ? full.capped(cap) : full;
    const alertOk = alertFilter(user, view);
    const anomalyOk = anomalyFor(view);
    const inRoom = (document: string) => parseMapDocument(document).room === room.name;
    type TimelineEvent = { at: number; kind: "alert" | "anomaly" | "decision"; severity: string; text: string; classification: Level };
    const events: TimelineEvent[] = [];
    for (const e of await opts.replay.events(from, to)) {
      if (e.kind === "alert") {
        if (!inRoom(e.body.geofence.document)) continue;
        const a = await alertOk(e.body);
        if (a) events.push({ at: e.at, kind: "alert", severity: a.severity, text: `${a.track.callsign ?? a.track.id.toUpperCase()} entered ${a.geofence.label || "an unnamed geofence"}`, classification: a.classification });
      } else {
        const a = anomalyOk(e.body);
        if (a) events.push({ at: e.at, kind: "anomaly", severity: a.severity, text: `${a.track ? (a.track.callsign ?? a.track.id.toUpperCase()) : `Feed ${a.source}`}: ${a.kind.replace("_", " ")} (${a.detail})`, classification: a.classification });
      }
    }
    for (const d of (await opts.coas?.between?.(mapDocumentName(room.name, null), from, to)) ?? []) {
      const title = typeof d.content.title === "string" && d.content.title ? d.content.title : "Untitled plan";
      events.push({ at: d.at, kind: "decision", severity: "info", text: `${d.actor} ${d.status === "under_review" ? "submitted" : d.status === "draft" ? "reopened" : d.status} "${title}"`, classification: room.classification });
    }
    events.sort((a, b) => a.at - b.at);
    return { events };
  });

  /**
   * The audit log, newest first, for operators the policies let read it
   * (cleared supervisors). Page back with `before` (a sequence number).
   */
  app.get<{ Querystring: { limit?: string; before?: string; actor?: string } }>("/api/audit", async (request, reply) => {
    if (!opts.audit) return reply.code(404).send({ error: "the audit log is switched off" });
    if (!(await opts.authorizer.mayReadAudit(request.operator!))) return reply.code(403).send({ error: "you may not read the audit log" });
    const before = request.query.before ? Number(request.query.before) : undefined;
    const entries = await opts.audit.recent({
      limit: Number(request.query.limit ?? 100) || 100,
      ...(before && Number.isFinite(before) ? { before } : {}),
      ...(request.query.actor ? { actor: request.query.actor } : {}),
    });
    return { entries };
  });

  /** Walks the whole chain and says whether it is intact, or where it breaks. */
  app.get("/api/audit/verify", async (request, reply) => {
    if (!opts.audit) return reply.code(404).send({ error: "the audit log is switched off" });
    if (!(await opts.authorizer.mayReadAudit(request.operator!))) return reply.code(403).send({ error: "you may not read the audit log" });
    return opts.audit.verify();
  });

  /**
   * One aircraft's path over the last `minutes` (default 30, at most a day),
   * from the track store, with every report filtered and redacted as the live
   * picture is: reports in regions or at labels the operator may not see are
   * left out.
   */
  app.get<{ Params: { source: string; id: string }; Querystring: { minutes?: string } }>(
    "/api/tracks/:source/:id/history",
    async (request, reply) => {
      if (!opts.history) return reply.code(404).send({ error: "track history is switched off" });
      const { source, id } = request.params;
      if (!/^[a-z0-9-]{1,32}$/.test(source) || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return reply.code(400).send({ error: "invalid track" });
      const minutes = Math.min(Math.max(Number(request.query.minutes ?? 30) || 30, 1), 24 * 60);
      const view = await viewFor(request.operator!);
      const seen = view.tracks(await opts.history(`${source}:${id}`, Date.now() - minutes * 60_000));
      const body: HistoryPayload = {
        track: `${source}:${id}`,
        points: seen.map((t) => ({ time: t.lastContact, lon: t.lon, lat: t.lat, altitudeM: t.altitudeM })),
        classification: aggregateOf(seen),
      };
      return body;
    },
  );

  /**
   * Server-Sent Events: the current picture on connect, then every poll.
   * The browser reads it with fetch (so the token travels in a header, not
   * the URL). The stream ends when the token expires; the browser reconnects
   * with a fresh one.
   */
  app.get("/api/tracks/stream", async (request, reply) => {
    // What this operator may see is fixed for the life of the stream, which
    // ends when their token does; the reconnect asks again.
    const view = await viewFor(request.operator!);
    opts.audit?.record({
      service: "api",
      actor: request.operator!.username,
      action: `GET ${STREAM_ROUTE}`,
      resource: "tracks",
      outcome: "allowed",
      detail: { status: 200, scope: view.scope },
    });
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
    send(payload(view));
    const unsubscribe = opts.poller.subscribe((snapshot, status) => send(payload(view, snapshot, status)));
    // Earthquakes ride the same stream as their own event.
    const sendQuakes = (data: QuakesPayload) => res.write(`event: quakes\ndata: ${JSON.stringify(data)}\n\n`);
    if (opts.quakes) sendQuakes(quakesPayload(view));
    const unsubscribeQuakes = opts.quakes?.subscribe((snapshot, status) => sendQuakes(quakesPayload(view, snapshot, status))) ?? (() => {});
    // Anomalies: the latest on connect, then each new one this operator may see.
    let unsubscribeAnomalies = () => {};
    if (opts.anomalies) {
      const visible = anomalyFor(view);
      res.write(`event: anomalies\ndata: ${JSON.stringify({ anomalies: visibleAnomalies(view) })}\n\n`);
      unsubscribeAnomalies = opts.anomalies.subscribe((raw) => {
        const a = visible(raw);
        if (a) res.write(`event: anomaly\ndata: ${JSON.stringify(a)}\n\n`);
      });
    }
    // Geofence alerts: the latest on connect, then each new one this operator may see.
    let unsubscribeAlerts = () => {};
    if (opts.alerts) {
      const filter = alertFilter(request.operator!, view);
      const sendAlerts = (alerts: Alert[]) => res.write(`event: alerts\ndata: ${JSON.stringify({ alerts })}\n\n`);
      void visibleAlerts(filter).then(sendAlerts, () => undefined);
      unsubscribeAlerts = opts.alerts.subscribe((raw) => {
        void filter(raw).then(
          (alert) => alert && res.write(`event: alert\ndata: ${JSON.stringify(alert)}\n\n`),
          () => undefined,
        );
      });
    }
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), opts.heartbeatMs ?? 15_000);
    const expiry = setTimeout(() => {
      res.write("event: expired\ndata: {}\n\n");
      end();
    }, Math.max(0, request.operator!.expiresAt - Date.now()));

    let open = true;
    openStreams.add(1);
    const close = () => {
      if (open) openStreams.add(-1);
      open = false;
      clearInterval(heartbeat);
      clearTimeout(expiry);
      unsubscribe();
      unsubscribeQuakes();
      unsubscribeAlerts();
      unsubscribeAnomalies();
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
