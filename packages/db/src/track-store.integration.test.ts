import type { Track } from "@nizam/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "./migrate";
import { createPool, type Pool } from "./pool";
import { historySpan, importTrackReports, pictureAt, pruneTrackHistory, recordTracks, reportsBetween, trackHistory } from "./track-store";

/** The track store against a real Postgres/PostGIS. Runs when DATABASE_URL is set. */
const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(!DATABASE_URL)("track store (Postgres)", () => {
  let pool: Pool;
  const source = `test${Date.now().toString(36)}`;
  const track = (id: string, lastContact: number, lon: number, extra: Partial<Track> = {}): Track => ({
    id,
    source,
    callsign: "TST1",
    country: null,
    lon,
    lat: 24,
    altitudeM: 9000,
    velocityMps: 200,
    headingDeg: 90,
    verticalRateMps: 0,
    onGround: false,
    lastContact,
    classification: "UNCLASSIFIED",
    ...extra,
  });

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrate(pool);
  });
  afterAll(async () => {
    await pool?.query("DELETE FROM tracks WHERE source = $1", [source]);
    await pool?.end();
  });

  it("keeps each track's latest state and one report per report time", async () => {
    const now = Math.floor(Date.now() / 1000);
    await recordTracks(pool, [track("a1", now - 20, 120), track("b2", now - 20, 121, { classification: "SECRET" })]);
    // The feed repeats a1's last fix: no second report.
    await recordTracks(pool, [track("a1", now - 20, 120), track("a1x", now - 10, 120.5)]);
    await recordTracks(pool, [track("a1", now - 10, 120.1, { fieldLabels: { callsign: "CUI" } })]);

    const { rows } = await pool.query<{ track_number: string; security_label: string; lon: number; n: string }>(
      `SELECT t.track_number, t.security_label, ST_X(t.position) AS lon, count(o.*) AS n
       FROM tracks t LEFT JOIN track_observations o ON o.track_id = t.id
       WHERE t.source = $1 GROUP BY t.id ORDER BY t.track_number`,
      [source],
    );
    expect(rows).toEqual([
      { track_number: `${source}:a1`, security_label: "UNCLASSIFIED", lon: 120.1, n: "2" },
      { track_number: `${source}:a1x`, security_label: "UNCLASSIFIED", lon: 120.5, n: "1" },
      { track_number: `${source}:b2`, security_label: "SECRET", lon: 121, n: "1" },
    ]);

    // History comes back oldest first, as the labelled tracks recorded.
    const history = await trackHistory(pool, `${source}:a1`, (now - 60) * 1000);
    expect(history.map((t) => t.lon)).toEqual([120, 120.1]);
    expect(history[1]!.fieldLabels).toEqual({ callsign: "CUI" });
    expect(await trackHistory(pool, `${source}:a1`, (now - 15) * 1000)).toHaveLength(1);
  });

  it("replays the picture as it stood at a past time", async () => {
    const t0 = Math.floor(Date.now() / 1000) - 1_800;
    await recordTracks(pool, [track("r1", t0, 120), track("r2", t0, 121)]);
    await recordTracks(pool, [track("r1", t0 + 30, 120.2)]);
    await recordTracks(pool, [track("r1", t0 + 400, 120.9)]);
    const at = async (s: number) =>
      (await pictureAt(pool, s * 1000))
        .filter((t) => t.source === source && t.id.startsWith("r"))
        .map((t) => `${t.id}@${t.lon}`)
        .sort();
    expect(await at(t0 - 1)).toEqual([]);
    expect(await at(t0 + 10)).toEqual([`r1@120`, `r2@121`]);
    expect(await at(t0 + 60)).toEqual([`r1@120.2`, `r2@121`]);
    // r2 stopped reporting more than three minutes before, and r1 had gone quiet too.
    expect(await at(t0 + 300)).toEqual([]);
    expect(await at(t0 + 401)).toEqual([`r1@120.9`]);
    const span = await historySpan(pool);
    expect(span!.from).toBeLessThanOrEqual(t0 * 1000);
    expect(span!.to).toBeGreaterThanOrEqual((t0 + 400) * 1000);
  });

  it("drops old reports and tracks", async () => {
    const old = Math.floor(Date.now() / 1000) - 3 * 86_400;
    await recordTracks(pool, [track("old", old, 119)]);
    expect(await pruneTrackHistory(pool, Date.now() - 86_400_000)).toBeGreaterThanOrEqual(1);
    const { rows } = await pool.query("SELECT 1 FROM tracks WHERE track_number = $1", [`${source}:old`]);
    expect(rows).toHaveLength(0);
  });

  it("hands out a period's reports and takes reports carried in without moving a track back", async () => {
    const now = Math.floor(Date.now() / 1000);
    await recordTracks(pool, [track("c3", now - 5, 122)]);
    // An older report of c3 and a new track arrive in a bundle, twice.
    const carried = [track("c3", now - 300, 119), track("d4", now - 300, 118)];
    expect(await importTrackReports(pool, carried)).toBe(2);
    expect(await importTrackReports(pool, carried)).toBe(0);
    const { rows } = await pool.query<{ track_number: string; lon: number }>(
      `SELECT track_number, ST_X(position) AS lon FROM tracks WHERE track_number = ANY($1) ORDER BY track_number`,
      [[`${source}:c3`, `${source}:d4`]],
    );
    expect(rows).toEqual([
      { track_number: `${source}:c3`, lon: 122 },
      { track_number: `${source}:d4`, lon: 118 },
    ]);
    expect((await trackHistory(pool, `${source}:c3`, (now - 600) * 1000)).map((t) => t.lon)).toEqual([119, 122]);

    const period = await reportsBetween(pool, (now - 301) * 1000, (now - 299) * 1000);
    expect(period.reports.filter((t) => t.source === source).map((t) => t.id).sort()).toEqual(["c3", "d4"]);
    const capped = await reportsBetween(pool, (now - 400) * 1000, now * 1000, 1);
    expect(capped.reports).toHaveLength(1);
    expect(capped.truncated).toBe(true);
  });
});
