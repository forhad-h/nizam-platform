import { HocuspocusProvider } from "@hocuspocus/provider";
import type { Server } from "@hocuspocus/server";
import { addAnnotation, listAnnotations, peersFromAwareness, removeAnnotation } from "@nizam/core";
import { createPool, migrate, type Pool } from "@nizam/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { createCollabServer } from "./server";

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

function connect(server: Server, name: string) {
  const document = new Y.Doc();
  const provider = new HocuspocusProvider({
    url: `ws://127.0.0.1:${server.address.port}`,
    name,
    document,
  });
  return { document, provider };
}

describe.skipIf(!DATABASE_URL)("collab server (Postgres)", () => {
  let pool: Pool;
  let server: Server;
  const docName = `test-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const start = async () => {
    const s = createCollabServer({ pool, port: 0, address: "127.0.0.1", debounceMs: 50, maxDebounceMs: 200, quiet: true, stopOnSignals: false, log: () => {} });
    await s.listen();
    return s;
  };

  beforeAll(async () => {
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
    const alpha = connect(server, docName);
    const bravo = connect(server, docName);
    await until(() => alpha.provider.isSynced && bravo.provider.isSynced, "initial sync");

    // Presence: each operator sees the other's cursor.
    alpha.provider.setAwarenessField("operator", { id: "a", name: "Falcon-11", color: "#e6194b" });
    alpha.provider.setAwarenessField("cursor", [120.5, 24.1]);
    bravo.provider.setAwarenessField("operator", { id: "b", name: "Raven-22", color: "#4363d8" });
    const bravoSees = () =>
      peersFromAwareness(bravo.provider.awareness!.getStates() as Map<number, Record<string, unknown>>, bravo.document.clientID);
    await until(() => bravoSees().some((p) => p.operator.name === "Falcon-11" && p.cursor?.[0] === 120.5), "presence");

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
    const charlie = connect(server, docName);
    await until(() => charlie.provider.isSynced, "sync after restart");
    expect(listAnnotations(charlie.document).map((a) => a.label)).toEqual(["Patrol box"]);
    charlie.provider.destroy();
  });

  it("rejects malformed document names", async () => {
    const bad = connect(server, "../etc/passwd");
    await new Promise((r) => setTimeout(r, 300));
    expect(bad.provider.isSynced).toBe(false);
    bad.provider.destroy();
  });
});
