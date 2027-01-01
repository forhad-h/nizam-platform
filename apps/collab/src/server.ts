import { Database } from "@hocuspocus/extension-database";
import { Server, type Connection } from "@hocuspocus/server";
import { AuthError, type Identity, type TokenVerifier } from "@nizam/auth";
import { roomAccess, type Authorizer } from "@nizam/authz";
import {
  labelRange,
  listAnnotations,
  operatorFor,
  parseMapDocument,
  roomForDocument,
  type MapDocument,
  type Room,
  type RoomAccess,
} from "@nizam/core";
import { coaStatuses, isDatabaseUnavailable, loadDocumentState, storeDocumentState, type AuditEntry, type Pool } from "@nizam/db";
import { applyCorrections, diffUpdate, reviewAnnotations, type Correction } from "./guard";
import { applyPlanCorrections, LOCKED_STATUSES, reviewPlans, type PlanCorrection } from "./plan-guard";
import { PostgresRelay } from "./relay";
import { getTracer, lazyCounter, lazyUpDownCounter, withSpan } from "bayt-al-hikma/telemetry";

/**
 * Traces and metrics for the collab server (Plan 18), on the shared helpers in
 * bayt-al-hikma/telemetry; no-ops until main starts the SDK. A span for each
 * map opened (token check and access rules), open connections as a gauge, maps
 * opened and refused, and changes put back.
 */
const tracer = getTracer("nizam-collab");
const openConnections = lazyUpDownCounter("nizam-collab", "nizam.collab.connections", { description: "Open map connections" });
const joins = lazyCounter("nizam-collab", "nizam.collab.joins", { description: "Maps opened, by outcome" });
const putBack = lazyCounter("nizam-collab", "nizam.collab.changes_put_back", { description: "Changes the server put back" });

/** Map documents are named like "map-default", or "map-default.secret" for a classified layer (Plan 06). */
export const DOCUMENT_NAME = /^[a-z0-9][a-z0-9-]{0,62}(\.[a-z_]{1,16})?$/;

/** Close reason sent when an operator's token runs out without a refresh. The web app looks for it. */
export const SESSION_EXPIRED = "Session expired";

/** Close reason when an operator loses access to a room mid-session (e.g. a renewed token with fewer rights). */
export const ACCESS_REVOKED = "Access to this room was withdrawn";
/**
 * Why a map can't be opened while Postgres is down (Plan 18 failure drills).
 * The server refuses rather than open it empty, which would then be stored
 * over the saved map; the browser keeps its own copy and tries again.
 */
export const MAP_STORAGE_UNAVAILABLE = "Map storage unavailable";
/** Why a map can't be opened (or kept open on renewal) while the access rules can't be asked. Fails closed. */
export const ACCESS_CHECKS_UNAVAILABLE = "Access checks unavailable";

/** What each authenticated connection carries. */
export interface CollabContext {
  user: Identity;
  /** The room or layer, as the policies see it (a layer is classified at its level). */
  room: Room;
  document: MapDocument;
  /** What the policies allow this operator here, checked on connect and on every renewed token. */
  access: RoomAccess;
}

/** Where corrections made by the server come from, so they aren't reviewed again. */
const POLICY_ORIGIN = { source: "local", reason: "nizam-policy" } as const;

export interface CollabServerOptions {
  pool: Pool;
  /** Checks operators' access tokens (Keycloak). */
  verifier: TokenVerifier;
  /** Asks the policies (Cerbos) what each operator may do in a room. */
  authorizer: Authorizer;
  /** How long before a token expires to ask the browser for a fresh one. */
  refreshLeadMs?: number;
  port?: number;
  address?: string;
  /** How long to wait after the last edit before writing to Postgres. */
  debounceMs?: number;
  maxDebounceMs?: number;
  quiet?: boolean;
  stopOnSignals?: boolean;
  log?: (msg: string) => void;
  /** The hash-chained audit log (Plan 15): opening maps, renewals refused, changes put back. */
  audit?: { record(entry: AuditEntry): void };
  /**
   * Share maps with other collab servers through Postgres (Plan 18), so
   * operators connected to different servers see each other's changes and cursors.
   */
  relay?: boolean;
  /** What the server needs to open maps, each checked by /health/ready (Plan 18 failure drills). */
  dependencies?: Record<string, () => Promise<boolean>>;
}

/**
 * The Hocuspocus server: relays Yjs updates and awareness (presence, cursors)
 * between operators, and persists each map document to Postgres.
 */
export function createCollabServer(opts: CollabServerOptions): Server {
  // Report the gauge from the start, so a dashboard shows 0 rather than nothing.
  openConnections.add(0);
  const log = opts.log ?? ((msg: string) => console.log(`[collab] ${msg}`));
  const refreshLeadMs = opts.refreshLeadMs ?? 30_000;

  // Per-connection timers: ask for a fresh token shortly before expiry, and
  // close the connection if none arrives by the time the token runs out.
  const timers = new WeakMap<Connection, NodeJS.Timeout[]>();
  // The expiry each connection was last asked to renew, so a renewal that
  // brings no later token isn't asked for again in a tight loop before expiry.
  const askedFor = new WeakMap<Connection, number>();
  const clearTimers = (connection: Connection) => {
    for (const t of timers.get(connection) ?? []) clearTimeout(t);
    timers.delete(connection);
  };
  const watchExpiry = (connection: Connection, user: Identity) => {
    clearTimers(connection);
    const left = user.expiresAt - Date.now();
    // A renewal that brought no later expiry is asked for again after a pause, not at once.
    const newer = (askedFor.get(connection) ?? 0) < user.expiresAt;
    askedFor.set(connection, user.expiresAt);
    timers.set(connection, [
      setTimeout(() => connection.requestToken(), Math.max(newer ? 0 : 1_000, left - refreshLeadMs)),
      setTimeout(() => {
        log(`session expired for ${user.username} on ${connection.document.name}`);
        connection.close({ code: 4401, reason: SESSION_EXPIRED });
      }, Math.max(0, left)),
    ]);
  };

  /**
   * Hocuspocus sends a thrown object's `reason` to the client (as the
   * permission-denied or close reason) and logs anything with a `message`
   * with its stack. A bare { reason } gives the client the cause and keeps the
   * log to our one line.
   */
  const audit = (action: string, actor: string, resource: string, outcome: AuditEntry["outcome"], detail?: Record<string, unknown>) =>
    opts.audit?.record({ service: "collab", actor, action, resource, outcome, ...(detail ? { detail } : {}) });
  const deny = (documentName: string, reason: string, actor = "anonymous", action = "map.open", outcome: AuditEntry["outcome"] = "denied") => {
    log(`refused ${documentName}: ${reason}`);
    audit(action, actor, documentName, outcome, { reason });
    return { reason };
  };
  const verify = async (token: string, documentName: string): Promise<Identity> => {
    try {
      return await opts.verifier.verify(token);
    } catch (err) {
      throw deny(documentName, err instanceof Error ? err.message : String(err));
    }
  };
  /** Room access from the policies. Fails closed: no decision means no access. */
  const authorize = async (user: Identity, documentName: string, action = "map.open"): Promise<{ room: Room; document: MapDocument; access: RoomAccess }> => {
    const document = parseMapDocument(documentName);
    const room = roomForDocument(document);
    let access: RoomAccess;
    try {
      access = await roomAccess(opts.authorizer, user, room);
    } catch (err) {
      // The detail goes to the log and the audit log; the browser only hears that access can't be checked.
      deny(documentName, err instanceof Error ? err.message : String(err), user.username, action, "error");
      throw { reason: ACCESS_CHECKS_UNAVAILABLE, unavailable: true };
    }
    if (!access.read) {
      throw deny(documentName, `${user.username} may not open ${document.layer ? `the ${document.layer} layer of room` : "room"} "${room.name}"`, user.username, action);
    }
    return { room, document, access };
  };
  const accessName = (access: RoomAccess) => (access.admin ? "admin" : access.draw ? "draw" : "read");

  // Corrections owed for the message a connection is handling (see guard.ts).
  // Which plans are locked, per document, read from the decisions for at most a second (one read per burst of typing).
  const lockCache = new Map<string, { at: number; ids: Promise<ReadonlySet<string>> }>();
  const lockedPlans = (name: string): Promise<ReadonlySet<string>> => {
    const hit = lockCache.get(name);
    if (hit && Date.now() - hit.at < 1_000) return hit.ids;
    const ids = coaStatuses(opts.pool, name).then((s) => new Set([...s].filter(([, d]) => LOCKED_STATUSES.has(d.status)).map(([id]) => id)) as ReadonlySet<string>);
    ids.catch(() => lockCache.delete(name));
    lockCache.set(name, { at: Date.now(), ids });
    return ids;
  };
  const relay = opts.relay ? new PostgresRelay({ pool: opts.pool, log }) : null;
  const pending = new WeakMap<Connection, { corrections: Correction[]; plans: PlanCorrection[] }>();

  return new Server<CollabContext>({
    name: "nizam-collab",
    port: opts.port ?? 1234,
    address: opts.address ?? "0.0.0.0",
    quiet: opts.quiet ?? false,
    stopOnSignals: opts.stopOnSignals ?? true,
    debounce: opts.debounceMs ?? 2000,
    maxDebounce: opts.maxDebounceMs ?? 10_000,
    websocketOptions: { maxPayload: 4 * 1024 * 1024 },

    async onRequest({ request, response }) {
      if (request.url === "/health") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ status: "ok" }));
        // An empty rejection tells Hocuspocus the request has been handled.
        return Promise.reject();
      }
      if (request.url === "/health/ready") {
        // With the relay on, hearing the other servers is needed too.
        const checks: Record<string, () => Promise<boolean>> = { ...opts.dependencies, ...(relay ? { relay: async () => relay.listening } : {}) };
        const names = Object.keys(checks);
        const results = await Promise.all(names.map((n) => checks[n]!().catch(() => false)));
        const ready = results.every(Boolean);
        response.writeHead(ready ? 200 : 503, { "content-type": "application/json" });
        response.end(JSON.stringify({ status: ready ? "ready" : "not ready", dependencies: Object.fromEntries(names.map((n, i) => [n, results[i] ? "ok" : "down"])) }));
        return Promise.reject();
      }
    },

    async onConnect({ documentName }) {
      if (!DOCUMENT_NAME.test(documentName)) {
        throw new Error(`invalid document name "${documentName}"`);
      }
    },

    /**
     * Every connection must present a valid operator token, and the policies
     * must let that operator read the room. Operators who may not draw get a
     * read-only connection: Hocuspocus drops their document updates.
     */
    async onAuthenticate({ token, documentName, connectionConfig }): Promise<CollabContext> {
      return withSpan(tracer, "collab.open_map", { "nizam.document": documentName }, async (span) => {
        try {
          const started = Date.now();
          const user = await verify(token, documentName);
          const verified = Date.now();
          const { room, document, access } = await authorize(user, documentName);
          connectionConfig.readOnly = !access.draw;
          log(
            `${user.username} joined ${documentName} (${access.admin ? "admin" : access.draw ? "draw" : "read only"}; token ${verified - started} ms, policies ${Date.now() - verified} ms)`,
          );
          audit("map.open", user.username, documentName, "allowed", { access: accessName(access) });
          span.setAttributes({ "enduser.id": user.username, "nizam.access": accessName(access) });
          joins.add(1, { outcome: "allowed" });
          return { user, room, document, access };
        } catch (err) {
          joins.add(1, { outcome: "refused" });
          throw err;
        }
      });
    },

    async connected({ connection, context }) {
      watchExpiry(connection, context.user);
      openConnections.add(1);
      connection.onClose(() => {
        openConnections.add(-1);
        clearTimers(connection);
      });
    },

    /**
     * The browser sends a refreshed token on the open socket; the session
     * continues with whatever the policies now allow, or ends if that's nothing.
     */
    async onTokenSync({ token, connection, context, documentName }): Promise<CollabContext> {
      // A browser whose session is over can only offer an expired token: that's the session ending.
      const user = await opts.verifier.verify(token).catch((err: unknown) => {
        if (err instanceof AuthError && err.code === "expired") {
          log(`session expired for ${context.user.username} on ${documentName}`);
          throw { reason: SESSION_EXPIRED, code: 4401 };
        }
        throw deny(documentName, err instanceof Error ? err.message : String(err), context.user.username, "map.renew");
      });
      if (user.sub !== context.user.sub) throw deny(documentName, "token belongs to a different operator", context.user.username, "map.renew");
      const { room, document, access } = await authorize(user, documentName, "map.renew").catch((err: unknown) => {
        // No decision still ends the session (fail closed), but says why: the rules couldn't be asked, not that access was withdrawn.
        const unavailable = typeof err === "object" && err !== null && "unavailable" in err;
        throw { reason: unavailable ? ACCESS_CHECKS_UNAVAILABLE : ACCESS_REVOKED, code: unavailable ? 4503 : 4403, cause: err };
      });
      connection.readOnly = !access.draw;
      if (accessName(access) !== accessName(context.access)) audit("map.renew", user.username, documentName, "allowed", { access: accessName(access) });
      watchExpiry(connection, user);
      return { user, room, document, access };
    },

    /**
     * Before a document update applies: work out which of its changes this
     * operator may not make (other people's annotations, unless they're a room
     * admin). Read-only connections never get this far for updates.
     */
    async beforeSync({ type, payload, document, connection, context }) {
      // y-protocols sync: 1 = SyncStep2 (catch-up), 2 = update.
      if ((type !== 1 && type !== 2) || connection.readOnly || !context?.user) return;
      const author = operatorFor(context.user);
      const diff = diffUpdate(document, payload);
      const corrections = reviewAnnotations(diff, author, context.access, labelRange(context.document));
      // Plans (Plan 11): locked while under review or approved, by the decisions the API keeps.
      const locked = () => lockedPlans(document.name);
      const plans = await reviewPlans(diff, author, context.access, locked);
      if (corrections.length > 0 || plans.length > 0) pending.set(connection, { corrections, plans });
    },

    /** After it applies: put back what wasn't theirs to change. */
    async afterHandleMessage({ connection, document, context }) {
      const held = pending.get(connection);
      if (!held) return;
      pending.delete(connection);
      const applied = applyCorrections(document, held.corrections, POLICY_ORIGIN) + applyPlanCorrections(document, held.plans, POLICY_ORIGIN);
      if (applied > 0) {
        log(`corrected ${applied} change(s) by ${context.user.username} on ${document.name}`);
        audit("map.change", context.user.username, document.name, "denied", { changesPutBack: applied });
        putBack.add(applied);
      }
    },

    /**
     * Presence carries the operator's verified identity, whatever the client
     * claims: the server stamps name, id and colour from the token.
     */
    async beforeHandleAwareness({ context, states }) {
      if (!context?.user) return;
      const operator = operatorFor(context.user);
      for (const state of states.values()) {
        if (Object.keys(state).length > 0) state.operator = operator;
      }
    },

    extensions: [
      ...(relay ? [relay] : []),
      new Database({
        fetch: async ({ documentName }) => {
          try {
            return await loadDocumentState(opts.pool, documentName);
          } catch (err) {
            if (!isDatabaseUnavailable(err)) throw err;
            log(`cannot open ${documentName}: ${err instanceof Error ? err.message : String(err)}`);
            throw Object.assign(new Error(MAP_STORAGE_UNAVAILABLE, { cause: err }), { reason: MAP_STORAGE_UNAVAILABLE });
          }
        },
        store: async ({ documentName, state, document }) => {
          const annotations = listAnnotations(document);
          // Unlabelled annotations (from before Plan 06) count as the document's level.
          await storeDocumentState(opts.pool, documentName, state, annotations, labelRange(parseMapDocument(documentName)).max);
          log(`stored ${documentName} (${annotations.length} annotations, ${state.byteLength} bytes)`);
        },
      }),
    ],
  });
}
