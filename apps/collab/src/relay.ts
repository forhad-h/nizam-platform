import type { Extension, Hocuspocus, afterLoadDocumentPayload, onAwarenessUpdatePayload, onChangePayload, onConfigurePayload } from "@hocuspocus/server";
import { RELAY_CHANNEL, latestRelayId, pruneRelay, relayAwareness, relayedSince, relayedUpdate, relayUpdate, type Pool, type PoolClient, type RelayNotice } from "@nizam/db";
import { randomUUID } from "node:crypto";
import { applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";

/**
 * Plan 18: several collab servers sharing one map, through the Postgres they
 * already use (no Redis). Each change an operator makes, after the server's
 * checks, is stored in `collab_relay` and announced with NOTIFY; the other
 * servers apply it to the same map if they have it open, and a server that
 * opens a map replays the recent changes first. Presence (cursors,
 * selections) goes on the channel as it is, unstored. Hocuspocus treats what
 * the relay applies as coming from another instance, so it reaches that
 * server's operators and isn't checked or relayed again.
 */
export const RELAY_ORIGIN = { source: "redis" } as const;

export interface RelayOptions {
  pool: Pool;
  /** How long stored changes are kept (longer than a store is ever delayed). */
  keepMs?: number;
  log?: (msg: string) => void;
}

const fromRelay = (origin: unknown) => typeof origin === "object" && origin !== null && (origin as { source?: unknown }).source === "redis";
/** Presence changes bigger than this aren't relayed (NOTIFY carries up to 8000 bytes). */
const MAX_AWARENESS_BYTES = 5_000;

export class PostgresRelay implements Extension {
  extensionName = "nizam-postgres-relay";
  /** This server's name in the relay; its own changes are never applied back. */
  readonly server = randomUUID();
  private instance: Hocuspocus | null = null;
  private listener: PoolClient | null = null;
  private lastId = 0;
  private stopped = false;
  private retry: NodeJS.Timeout | undefined;
  private pruner: NodeJS.Timeout | undefined;
  private readonly keepMs: number;
  private readonly log: (msg: string) => void;

  constructor(private readonly opts: RelayOptions) {
    this.keepMs = opts.keepMs ?? 10 * 60_000;
    this.log = opts.log ?? ((m) => console.log(`[collab] relay: ${m}`));
  }

  /** Whether this server is hearing the other servers now. */
  get listening(): boolean {
    return this.listener !== null;
  }

  async onConfigure({ instance }: onConfigurePayload) {
    this.instance = instance;
    this.lastId = await latestRelayId(this.opts.pool).catch(() => 0);
    await this.listen();
    this.pruner = setInterval(() => void pruneRelay(this.opts.pool, this.keepMs).catch(() => undefined), 60_000);
    this.pruner.unref();
  }

  async onDestroy() {
    this.stopped = true;
    clearTimeout(this.retry);
    clearInterval(this.pruner);
    const l = this.listener;
    this.listener = null;
    if (l) {
      await l.query(`UNLISTEN ${RELAY_CHANNEL}`).catch(() => undefined);
      l.release();
    }
  }

  /** A change made here: store and announce it (the server's corrections included). */
  async onChange({ documentName, update, transactionOrigin }: onChangePayload) {
    if (fromRelay(transactionOrigin)) return;
    await relayUpdate(this.opts.pool, documentName, this.server, update).catch((err: unknown) => this.log(`could not relay a change to ${documentName}: ${String(err)}`));
  }

  async onAwarenessUpdate({ documentName, transactionOrigin, added, updated, removed, awareness }: onAwarenessUpdatePayload) {
    if (fromRelay(transactionOrigin)) return;
    const changed = [...added, ...updated, ...removed].filter((id) => id !== awareness.clientID);
    if (changed.length === 0) return;
    const update = encodeAwarenessUpdate(awareness, changed);
    if (update.byteLength > MAX_AWARENESS_BYTES) return;
    await relayAwareness(this.opts.pool, documentName, this.server, update).catch(() => undefined);
  }

  /** A map opened here: apply what other servers changed that may not be stored yet. */
  async afterLoadDocument({ document, documentName }: afterLoadDocumentPayload) {
    const recent = await relayedSince(this.opts.pool, [documentName], 0, "").catch(() => []);
    if (recent.length === 0) return;
    Y.transact(document, () => {
      for (const r of recent) Y.applyUpdate(document, r.update, RELAY_ORIGIN);
    }, RELAY_ORIGIN);
  }

  private async listen() {
    if (this.stopped) return;
    let client: PoolClient | null = null;
    try {
      client = await this.opts.pool.connect();
      client.on("notification", (msg) => {
        if (msg.channel === RELAY_CHANNEL && msg.payload) void this.onNotice(msg.payload);
      });
      client.on("error", () => this.lost());
      await client.query(`LISTEN ${RELAY_CHANNEL}`);
      this.listener = client;
      await this.catchUp();
    } catch (err) {
      client?.release(true);
      this.log(`not listening (${err instanceof Error ? err.message : String(err)}); trying again`);
      this.retry = setTimeout(() => void this.listen(), 2_000);
    }
  }

  /** The listening connection broke (Postgres restarted): listen again, then catch up on what was missed. */
  private lost() {
    const l = this.listener;
    this.listener = null;
    l?.release(true);
    if (this.stopped) return;
    this.log("lost the listening connection; reconnecting");
    clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.listen(), 1_000);
  }

  private async catchUp() {
    const names = [...(this.instance?.documents.keys() ?? [])];
    for (const r of await relayedSince(this.opts.pool, names, this.lastId, this.server)) this.apply(r.document, r.id, r.update);
  }

  private apply(documentName: string, id: number, update: Uint8Array) {
    this.lastId = Math.max(this.lastId, id);
    const document = this.instance?.documents.get(documentName);
    if (document) Y.applyUpdate(document, update, RELAY_ORIGIN);
  }

  private async onNotice(payload: string) {
    let notice: RelayNotice;
    try {
      notice = JSON.parse(payload) as RelayNotice;
    } catch {
      return;
    }
    if (notice.server === this.server) return;
    const document = this.instance?.documents.get(notice.document);
    if (notice.kind === "awareness") {
      if (document) applyAwarenessUpdate(document.awareness, Buffer.from(notice.update, "base64"), RELAY_ORIGIN);
      return;
    }
    if (!document) {
      // Not open here: it's replayed when someone opens it.
      this.lastId = Math.max(this.lastId, notice.id);
      return;
    }
    const row = await relayedUpdate(this.opts.pool, notice.id).catch(() => null);
    if (row) this.apply(row.document, row.id, row.update);
  }
}
