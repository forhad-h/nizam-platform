import { HocuspocusProvider } from "@hocuspocus/provider";
import type { Server } from "@hocuspocus/server";
import { createTestIssuer, type TestIssuer } from "@nizam/auth/testing";
import type { Authorizer } from "@nizam/authz";
import { createStaticAuthorizer, createUnavailableAuthorizer } from "@nizam/authz/testing";
import { addAnnotation, addCoa, colorForId, listCoas, updateCoa, dominates, isLevel, listAnnotations, peersFromAwareness, removeAnnotation, updateAnnotation } from "@nizam/core";
import { decideCoa, createPool, listGeofences, migrate, type AuditEntry, type Pool } from "@nizam/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ACCESS_CHECKS_UNAVAILABLE, ACCESS_REVOKED, MAP_STORAGE_UNAVAILABLE, SESSION_EXPIRED, createCollabServer } from "./server";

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

/** Like until(), for a check that has to ask something asynchronously. */
async function eventually(check: () => Promise<boolean>, what: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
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
  // What the servers record in the audit log (Plan 15).
  const audited: AuditEntry[] = [];
  const auditOf = (resource: string) => audited.filter((e) => e.resource === resource).map((e) => `${e.action} ${e.actor} ${e.outcome}`);
  const docName = `test-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const start = async (refreshLeadMs?: number, authorizer: Authorizer = createStaticAuthorizer()) => {
    const s = createCollabServer({
      pool,
      verifier: issuer.verifier("nizam-collab"),
      authorizer,
      refreshLeadMs,
      port: 0,
      address: "127.0.0.1",
      debounceMs: 50,
      maxDebounceMs: 200,
      quiet: true,
      stopOnSignals: false,
      log: () => {},
      audit: { record: (e) => audited.push(e) },
    });
    await s.listen();
    return s;
  };
  // Roles as in the demo realm: a supervisor, two operators and a viewer.
  const amira = () =>
    issuer.token({ sub: "user-amira", username: "amira", givenName: "Amira", familyName: "Haddad", roles: ["operator", "supervisor"] });
  const bilal = () => issuer.token({ sub: "user-bilal", username: "bilal", givenName: "Bilal", familyName: "Qureshi" });
  const chen = () => issuer.token({ sub: "user-chen", username: "chen", givenName: "Chen", familyName: "Wei" });
  const dana = () => issuer.token({ sub: "user-dana", username: "dana", givenName: "Dana", familyName: "Okafor", roles: ["viewer"] });
  const settle = () => new Promise((r) => setTimeout(r, 300));
  const extraDocs: string[] = [];
  const freshDoc = () => {
    const name = `${docName}-${extraDocs.length}`;
    extraDocs.push(name);
    return name;
  };

  beforeAll(async () => {
    issuer = await createTestIssuer();
    pool = createPool(DATABASE_URL);
    await migrate(pool);
    server = await start();
  });

  afterAll(async () => {
    await server?.destroy();
    await pool?.query("DELETE FROM collab_documents WHERE name = ANY($1)", [[docName, ...extraDocs]]);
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

    // The debounced store writes the Yjs state and the PostGIS projection (polled: the store may lag under load).
    const projection = async () =>
      (
        await pool.query<{ id: string; label: string; type: string; area: number }>(
          `SELECT id, label, ST_GeometryType(geom) AS type, ST_Area(geom) AS area
           FROM map_annotations WHERE document = $1`,
          [docName],
        )
      ).rows;
    await eventually(async () => (await projection()).length === 1, "projection");
    expect(await projection()).toEqual([{ id: poly.id, label: "Patrol box", type: "ST_Polygon", area: 0.5 }]);
    // Whatever the client wrote, the server records who really drew it.
    await until(() => listAnnotations(bravo.document)[0]?.createdBy === "Amira Haddad", "author stamp");
    expect(listAnnotations(bravo.document)[0]).toMatchObject({ createdBy: "Amira Haddad", createdById: "user-amira" });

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
    // Tokens live 3s; the server asks for a fresh one 1.5s before expiry. Expiry is
    // in whole seconds, so with 2s tokens a renewal could come back in the same
    // second with the same expiry, which the server (rightly) doesn't count as
    // newer; from 3s up, the renewal always lands in a later second.
    const shortServer = await start(1_500);
    try {
      const short = () => issuer.token({ sub: "user-amira", ttlSec: 3 });
      const refreshing = connect(shortServer, docName, short);
      await until(() => refreshing.provider.isSynced, "sync");
      await new Promise((r) => setTimeout(r, 4_500));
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

  it("refuses operators the policies keep out of a room, and fails closed without a decision", async () => {
    const sealed = freshDoc();
    const guarded = await start(undefined, createStaticAuthorizer({ room: () => ({ read: false, draw: false, admin: false }) }));
    const down = await start(undefined, createUnavailableAuthorizer());
    try {
      const refused = connect(guarded, sealed, await amira());
      const blind = connect(down, sealed, await amira());
      await until(() => refused.denied() !== null && blind.denied() !== null, "denials");
      expect(refused.denied()).toBe(`amira may not open room "${sealed}"`);
      // The browser hears only that access can't be checked; the detail stays in the logs.
      expect(blind.denied()).toBe(ACCESS_CHECKS_UNAVAILABLE);
      expect(refused.provider.isSynced || blind.provider.isSynced).toBe(false);
      // Both refusals are audited: one decided, one that could not be.
      expect(auditOf(sealed).sort()).toEqual(["map.open amira denied", "map.open amira error"]);
      refused.provider.destroy();
      blind.provider.destroy();
    } finally {
      await guarded.destroy();
      await down.destroy();
    }
  });

  it("gives viewers a read-only map", async () => {
    const name = freshDoc();
    const op = connect(server, name, await bilal());
    const viewer = connect(server, name, await dana());
    await until(() => op.provider.isSynced && viewer.provider.isSynced, "sync");

    addAnnotation(op.document, { kind: "point", coordinates: [[120, 24]], color: "#4363d8", createdBy: "Bilal Qureshi" });
    await until(() => listAnnotations(viewer.document).length === 1, "viewer sees the drawing");

    // The viewer's own edits stay on their screen and go nowhere.
    addAnnotation(viewer.document, { kind: "point", coordinates: [[121, 25]], color: "#3cb44b", createdBy: "Dana Okafor" });
    await settle();
    expect(listAnnotations(op.document)).toHaveLength(1);
    const late = connect(server, name, await chen());
    await until(() => late.provider.isSynced, "sync");
    expect(listAnnotations(late.document).map((a) => a.createdBy)).toEqual(["Bilal Qureshi"]);
    for (const c of [op, viewer, late]) c.provider.destroy();
  });

  it("lets operators change only their own annotations, and supervisors change anyone's", async () => {
    const name = freshDoc();
    const b = connect(server, name, await bilal());
    const c = connect(server, name, await chen());
    const a = connect(server, name, await amira());
    await until(() => [a, b, c].every((x) => x.provider.isSynced), "sync");
    const labels = (doc: Y.Doc) => listAnnotations(doc).map((x) => `${x.label}/${x.createdBy}`).sort();

    const box = addAnnotation(b.document, {
      kind: "polygon",
      coordinates: [[120, 24], [121, 24], [121, 25]],
      color: "#4363d8",
      createdBy: "Bilal Qureshi",
      createdById: "user-bilal",
      label: "Box",
    });
    // Chen draws one, claiming it's Bilal's.
    addAnnotation(c.document, { kind: "point", coordinates: [[120.5, 24.5]], color: "#3cb44b", createdBy: "Bilal Qureshi", createdById: "user-bilal", label: "Pin" });
    await until(() => labels(a.document).join() === "Box/Bilal Qureshi,Pin/Chen Wei", "drawings, with the real author");

    // Chen may not relabel or delete Bilal's box: it comes back for everyone, Chen included.
    updateAnnotation(c.document, box.id, { label: "Mine now" });
    await settle();
    removeAnnotation(c.document, box.id);
    await settle();
    for (const x of [a, b, c]) {
      await until(() => labels(x.document).join() === "Box/Bilal Qureshi,Pin/Chen Wei", "box restored");
    }
    expect(auditOf(name)).toContain("map.change chen denied");
    expect(auditOf(name).filter((e) => e.startsWith("map.open")).sort()).toEqual(["map.open amira allowed", "map.open bilal allowed", "map.open chen allowed"]);

    // Chen may change Chen's own pin.
    const pin = listAnnotations(c.document).find((x) => x.label === "Pin")!;
    updateAnnotation(c.document, pin.id, { label: "Pin 2" });
    await until(() => labels(b.document).includes("Pin 2/Chen Wei"), "own edit");

    // Amira supervises: she may remove Bilal's box.
    removeAnnotation(a.document, box.id);
    await until(() => labels(b.document).join() === "Pin 2/Chen Wei", "supervisor delete");
    await settle();
    expect(labels(c.document)).toEqual(["Pin 2/Chen Wei"]);
    for (const x of [a, b, c]) x.provider.destroy();
  });

  it("locks a plan under review against edits, and keeps who wrote a plan", async () => {
    const name = freshDoc();
    const b = connect(server, name, await bilal());
    const c = connect(server, name, await chen());
    await until(() => [b, c].every((x) => x.provider.isSynced), "sync");
    const titles = (doc: Y.Doc) => listCoas(doc).map((p) => `${p.title}/${p.createdBy}`);

    // Chen writes a plan claiming it is Bilal's: the server stamps Chen.
    addCoa(c.document, { id: "plan-1", title: "Screen", createdBy: "Bilal Qureshi", createdById: "user-bilal" });
    await until(() => titles(b.document).join() === "Screen/Chen Wei", "plan with its real author");
    // A draft is shared: Bilal may edit it.
    updateCoa(b.document, "plan-1", { title: "Screen the strait" });
    await until(() => titles(c.document).join() === "Screen the strait/Chen Wei", "shared draft edit");

    // Submitted for review (as the API records it): now locked.
    await decideCoa(pool, { document: name, coaId: "plan-1", from: "draft", to: "under_review", actor: "chen", actorId: "user-chen", content: {}, digest: "x" });
    await new Promise((r) => setTimeout(r, 1_100));
    updateCoa(b.document, "plan-1", { title: "Changed after submitting" });
    await settle();
    for (const x of [b, c]) await until(() => titles(x.document).join() === "Screen the strait/Chen Wei", "edit put back");
    expect(auditOf(name)).toContain("map.change bilal denied");
    for (const x of [b, c]) x.provider.destroy();
  }, 20_000);

  it("keeps annotations labelled above a room in layers only cleared operators can open", async () => {
    // Read and draw when cleared for the room or layer (as the Cerbos policies decide).
    const cleared = await start(
      undefined,
      createStaticAuthorizer({
        room: (user, room) => {
          const ok = isLevel(user.clearance) && dominates(user.clearance, room.classification);
          return { read: ok, draw: ok, admin: false };
        },
      }),
    );
    try {
      const room = freshDoc();
      const layer = `${room}.secret`;
      extraDocs.push(layer);
      const point = (doc: Y.Doc, label: string, classification?: "UNCLASSIFIED" | "CUI" | "SECRET" | "TOP_SECRET") =>
        addAnnotation(doc, { kind: "point", coordinates: [[120, 24]], color: "#4363d8", createdBy: "x", label, ...(classification ? { classification } : {}) });
      const marks = (doc: Y.Doc) => listAnnotations(doc).map((x) => `${x.label}:${x.classification ?? "-"}`).sort().join();

      // An UNCLASSIFIED viewer can't open the SECRET layer; a SECRET operator can.
      const low = connect(cleared, layer, await issuer.token({ sub: "user-dana", username: "dana", clearance: "UNCLASSIFIED" }));
      await until(() => low.denied() !== null, "denial");
      expect(low.denied()).toBe(`dana may not open the SECRET layer of room "${room}"`);
      low.provider.destroy();

      const base = connect(cleared, room, await amira());
      const secret = connect(cleared, layer, await amira());
      const other = connect(cleared, room, await issuer.token({ sub: "user-dana", username: "dana", clearance: "UNCLASSIFIED" }));
      await until(() => [base, secret, other].every((x) => x.provider.isSynced), "sync");

      // The room is UNCLASSIFIED: a SECRET annotation can't be written into it,
      // and an unlabelled one gets the room's level.
      point(base.document, "Leak", "SECRET");
      point(base.document, "Plain");
      point(base.document, "Official", "CUI");
      await until(() => marks(other.document) === "Plain:UNCLASSIFIED", "base corrected for every reader");
      await until(() => marks(base.document) === "Plain:UNCLASSIFIED", "base corrected for the writer");

      // In the SECRET layer, lower labels are raised to SECRET and higher ones refused.
      point(secret.document, "Raised", "UNCLASSIFIED");
      point(secret.document, "Too high", "TOP_SECRET");
      point(secret.document, "Watch box", "SECRET");
      await until(() => marks(secret.document) === "Raised:SECRET,Watch box:SECRET", "layer corrected");

      // Nor can a label be raised above the document afterwards.
      const plain = listAnnotations(base.document)[0]!;
      updateAnnotation(base.document, plain.id, { classification: "SECRET" });
      await settle();
      await until(() => marks(base.document) === "Plain:UNCLASSIFIED", "raise undone");

      // The PostGIS projection records each annotation's label.
      const labelled = async () =>
        (
          await pool.query<{ document: string; label: string; classification: string }>(
            "SELECT document, label, classification FROM map_annotations WHERE document = ANY($1) ORDER BY label",
            [[room, layer]],
          )
        ).rows;
      await eventually(async () => (await labelled()).length === 3, "labelled projection");
      const rows = await labelled();
      expect(rows).toEqual([
        { document: room, label: "Plain", classification: "UNCLASSIFIED" },
        { document: layer, label: "Raised", classification: "SECRET" },
        { document: layer, label: "Watch box", classification: "SECRET" },
      ]);
      for (const x of [base, secret, other]) x.provider.destroy();
    } finally {
      await cleared.destroy();
    }
  });

  it("keeps geofences in the projection for the API to find", async () => {
    const name = freshDoc();
    const op = connect(server, name, await amira());
    await until(() => op.provider.isSynced, "sync");
    const area = addAnnotation(op.document, { kind: "polygon", coordinates: [[120, 24], [121, 24], [121, 25]], color: "#e6194b", createdBy: "x", label: "Watch" });
    // Wait for the server's stamp first: a concurrent edit of the same annotation would race it (last writer wins).
    await until(() => listAnnotations(op.document)[0]?.classification === "UNCLASSIFIED", "server stamp");
    updateAnnotation(op.document, area.id, { role: "geofence", severity: "critical" });
    addAnnotation(op.document, { kind: "point", coordinates: [[120, 24]], color: "#e6194b", createdBy: "x" });
    const mine = async () => (await listGeofences(pool)).filter((f) => f.document === name);
    await eventually(async () => (await mine()).length > 0, "geofence in the projection");
    const fences = await mine();
    expect(fences).toMatchObject([{ id: area.id, label: "Watch", severity: "critical", classification: "UNCLASSIFIED", polygon: { type: "Polygon" } }]);
    op.provider.destroy();
  });

  it("re-checks access on every renewed token", async () => {
    let allowed = true;
    const flaky = await start(1_500, createStaticAuthorizer({ room: () => ({ read: allowed, draw: allowed, admin: false }) }));
    try {
      const watcher = connect(flaky, freshDoc(), () => issuer.token({ sub: "user-amira", ttlSec: 2 }));
      await until(() => watcher.provider.isSynced, "sync");
      allowed = false;
      await until(() => watcher.closes.length > 0, "close on revocation", 5_000);
      expect(watcher.closes).toEqual([ACCESS_REVOKED]);
      watcher.provider.destroy();
    } finally {
      await flaky.destroy();
    }
  }, 15_000);

  it("refuses to open a map while its storage is down, rather than open it empty (failure drill)", async () => {
    const deadPool = createPool("postgres://nizam:nizam@127.0.0.1:9/nizam", { connectionTimeoutMillis: 300 });
    const down = createCollabServer({
      pool: deadPool,
      verifier: issuer.verifier("nizam-collab"),
      authorizer: createStaticAuthorizer(),
      port: 0,
      address: "127.0.0.1",
      quiet: true,
      stopOnSignals: false,
      log: () => {},
      dependencies: { database: async () => false },
    });
    await down.listen();
    try {
      const op = connect(down, freshDoc(), await amira());
      await until(() => op.denied() !== null, "refusal", 5_000);
      expect(op.denied()).toBe(MAP_STORAGE_UNAVAILABLE);
      expect(op.document.share.size).toBe(0);
      op.provider.destroy();
      const ready = await fetch(`http://127.0.0.1:${down.address.port}/health/ready`);
      expect(ready.status).toBe(503);
      expect(await ready.json()).toEqual({ status: "not ready", dependencies: { database: "down" } });
    } finally {
      await down.destroy();
      await deadPool.end();
    }
  }, 15_000);
});
