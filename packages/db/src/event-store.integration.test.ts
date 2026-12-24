import type { Alert, Anomaly } from "@nizam/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eventsBetween, recordEvent } from "./event-store";
import { migrate } from "./migrate";
import { createPool, type Pool } from "./pool";

/** Alerts and anomalies kept for the replay timeline, against a real Postgres. Runs when DATABASE_URL is set. */
const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(!DATABASE_URL)("picture events (Postgres)", () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrate(pool);
  });
  afterAll(async () => {
    await pool?.end();
  });

  it("keeps alerts and anomalies and reads them back by time", async () => {
    const t0 = Date.now() - 3_600_000 + Math.floor(Math.random() * 1_000);
    const anomaly: Anomaly = { id: `a-${t0}`, time: t0, kind: "feed_silent", severity: "warning", detail: "quiet", track: null, source: "synthetic", classification: "UNCLASSIFIED" };
    const alert = {
      id: `g-${t0}`,
      time: t0 + 1_000,
      severity: "critical",
      geofence: { document: "map-default", room: "default", id: "f1", label: "Box", classification: "UNCLASSIFIED" },
      track: { id: "syn1", source: "synthetic", callsign: null, country: null, lon: 120, lat: 24, altitudeM: null, velocityMps: null, headingDeg: null, verticalRateMps: null, onGround: false, lastContact: 1 },
      classification: "UNCLASSIFIED",
    } as Alert;
    await recordEvent(pool, { kind: "anomaly", at: t0, body: anomaly });
    await recordEvent(pool, { kind: "alert", at: t0 + 1_000, body: alert });
    const events = (await eventsBetween(pool, t0 - 1, t0 + 1_001)).filter((e) => e.body.id === anomaly.id || e.body.id === alert.id);
    expect(events.map((e) => [e.kind, e.at - t0])).toEqual([
      ["anomaly", 0],
      ["alert", 1_000],
    ]);
  });
});
