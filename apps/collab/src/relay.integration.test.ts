import { HocuspocusProvider } from "@hocuspocus/provider";
import type { Server } from "@hocuspocus/server";
import { createTestIssuer, type TestIssuer } from "@nizam/auth/testing";
import { createStaticAuthorizer } from "@nizam/authz/testing";
import { addAnnotation, listAnnotations, peersFromAwareness, updateAnnotation } from "@nizam/core";
import { createPool, migrate, type Pool } from "@nizam/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { createCollabServer } from "./server";

/**
 * Plan 18: two collab servers, as behind one load balancer, sharing maps
 * through Postgres. Each has its own connection pool, as separate processes would.
 */
const DATABASE_URL = process.env.DATABASE_URL;

async function until(check: () => boolean, what: string, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe.skipIf(!DATABASE_URL)("several collab servers sharing a map (Postgres relay)", () => {
  let issuer: TestIssuer;
  const pools: Pool[] = [];
  const servers: Server[] = [];
  const docs: string[] = [];
  const fresh = () => {
    const name = `relay-${Date.now().toString(36)}-${docs.length}`;
    docs.push(name);
    return name;
  };
  const start = async (debounceMs = 50) => {
    const pool = createPool(DATABASE_URL);
    pools.push(pool);
    const s = createCollabServer({
      pool,
      verifier: issuer.verifier("nizam-collab"),
      authorizer: createStaticAuthorizer(),
      port: 0,
      address: "127.0.0.1",
      debounceMs,
      maxDebounceMs: Math.max(200, debounceMs),
      quiet: true,
      stopOnSignals: false,
      log: () => {},
      relay: true,
    });
    await s.listen();
    servers.push(s);
    return s;
  };
  const connect = (server: Server, name: string, token: string) => {
    const document = new Y.Doc();
    const provider = new HocuspocusProvider({ url: `ws://127.0.0.1:${server.address.port}`, name, document, token });
    return { document, provider };
  };
  const bilal = () => issuer.token({ sub: "user-bilal", username: "bilal", givenName: "Bilal", familyName: "Qureshi" });
  const chen = () => issuer.token({ sub: "user-chen", username: "chen", givenName: "Chen", familyName: "Wei" });
  const labels = (doc: Y.Doc) => listAnnotations(doc).map((a) => `${a.label}/${a.createdBy}`).sort();

  beforeAll(async () => {
    issuer = await createTestIssuer();
    const pool = createPool(DATABASE_URL);
    pools.push(pool);
    await migrate(pool);
  });

  afterAll(async () => {
    for (const s of servers) await s.destroy();
    await pools[0]?.query("DELETE FROM collab_documents WHERE name = ANY($1)", [docs]);
    await pools[0]?.query("DELETE FROM collab_relay WHERE document = ANY($1)", [docs]);
    for (const p of pools) await p.end();
  });

  it("carries drawings, corrections and cursors between operators on different servers", async () => {
    const one = await start();
    const two = await start();
    const name = fresh();
    const b = connect(one, name, await bilal());
    const c = connect(two, name, await chen());
    await until(() => b.provider.isSynced && c.provider.isSynced, "sync");
    const ready = await (await fetch(`http://127.0.0.1:${one.address.port}/health/ready`)).json();
    expect(ready).toEqual({ status: "ready", dependencies: { relay: "ok" } });

    const box = addAnnotation(b.document, { kind: "point", coordinates: [[120, 24]], color: "#4363d8", createdBy: "x", createdById: "x", label: "Box" });
    await until(() => labels(c.document).join() === "Box/Bilal Qureshi", "drawing on the other server, stamped with its real author");

    // Chen, on the second server, may not change Bilal's drawing: that server puts it back, and the first hears of it.
    updateAnnotation(c.document, box.id, { label: "Mine" });
    await new Promise((r) => setTimeout(r, 500));
    for (const x of [b, c]) await until(() => labels(x.document).join() === "Box/Bilal Qureshi", "correction everywhere");

    // Presence crosses too.
    c.provider.setAwarenessField("operator", { id: "user-x", name: "Someone", color: "#000000" });
    c.provider.setAwarenessField("cursor", [120.5, 24.5]);
    const bilalSees = () => peersFromAwareness(b.provider.awareness!.getStates() as Map<number, Record<string, unknown>>, b.document.clientID);
    await until(() => bilalSees().some((p) => p.operator.name === "Chen Wei" && p.cursor?.[0] === 120.5), "Chen's cursor, with the verified name, on the first server");
    b.provider.destroy();
    c.provider.destroy();
  }, 20_000);

  it("replays changes another server made but hasn't stored yet when a map is opened", async () => {
    const slow = await start(60_000); // stores only after a minute
    const other = await start();
    const name = fresh();
    const b = connect(slow, name, await bilal());
    await until(() => b.provider.isSynced, "sync");
    addAnnotation(b.document, { kind: "point", coordinates: [[121, 25]], color: "#3cb44b", createdBy: "x", createdById: "x", label: "Pin" });
    await until(() => labels(b.document).join() === "Pin/Bilal Qureshi", "stamp");
    await new Promise((r) => setTimeout(r, 300));

    // Nothing stored yet, but a map opened on the other server has it.
    const c = connect(other, name, await chen());
    await until(() => c.provider.isSynced, "sync");
    await until(() => labels(c.document).join() === "Pin/Bilal Qureshi", "the unstored drawing replayed");
    b.provider.destroy();
    c.provider.destroy();
  }, 20_000);

  it("listens again after Postgres drops its connections, and catches up on what it missed", async () => {
    const one = await start();
    const two = await start();
    const name = fresh();
    const b = connect(one, name, await bilal());
    const c = connect(two, name, await chen());
    await until(() => b.provider.isSynced && c.provider.isSynced, "sync");

    // Every listening connection is cut, as on a database restart; a change is made meanwhile.
    await pools[0]!.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE 'LISTEN nizam_collab%' AND pid <> pg_backend_pid()`);
    addAnnotation(b.document, { kind: "point", coordinates: [[122, 23]], color: "#911eb4", createdBy: "x", createdById: "x", label: "During" });
    await until(() => labels(c.document).join() === "During/Bilal Qureshi", "the change, once listening again", 10_000);
    b.provider.destroy();
    c.provider.destroy();
  }, 20_000);
});
