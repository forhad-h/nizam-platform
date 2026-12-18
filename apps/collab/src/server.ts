import { Database } from "@hocuspocus/extension-database";
import { Server, type Connection } from "@hocuspocus/server";
import type { Identity, TokenVerifier } from "@nizam/auth";
import { listAnnotations, operatorFor } from "@nizam/core";
import { loadDocumentState, storeDocumentState, type Pool } from "@nizam/db";

/** Map documents are named like "map-default" or "op-sentinel-2". */
export const DOCUMENT_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Close reason sent when an operator's token runs out without a refresh. The web app looks for it. */
export const SESSION_EXPIRED = "Session expired";

/** What each authenticated connection carries. */
export interface CollabContext {
  user: Identity;
}

export interface CollabServerOptions {
  pool: Pool;
  /** Checks operators' access tokens (Keycloak). */
  verifier: TokenVerifier;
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
}

/**
 * The Hocuspocus server: relays Yjs updates and awareness (presence, cursors)
 * between operators, and persists each map document to Postgres.
 */
export function createCollabServer(opts: CollabServerOptions): Server {
  const log = opts.log ?? ((msg: string) => console.log(`[collab] ${msg}`));
  const refreshLeadMs = opts.refreshLeadMs ?? 30_000;

  // Per-connection timers: ask for a fresh token shortly before expiry, and
  // close the connection if none arrives by the time the token runs out.
  const timers = new WeakMap<Connection, NodeJS.Timeout[]>();
  const clearTimers = (connection: Connection) => {
    for (const t of timers.get(connection) ?? []) clearTimeout(t);
    timers.delete(connection);
  };
  const watchExpiry = (connection: Connection, user: Identity) => {
    clearTimers(connection);
    const left = user.expiresAt - Date.now();
    timers.set(connection, [
      setTimeout(() => connection.requestToken(), Math.max(0, left - refreshLeadMs)),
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
  const deny = (documentName: string, reason: string) => {
    log(`refused ${documentName}: ${reason}`);
    return { reason };
  };
  const verify = async (token: string, documentName: string): Promise<Identity> => {
    try {
      return await opts.verifier.verify(token);
    } catch (err) {
      throw deny(documentName, err instanceof Error ? err.message : String(err));
    }
  };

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
    },

    async onConnect({ documentName }) {
      if (!DOCUMENT_NAME.test(documentName)) {
        throw new Error(`invalid document name "${documentName}"`);
      }
    },

    /** Every connection must present a valid operator token. */
    async onAuthenticate({ token, documentName }): Promise<CollabContext> {
      return { user: await verify(token, documentName) };
    },

    async connected({ connection, context }) {
      watchExpiry(connection, context.user);
      connection.onClose(() => clearTimers(connection));
    },

    /** The browser sends a refreshed token on the open socket; the session continues. */
    async onTokenSync({ token, connection, context, documentName }): Promise<CollabContext> {
      const user = await verify(token, documentName);
      if (user.sub !== context.user.sub) throw deny(documentName, "token belongs to a different operator");
      watchExpiry(connection, user);
      return { user };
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
      new Database({
        fetch: async ({ documentName }) => loadDocumentState(opts.pool, documentName),
        store: async ({ documentName, state, document }) => {
          const annotations = listAnnotations(document);
          await storeDocumentState(opts.pool, documentName, state, annotations);
          log(`stored ${documentName} (${annotations.length} annotations, ${state.byteLength} bytes)`);
        },
      }),
    ],
  });
}
