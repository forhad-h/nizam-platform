import { HocuspocusProvider } from "@hocuspocus/provider";
import type { Server } from "@hocuspocus/server";
import { createTestIssuer, type TestIssuer } from "@nizam/auth/testing";
import { addAnnotation, colorForId, listAnnotations, peersFromAwareness, removeAnnotation } from "@nizam/core";
import { createPool, migrate, type Pool } from "@nizam/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { SESSION_EXPIRED, createCollabServer } from "./server";

/**
 * End-to-end check of the collaboration slice against a real Postgres/PostGIS:
 * two operators share a map, see each other, and the map survives a restart.
 * Runs when DATABASE_URL is set (CI provides a PostGIS service container).
 */
const DATABASE_URL = process.env.DATABASE_URL;

async function until(check: () => boolean, what: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

type TokenFn = () => Promise<string>;

function connect(server: Server, name: string, token: string | TokenFn) {
  const document = new Y.Doc();
  const closes: string[] = [];
  let denied: string | null = null;
  const provider = new HocuspocusProvider({
    url: `ws://127.0.0.1:${server.address.port}`,
    name,
    document,
    token,
    onClose: ({ event }) => closes.push(event.reason),
    onAuthenticationFailed: ({ reason }) => {
      denied = reason;
    },
  });
  return { document, provider, closes, denied: () => denied };
}

describe.skipIf(!DATABASE_URL)("collab server (Postgres)", () => {
  let pool: Pool;
  let server: Server;
  let issuer: TestIssuer;
  const docName = `test-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const start = async (refreshLeadMs?: number) => {
    const s = createCollabServer({
      pool,
      verifier: issuer.verifier("nizam-collab"),
      refreshLeadMs,
      port: 0,
      address: "127.0.0.1",
      debounceMs: 50,
      maxDebounceMs: 200,
      quiet: true,
      stopOnSignals: false,
      log: () => {},
    });
    await s.listen();
    return s;
  };
  const amira = () => issuer.token({ sub: "user-amira", username: "amira", givenName: "Amira", familyName: "Haddad" });
  const bilal = () => issuer.token({ sub: "user-bilal", username: "bilal", givenName: "Bilal", familyName: "Qureshi" });

  beforeAll(async () => {
    issuer = await createTestIssuer();
    pool = createPool(DATABASE_URL);
    await migrate(pool);
    server = await start();
  });

  afterAll(async () => {
    await server?.destroy();
    await pool?.query("DELETE FROM collab_documents WHERE name = $1", [docName]);
    await pool?.end();
  });

  it("syncs annotations and presence between two operators and persists them", async () => {
    const alpha = connect(server, docName, await amira());
    const bravo = connect(server, docName, await bilal());
    await until(() => alpha.provider.isSynced && bravo.provider.isSynced, "initial sync");

    // Presence: each operator sees the other's cursor, under the name in their token.
    // Alpha claims to be someone else; the server stamps the verified identity instead.
    alpha.provider.setAwarenessField("operator", { id: "user-bilal", name: "Bilal Qureshi", color: "#4363d8" });
    alpha.provider.setAwarenessField("cursor", [120.5, 24.1]);
    bravo.provider.setAwarenessField("operator", { id: "user-bilal", name: "Bilal Qureshi", color: "#4363d8" });
    const bravoSees = () =>
      peersFromAwareness(bravo.provider.awareness!.getStates() as Map<number, Record<string, unknown>>, bravo.document.clientID);
    await until(() => bravoSees().some((p) => p.operator.name === "Amira Haddad" && p.cursor?.[0] === 120.5), "presence");
    expect(bravoSees()[0]!.operator).toEqual({ id: "user-amira", name: "Amira Haddad", color: colorForId("user-amira") });

    // Annotations drawn by one operator appear for the other.
    const poly = addAnnotation(alpha.document, {
      kind: "polygon",
      coordinates: [[120, 24], [121, 24], [121, 25]],
      color: "#e6194b",
      createdBy: "Falcon-11",
      label: "Patrol box",
    });
    const pin = addAnnotation(bravo.document, { kind: "point", coordinates: [[119.5, 23.5]], color: "#4363d8", createdBy: "Raven-22" });
    await until(() => listAnnotations(bravo.document).length === 2 && listAnnotations(alpha.document).length === 2, "annotation sync");
    removeAnnotation(alpha.document, pin.id);
    await until(() => listAnnotations(bravo.document).length === 1, "delete sync");

    // The debounced store writes the Yjs state and the PostGIS projection.
    await until(() => false, "debounce", 600).catch(() => undefined);
    const { rows } = await pool.query<{ id: string; label: string; type: string; area: number }>(
      `SELECT id, label, ST_GeometryType(geom) AS type, ST_Area(geom) AS area
       FROM map_annotations WHERE document = $1`,
      [docName],
    );
    expect(rows).toEqual([{ id: poly.id, label: "Patrol box", type: "ST_Polygon", area: 0.5 }]);

    alpha.provider.destroy();
    bravo.provider.destroy();
  });

  it("reloads the map from Postgres after a server restart", async () => {
    await server.destroy();
    server = await start();
    const charlie = connect(server, docName, await amira());
    await until(() => charlie.provider.isSynced, "sync after restart");
    expect(listAnnotations(charlie.document).map((a) => a.label)).toEqual(["Patrol box"]);
    charlie.provider.destroy();
  });

  it("rejects malformed document names", async () => {
    const bad = connect(server, "../etc/passwd", await amira());
    await new Promise((r) => setTimeout(r, 300));
    expect(bad.provider.isSynced).toBe(false);
    bad.provider.destroy();
  });

  it("refuses operators without a valid token", async () => {
    const other = await createTestIssuer("http://evil.test/realms/nizam");
    const attempts = [
      connect(server, docName, ""),
      connect(server, docName, await issuer.token({ ttlSec: -30 })),
      connect(server, docName, await issuer.token({ audience: "nizam-api" })),
      connect(server, docName, await other.token()),
    ];
    await until(() => attempts.every((a) => a.denied() !== null), "denials");
    expect(attempts.map((a) => a.denied())).toEqual([
      "no access token",
      "access token expired",
      expect.stringContaining("invalid access token"),
      expect.stringContaining("invalid access token"),
    ]);
    for (const a of attempts) {
      expect(a.provider.isSynced).toBe(false);
      a.provider.destroy();
    }
  });

  it("keeps the socket open across token refreshes, and closes it when the session ends", async () => {
    // Tokens live 2s; the server asks for a fresh one 1.5s before expiry.
    const shortServer = await start(1_500);
    try {
      const short = () => issuer.token({ sub: "user-amira", ttlSec: 2 });
      const refreshing = connect(shortServer, docName, short);
      await until(() => refreshing.provider.isSynced, "sync");
      await new Promise((r) => setTimeout(r, 3_500));
      expect(refreshing.closes).toEqual([]);
      expect(refreshing.provider.isSynced).toBe(true);
      refreshing.provider.destroy();

      // A browser whose session has ended keeps offering the old token: the server hangs up.
      const stale = await short();
      const ended = connect(shortServer, docName, async () => stale);
      await until(() => ended.provider.isSynced, "sync");
      await until(() => ended.closes.length > 0, "close on expiry", 5_000);
      expect(ended.closes).toEqual([SESSION_EXPIRED]);
      ended.provider.destroy();

      // Someone else's token cannot take over an open session.
      let swap = false;
      const hijack = connect(shortServer, docName, () => (swap ? bilal() : short()));
      await until(() => hijack.provider.isSynced, "sync");
      swap = true;
      await until(() => hijack.closes.length > 0, "close on identity change", 5_000);
      expect(hijack.closes).toEqual(["token belongs to a different operator"]);
      hijack.provider.destroy();
    } finally {
      await shortServer.destroy();
    }
  }, 30_000);
});
