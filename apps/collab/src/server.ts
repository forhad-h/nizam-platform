import { Database } from "@hocuspocus/extension-database";
import { Server } from "@hocuspocus/server";
import { listAnnotations } from "@nizam/core";
import { loadDocumentState, storeDocumentState, type Pool } from "@nizam/db";

/** Map documents are named like "map-default" or "op-sentinel-2". */
export const DOCUMENT_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

export interface CollabServerOptions {
  pool: Pool;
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

  return new Server({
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
