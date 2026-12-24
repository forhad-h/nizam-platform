import { addAnnotation, listAnnotations } from "@nizam/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { documentStateAt, pruneDocumentSnapshots, storeDocumentState } from "./collab-store";
import { migrate } from "./migrate";
import { createPool, type Pool } from "./pool";

/** Map snapshots for replay (Plan 16) against a real Postgres. Runs when DATABASE_URL is set. */
const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(!DATABASE_URL)("map snapshots (Postgres)", () => {
  let pool: Pool;
  const name = `map-snaptest-${Date.now().toString(36)}`;

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrate(pool);
  });
  afterAll(async () => {
    await pool?.query("DELETE FROM document_snapshots WHERE document = $1", [name]);
    await pool?.end();
  });

  it("keeps the map as each save left it", async () => {
    const doc = new Y.Doc();
    const before = Date.now() - 1;
    expect(await documentStateAt(pool, name, before)).toBeNull();
    addAnnotation(doc, { kind: "point", coordinates: [[120, 24]], color: "#e6194b", createdBy: "Amira" });
    await storeDocumentState(pool, name, Y.encodeStateAsUpdate(doc), listAnnotations(doc));
    const between = Date.now();
    await new Promise((r) => setTimeout(r, 5));
    addAnnotation(doc, { kind: "point", coordinates: [[121, 25]], color: "#e6194b", createdBy: "Amira" });
    await storeDocumentState(pool, name, Y.encodeStateAsUpdate(doc), listAnnotations(doc));

    const { rows } = await pool.query("SELECT count(*)::int AS n FROM document_snapshots WHERE document = $1", [name]);
    expect(rows[0].n).toBe(2);
    const earlier = new Y.Doc();
    Y.applyUpdate(earlier, (await documentStateAt(pool, name, between))!);
    expect(listAnnotations(earlier)).toHaveLength(1);
    const state = await documentStateAt(pool, name, Date.now() + 1_000);
    const replayed = new Y.Doc();
    Y.applyUpdate(replayed, state!);
    expect(listAnnotations(replayed)).toHaveLength(2);

    // Pruning keeps each map's latest snapshot.
    await pruneDocumentSnapshots(pool, Date.now() + 60_000);
    expect(await documentStateAt(pool, name, Date.now() + 1_000)).not.toBeNull();
  });
});
