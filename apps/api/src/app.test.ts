import { createTestIssuer } from "@nizam/auth/testing";
import type { Authorizer } from "@nizam/authz";
import { createStaticAuthorizer, createUnavailableAuthorizer } from "@nizam/authz/testing";
import { addCoa, coaDigest, dominates, isLevel, listCoas, regionOf, type Alert, type Annotation, type Anomaly, type Track } from "@nizam/core";
import { CoaConflict, type AuditCheck, type AuditEntry, type AuditRow, type CoaDecision } from "@nizam/db";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateSigningKeyPair } from "bayt-al-hikma/signing";
import * as Y from "yjs";
import { FeedPoller, SyntheticQuakeSource, SyntheticSource, TrackPoller } from "@nizam/feeds";
import { afterEach, describe, expect, it } from "vitest";
import { buildApi, type HistoryPayload, type QuakesPayload, type RoomEntry, type TracksPayload } from "./app";
import { loadConfig } from "./config";
import { GeofenceWatcher } from "./geofences";

const bbox = { minLat: 22, minLon: 119, maxLat: 26, maxLon: 122 };

describe("api", async () => {
  const issuer = await createTestIssuer();
  const auth = async (opts?: Parameters<typeof issuer.token>[0]) => ({ authorization: `Bearer ${await issuer.token(opts)}` });
  const cleanups: Array<() => Promise<void> | void> = [];
  afterEach(async () => {
    for (const c of cleanups.splice(0)) await c();
  });

  async function setup(authorizer: Authorizer = createStaticAuthorizer(), aircraft = 5) {
    const poller = new TrackPoller({ source: new SyntheticSource(aircraft, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const app = await buildApi({ poller, bbox, corsOrigins: ["http://localhost:3000"], verifier: issuer.verifier("nizam-api"), authorizer });
    cleanups.push(() => poller.stop(), () => app.close());
    return { poller, app };
  }

  it("serves health, config and the latest snapshot", async () => {
    const { poller, app } = await setup();
    const headers = await auth();
    expect((await app.inject({ url: "/api/tracks", headers })).json()).toMatchObject({ snapshot: null, status: { state: "starting" } });

    poller.start();
    await new Promise((r) => setTimeout(r, 10));
    const body = (await app.inject({ url: "/api/tracks", headers })).json() as TracksPayload;
    expect(body.status.state).toBe("ok");
    expect(body.snapshot?.tracks).toHaveLength(5);

    expect((await app.inject({ url: "/api/config", headers })).json()).toEqual({ bbox, source: "synthetic" });
    expect((await app.inject({ url: "/api/me", headers })).json()).toEqual({
      sub: "user-amira",
      username: "amira",
      name: "Amira Haddad",
      roles: ["operator"],
      clearance: "SECRET",
      regions: ["*"],
      needToKnow: ["air", "maritime"],
      // No audit log in this setup, so nothing to offer.
      mayReadAudit: false,
    });
    expect((await app.inject("/health")).json()).toEqual({ status: "ok", feed: "ok" });
  });

  it("turns away requests without a valid operator token", async () => {
    const { app } = await setup();
    const missing = await app.inject("/api/tracks");
    expect(missing.statusCode).toBe(401);
    expect(missing.headers["www-authenticate"]).toBe('Bearer realm="nizam"');

    for (const headers of [
      await auth({ ttlSec: -30 }),
      await auth({ audience: "nizam-collab" }),
      { authorization: "Bearer not-a-jwt" },
      { authorization: `Bearer ${await (await createTestIssuer("http://evil.test/realms/nizam")).token()}` },
    ]) {
      for (const url of ["/api/tracks", "/api/config", "/api/tracks/stream", "/api/me"]) {
        const res = await app.inject({ url, headers });
        expect(res.statusCode, url).toBe(401);
        expect(res.headers["www-authenticate"]).toContain('error="invalid_token"');
      }
    }

    // A browser can still learn it needs to sign in: the 401 carries CORS headers.
    const cross = await app.inject({ url: "/api/tracks", headers: { origin: "http://localhost:3000" } });
    expect(cross.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
  });

  it("streams snapshots over Server-Sent Events", async () => {
    const { poller, app } = await setup();
    poller.start();
    await new Promise((r) => setTimeout(r, 10));
    const address = await app.listen({ port: 0, host: "127.0.0.1" });

    const controller = new AbortController();
    cleanups.unshift(() => controller.abort());
    const res = await fetch(`${address}/api/tracks/stream`, {
      headers: { origin: "http://localhost:3000", ...(await auth()) },
      signal: controller.signal,
    });
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");

    const reader = res.body!.getReader();
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value);
    expect(text).toMatch(/^event: tracks\ndata: /);
    const data = JSON.parse(text.split("data: ")[1]!.trim()) as TracksPayload;
    expect(data.snapshot?.tracks).toHaveLength(5);
  });

  it("ends the stream when the operator's token expires", async () => {
    const { poller, app } = await setup();
    poller.start();
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    // Token times are whole seconds, so a 1 s token can be already expired when the request lands; 3 s leaves at least 2.
    const res = await fetch(`${address}/api/tracks/stream`, { headers: await auth({ ttlSec: 3 }) });
    const text = await res.text(); // resolves once the server ends the stream
    expect(text).toMatch(/^event: tracks\n/);
    expect(text.trimEnd().endsWith("event: expired\ndata: {}")).toBe(true);
  });
});

describe("api authorization", async () => {
  const issuer = await createTestIssuer();
  const cleanups: Array<() => Promise<void> | void> = [];
  afterEach(async () => {
    for (const c of cleanups.splice(0)) await c();
  });
  const as = async (opts?: Parameters<typeof issuer.token>[0]) => ({ authorization: `Bearer ${await issuer.token(opts)}` });

  async function setup(authorizer: Authorizer = createStaticAuthorizer()) {
    // 40 aircraft orbiting the middle of the box, so both sectors have traffic.
    const poller = new TrackPoller({ source: new SyntheticSource(40, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const app = await buildApi({ poller, bbox, verifier: issuer.verifier("nizam-api"), authorizer });
    cleanups.push(() => poller.stop(), () => app.close());
    poller.start();
    await new Promise((r) => setTimeout(r, 10));
    return { poller, app };
  }

  it("shows each operator only the tracks in regions they cover", async () => {
    const { app } = await setup();
    const tracks = async (regions: string[]) =>
      ((await app.inject({ url: "/api/tracks", headers: await as({ regions }) })).json() as TracksPayload).snapshot!.tracks;
    const all = await tracks(["*"]);
    const north = await tracks(["strait-north"]);
    const south = await tracks(["strait-south"]);
    expect(all).toHaveLength(40);
    expect(north.length).toBeGreaterThan(0);
    expect(south.length).toBeGreaterThan(0);
    expect(north.length + south.length).toBe(40);
    expect(new Set(north.map((t) => regionOf(t.lat, t.lon)))).toEqual(new Set(["strait-north"]));
    expect(new Set(south.map((t) => regionOf(t.lat, t.lon)))).toEqual(new Set(["strait-south"]));
    expect(await tracks([])).toEqual([]);
  });

  it("filters the live stream the same way", async () => {
    const { app } = await setup();
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const controller = new AbortController();
    cleanups.unshift(() => controller.abort());
    const res = await fetch(`${address}/api/tracks/stream`, { headers: await as({ regions: ["strait-north"] }), signal: controller.signal });
    const text = new TextDecoder().decode((await res.body!.getReader().read()).value);
    const data = JSON.parse(text.split("data: ")[1]!.trim()) as TracksPayload;
    expect(data.scope).toEqual(["strait-north:air", "strait-north:maritime", "strait-north:public"]);
    expect(data.snapshot!.tracks.length).toBeGreaterThan(0);
    expect(data.snapshot!.tracks.every((t) => regionOf(t.lat, t.lon) === "strait-north")).toBe(true);
  });

  it("never sends tracks or fields above the operator's clearance", async () => {
    const { app } = await setup();
    const get = async (clearance: string) => (await app.inject({ url: "/api/tracks", headers: await as({ clearance }) })).json() as TracksPayload;

    // Every fourth synthetic aircraft is SECRET, and callsigns are CUI.
    const secret = await get("SECRET");
    expect(secret.snapshot!.tracks).toHaveLength(40);
    expect(secret.classification).toBe("SECRET");
    expect(secret.snapshot!.tracks.every((t) => t.callsign !== null && !t.redacted && !t.fieldLabels)).toBe(true);

    const confidential = await get("CONFIDENTIAL");
    expect(confidential.snapshot!.tracks).toHaveLength(30);
    expect(confidential.classification).toBe("CUI");

    const unclassified = await get("UNCLASSIFIED");
    expect(unclassified.snapshot!.tracks).toHaveLength(30);
    expect(unclassified.classification).toBe("UNCLASSIFIED");
    for (const t of unclassified.snapshot!.tracks) {
      expect(t).toMatchObject({ callsign: null, country: null, redacted: ["callsign", "country"], classification: "UNCLASSIFIED" });
    }
    // A clearance the policies don't know sees nothing.
    expect((await get("COSMIC")).snapshot!.tracks).toEqual([]);
  });

  it("lists the classified layers of a room the operator may open", async () => {
    const { app } = await setup(
      createStaticAuthorizer({
        room: (user, room) => {
          const read = isLevel(user.clearance) && dominates(user.clearance, room.classification);
          return { read, draw: read, admin: false };
        },
      }),
    );
    const layers = async (room: string, clearance: string) =>
      ((await app.inject({ url: `/api/rooms/${room}`, headers: await as({ clearance }) })).json() as { layers?: Array<{ level: string; document: string }> })
        .layers;
    expect(await layers("default", "SECRET")).toEqual([
      { level: "CUI", document: "map-default.cui", access: { read: true, draw: true, admin: false } },
      { level: "CONFIDENTIAL", document: "map-default.confidential", access: { read: true, draw: true, admin: false } },
      { level: "SECRET", document: "map-default.secret", access: { read: true, draw: true, admin: false } },
    ]);
    expect(await layers("default", "UNCLASSIFIED")).toEqual([]);
    expect((await layers("sentinel", "SECRET"))!.map((l) => l.level)).toEqual(["SECRET"]);
    // Can't open the room: no layers either.
    expect(await layers("sentinel", "CUI")).toBeUndefined();
  });

  it("serves earthquakes and aircraft history filtered like the live picture", async () => {
    const quakes = new FeedPoller({ source: new SyntheticQuakeSource(() => 1_000_000_000), bbox, intervalMs: 60_000 });
    const poller = new TrackPoller({ source: new SyntheticSource(4, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const recorded: Track[] = [
      { ...(await new SyntheticSource(4, 1, () => 1_000).fetch(bbox)).tracks[0]!, lastContact: 1 },
      { ...(await new SyntheticSource(4, 1, () => 2_000).fetch(bbox)).tracks[0]!, lastContact: 2 },
    ];
    const asked: Array<[string, number]> = [];
    const app = await buildApi({
      poller,
      quakes,
      bbox,
      verifier: issuer.verifier("nizam-api"),
      authorizer: createStaticAuthorizer(),
      history: async (n, since) => {
        asked.push([n, since]);
        return recorded;
      },
    });
    cleanups.push(() => poller.stop(), () => quakes.stop(), () => app.close());
    quakes.start();
    await new Promise((r) => setTimeout(r, 10));

    const all = (await app.inject({ url: "/api/quakes", headers: await as() })).json() as QuakesPayload;
    expect(all.snapshot!.quakes).toHaveLength(4);
    expect(all.classification).toBe("UNCLASSIFIED");
    const north = (await app.inject({ url: "/api/quakes", headers: await as({ regions: ["strait-north"] }) })).json() as QuakesPayload;
    expect(north.snapshot!.quakes.length).toBeGreaterThan(0);
    expect(north.snapshot!.quakes.every((q) => regionOf(q.lat, q.lon) === "strait-north")).toBe(true);

    const history = (await app.inject({ url: "/api/tracks/synthetic/syn00000/history?minutes=10", headers: await as() })).json() as HistoryPayload;
    expect(asked[0]![0]).toBe("synthetic:syn00000");
    expect(Date.now() - asked[0]![1]).toBeGreaterThanOrEqual(10 * 60_000 - 1_000);
    expect(history.points.map((p) => p.time)).toEqual([1, 2]);
    // The guide labels synthetic callsigns CUI, so the history is marked CUI for a SECRET operator...
    expect(history.classification).toBe("CUI");
    // ...and redacted the same way as the live picture for an UNCLASSIFIED one.
    const low = (await app.inject({ url: "/api/tracks/synthetic/syn00000/history", headers: await as({ clearance: "UNCLASSIFIED" }) })).json() as HistoryPayload;
    expect(low).toMatchObject({ classification: "UNCLASSIFIED", points: [{ time: 1 }, { time: 2 }] });
    const blind = (await app.inject({ url: "/api/tracks/synthetic/syn00000/history", headers: await as({ regions: [] }) })).json() as HistoryPayload;
    expect(blind.points).toEqual([]);
    expect((await app.inject({ url: "/api/tracks/synthetic/bad%20id/history", headers: await as() })).statusCode).toBe(400);
  });

  it("says so when earthquakes and history are switched off", async () => {
    const { app } = await setup();
    expect((await app.inject({ url: "/api/quakes", headers: await as() })).statusCode).toBe(404);
    expect((await app.inject({ url: "/api/tracks/synthetic/syn00000/history", headers: await as() })).statusCode).toBe(404);
  });

  it("sends each operator only the geofence alerts on maps and tracks they may see", async () => {
    const watcher = new GeofenceWatcher();
    const poller = new TrackPoller({ source: new SyntheticSource(4, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const app = await buildApi({
      poller,
      bbox,
      alerts: watcher,
      verifier: issuer.verifier("nizam-api"),
      // May read a map when cleared for it.
      authorizer: createStaticAuthorizer({
        room: (user, room) => {
          const read = isLevel(user.clearance) && dominates(user.clearance, room.classification);
          return { read, draw: read, admin: false };
        },
      }),
    });
    cleanups.push(() => poller.stop(), () => app.close());
    const square = { type: "Polygon" as const, coordinates: [[[119, 22], [122, 22], [122, 26], [119, 26], [119, 22]]] as Array<Array<[number, number]>> };
    watcher.setGeofences([
      { document: "map-default", id: "open", label: "Open box", severity: "warning", classification: "UNCLASSIFIED", polygon: square, updatedAt: 1 },
      { document: "map-default.secret", id: "hidden", label: "Hidden box", severity: "critical", classification: "SECRET", polygon: square, updatedAt: 1 },
    ]);
    const tracks = (await new SyntheticSource(4, 1, () => 1_000).fetch(bbox)).tracks; // syn00003 is SECRET
    watcher.evaluate(tracks);

    const alertsFor = async (clearance: string) =>
      ((await app.inject({ url: "/api/alerts", headers: await as({ clearance }) })).json() as { alerts: Alert[] }).alerts;
    const secret = await alertsFor("SECRET");
    expect(secret).toHaveLength(8);
    const low = await alertsFor("UNCLASSIFIED");
    // Not the SECRET map's alerts, nor the SECRET aircraft's; callsigns withheld.
    expect(low.map((a) => a.geofence.id).every((id) => id === "open")).toBe(true);
    expect(low.map((a) => a.track.id).sort()).toEqual(["syn00000", "syn00001", "syn00002"]);
    expect(low.every((a) => a.track.callsign === null && a.classification === "UNCLASSIFIED")).toBe(true);
  });

  it("sends each operator only the anomalies on tracks they may see", async () => {
    const tracks = (await new SyntheticSource(4, 1, () => 1_000).fetch(bbox)).tracks; // syn00003 is SECRET
    const anomaly = (kind: Anomaly["kind"], track: Track | null): Anomaly => ({
      id: `${kind}-${track?.id ?? "feed"}`,
      time: 1_000,
      kind,
      severity: kind === "went_dark" ? "critical" : "warning",
      detail: "test",
      track,
      source: "synthetic",
      classification: track?.classification ?? "UNCLASSIFIED",
    });
    const recent = [anomaly("feed_silent", null), ...tracks.map((t) => anomaly("went_dark", { ...t, classification: t.id === "syn00003" ? "SECRET" : "UNCLASSIFIED" }))];
    const poller = new TrackPoller({ source: new SyntheticSource(4, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const app = await buildApi({
      poller,
      bbox,
      anomalies: { recent: () => recent, subscribe: () => () => undefined },
      verifier: issuer.verifier("nizam-api"),
      authorizer: createStaticAuthorizer({}),
    });
    cleanups.push(() => poller.stop(), () => app.close());
    const anomaliesFor = async (clearance: string) =>
      ((await app.inject({ url: "/api/anomalies", headers: await as({ clearance }) })).json() as { anomalies: Anomaly[] }).anomalies;
    expect((await anomaliesFor("SECRET")).map((a) => a.id)).toEqual(recent.map((a) => a.id));
    const low = await anomaliesFor("UNCLASSIFIED");
    expect(low.map((a) => a.id)).toEqual(["feed_silent-feed", "went_dark-syn00000", "went_dark-syn00001", "went_dark-syn00002"]);
    expect(low.every((a) => a.track === null || a.track.callsign === null)).toBe(true);
  });

  it("audits every request and lets only those the policies allow read the log", async () => {
    const recorded: AuditEntry[] = [];
    const poller = new TrackPoller({ source: new SyntheticSource(4, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const app = await buildApi({
      poller,
      bbox,
      verifier: issuer.verifier("nizam-api"),
      authorizer: createStaticAuthorizer(),
      history: async () => [],
      audit: {
        record: (e) => recorded.push(e),
        recent: async () => recorded.map((e, i) => ({ seq: i + 1, at: 0, detail: null, prevHash: null, hash: `h${i}`, ...e }) as AuditRow).reverse(),
        verify: async () => ({ ok: true, count: recorded.length }),
      },
    });
    cleanups.push(() => poller.stop(), () => app.close());
    const supervisor = await as({ username: "amira", roles: ["operator", "supervisor"] });
    const viewer = await as({ username: "dana", roles: ["viewer"] });

    // The web app offers the audit screen only to those who may read it.
    const offered = async (headers: Record<string, string>) => ((await app.inject({ url: "/api/me", headers })).json() as { mayReadAudit: boolean }).mayReadAudit;
    expect([await offered(supervisor), await offered(viewer)]).toEqual([true, false]);
    recorded.length = 0;

    await app.inject({ url: "/api/tracks/opensky/abc123/history", headers: viewer });
    await app.inject({ url: "/api/tracks" });
    expect((await app.inject({ url: "/api/audit", headers: viewer })).statusCode).toBe(403);
    const log = (await app.inject({ url: "/api/audit", headers: supervisor })).json() as { entries: AuditRow[] };
    expect((await app.inject({ url: "/api/audit/verify", headers: supervisor })).json()).toEqual({ ok: true, count: 4 });

    expect(recorded.slice(0, 3).map((e) => [e.actor, e.action, e.resource, e.outcome])).toEqual([
      ["dana", "GET /api/tracks/:source/:id/history", "opensky:abc123", "allowed"],
      ["anonymous", "GET /api/tracks", "/api/tracks", "denied"],
      ["dana", "GET /api/audit", "/api/audit", "denied"],
    ]);
    // The supervisor's read is recorded after it is answered, so the answer holds what came before.
    expect(log.entries.map((e) => e.actor)).toEqual(["dana", "anonymous", "dana"]);
    expect(recorded[3]).toMatchObject({ actor: "amira", action: "GET /api/audit", outcome: "allowed" });
  });

  it("replays the recorded picture filtered and redacted like the live one", async () => {
    const recorded = (await new SyntheticSource(4, 1, () => 1_000).fetch(bbox)).tracks; // syn00003 is SECRET
    const asked: number[] = [];
    const poller = new TrackPoller({ source: new SyntheticSource(4, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const app = await buildApi({
      poller,
      bbox,
      verifier: issuer.verifier("nizam-api"),
      authorizer: createStaticAuthorizer(),
      replay: {
        pictureAt: async (at) => {
          asked.push(at);
          return recorded;
        },
        span: async () => ({ from: 1_000, to: 9_000 }),
      },
    });
    cleanups.push(() => poller.stop(), () => app.close());
    const headers = await as({ clearance: "UNCLASSIFIED" });
    expect((await app.inject({ url: "/api/replay", headers })).json()).toEqual({ span: { from: 1_000, to: 9_000 } });
    expect((await app.inject({ url: "/api/replay/picture?at=nope", headers })).statusCode).toBe(400);
    const body = (await app.inject({ url: "/api/replay/picture?at=5000", headers })).json() as TracksPayload & { at: number };
    expect(asked).toEqual([5_000]);
    expect(body.at).toBe(5_000);
    expect(body.snapshot!.tracks.map((t) => t.id).sort()).toEqual(["syn00000", "syn00001", "syn00002"]);
    expect(body.snapshot!.tracks.every((t) => t.callsign === null)).toBe(true);
    expect(body.classification).toBe("UNCLASSIFIED");
  });

  it("lets drawers submit plans and other supervisors decide on them, once", async () => {
    const doc = new Y.Doc();
    const coa = addCoa(doc, { title: "Screen the strait", createdBy: "Bilal" });
    const decisions: CoaDecision[] = [];
    const latest = () => new Map(decisions.map((d) => [d.coaId, d]));
    const poller = new TrackPoller({ source: new SyntheticSource(1, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const app = await buildApi({
      poller,
      bbox,
      verifier: issuer.verifier("nizam-api"),
      authorizer: createStaticAuthorizer(),
      coas: {
        statuses: async () => latest(),
        history: async () => decisions,
        saved: async () => listCoas(doc),
        decide: async (d) => {
          const current = latest().get(d.coaId)?.status ?? "draft";
          if (current !== d.from) throw new CoaConflict(current);
          const made = { ...d, status: d.to, note: d.note ?? "", seq: decisions.length + 1, at: 1 };
          decisions.push(made);
          return made;
        },
      },
    });
    cleanups.push(() => poller.stop(), () => app.close());
    const bilal = await as({ sub: "user-bilal", username: "bilal", roles: ["operator"] });
    const amira = await as({ sub: "user-amira", username: "amira", roles: ["operator", "supervisor"] });
    const dana = await as({ sub: "user-dana", username: "dana", roles: ["viewer"] });
    const decide = (headers: Record<string, string>, from: string, to: string, id = coa.id) =>
      app.inject({ method: "POST", url: `/api/rooms/default/coas/${id}/decision`, headers, payload: { from, to } });

    expect((await decide(dana, "draft", "under_review")).statusCode).toBe(403);
    expect((await decide(bilal, "draft", "approved")).statusCode).toBe(400);
    expect((await decide(bilal, "draft", "under_review", "missing")).statusCode).toBe(409);
    expect((await decide(bilal, "draft", "under_review")).statusCode).toBe(200);
    expect((await decide(bilal, "under_review", "approved")).json()).toMatchObject({ error: "only a supervisor of this room may decide on plans" });
    expect((await decide(amira, "draft", "under_review")).json()).toMatchObject({ current: "under_review" });
    const approved = await decide(amira, "under_review", "approved");
    expect(approved.json()).toMatchObject({ status: "approved", actor: "amira", digest: await coaDigest(listCoas(doc)[0]!) });
    expect(approved.json()).not.toHaveProperty("content");
    const listed = (await app.inject({ url: "/api/rooms/default/coas", headers: dana })).json() as { decisions: Record<string, { status: string }> };
    expect(listed.decisions[coa.id]!.status).toBe("approved");
  });

  it("doesn't let a supervisor approve a plan they submitted", async () => {
    const doc = new Y.Doc();
    const coa = addCoa(doc, { title: "Mine", createdBy: "Amira" });
    const decisions: CoaDecision[] = [];
    const poller = new TrackPoller({ source: new SyntheticSource(1, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const app = await buildApi({
      poller,
      bbox,
      verifier: issuer.verifier("nizam-api"),
      authorizer: createStaticAuthorizer(),
      coas: {
        statuses: async () => new Map(decisions.map((d) => [d.coaId, d])),
        history: async () => decisions,
        saved: async () => listCoas(doc),
        decide: async (d) => {
          const made = { ...d, status: d.to, note: "", seq: 1, at: 1 };
          decisions.push(made);
          return made;
        },
      },
    });
    cleanups.push(() => poller.stop(), () => app.close());
    const amira = await as({ sub: "user-amira", username: "amira", roles: ["operator", "supervisor"] });
    const post = (to: string, from: string) => app.inject({ method: "POST", url: `/api/rooms/default/coas/${coa.id}/decision`, headers: amira, payload: { from, to } });
    expect((await post("under_review", "draft")).statusCode).toBe(200);
    expect((await post("approved", "under_review")).statusCode).toBe(403);
  });

  it("exports a signed bundle of a room for supervisors, and checks bundles carried in", async () => {
    const keys = await generateSigningKeyPair();
    const aircraft = (id: string, extra: Partial<Track> = {}): Track => ({
      id, source: "opensky", callsign: id.toUpperCase(), country: null, lon: 120.5, lat: 24.5, altitudeM: 9000, velocityMps: 200,
      headingDeg: 90, verticalRateMps: 0, onGround: false, lastContact: 1_000, ...extra,
    });
    const history = [aircraft("plain"), aircraft("cui", { fieldLabels: { callsign: "CUI" } })];
    const imported: Track[] = [];
    const stateOf = (label: string) => {
      const d = new Y.Doc();
      d.getMap("annotations").set(label, { label });
      return Y.encodeStateAsUpdate(d);
    };
    const poller = new TrackPoller({ source: new SyntheticSource(1, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const app = await buildApi({
      poller,
      bbox,
      verifier: issuer.verifier("nizam-api"),
      authorizer: createStaticAuthorizer({
        room: (user, room) => {
          const read = isLevel(user.clearance) && dominates(user.clearance, room.classification);
          return { read, draw: read, admin: read && user.roles.includes("supervisor") };
        },
      }),
      bundles: {
        origin: "north",
        ...keys,
        trusted: new Map([["north", keys.publicKey]]),
        load: async (doc) => (doc === "map-default" ? stateOf("open") : doc === "map-default.secret" ? stateOf("hidden") : null),
        reportsBetween: async () => ({ reports: history, truncated: false }),
        importReports: async (r) => {
          imported.push(...r);
          return r.length;
        },
      },
    });
    cleanups.push(() => poller.stop(), () => app.close());
    const supervisor = (clearance: string) => as({ clearance, roles: ["operator", "supervisor"] });

    expect((await app.inject({ url: "/api/rooms/default/bundle", headers: await as() })).statusCode).toBe(403);
    const low = await app.inject({ url: "/api/rooms/default/bundle", headers: await supervisor("UNCLASSIFIED") });
    expect(low.statusCode).toBe(200);
    expect(low.headers["content-disposition"]).toMatch(/nizam-default-UNCLASSIFIED-\d+\.json/);
    expect((low.json() as { documents: Array<{ name: string }> }).documents.map((d) => d.name)).toEqual(["map-default"]);
    const high = (await app.inject({ url: "/api/rooms/default/bundle", headers: await supervisor("SECRET") })).json() as Record<string, unknown> & {
      documents: Array<{ name: string }>;
      classification: string;
    };
    expect(high.documents.map((d) => d.name)).toEqual(["map-default", "map-default.secret"]);
    expect(high.classification).toBe("SECRET");

    const verify = async (payload: unknown, clearance = "SECRET") =>
      app.inject({ method: "POST", url: "/api/bundles/verify", headers: await as({ clearance }), payload: payload as Record<string, unknown> });
    const ok = await verify(high);
    expect(ok.json()).toMatchObject({ ok: true, signedBy: "north", room: "default", classification: "SECRET", documents: [{ name: "map-default" }, { name: "map-default.secret" }] });
    expect((await verify(high, "UNCLASSIFIED")).statusCode).toBe(403);
    const changed = await verify({ ...high, exportedBy: "someone else" });
    expect(changed.statusCode).toBe(422);
    expect(changed.json()).toMatchObject({ ok: false, reason: expect.stringContaining("changed after") });
    expect((await app.inject({ url: "/api/bundles/key", headers: await as() })).json()).toEqual({ origin: "north", publicKey: keys.publicKey });

    // With aircraft history: as the exporter may see it, marked with it.
    expect((await app.inject({ url: "/api/rooms/default/bundle?hours=99", headers: await supervisor("SECRET") })).statusCode).toBe(400);
    const lowHistory = (await app.inject({ url: "/api/rooms/default/bundle?hours=1", headers: await supervisor("UNCLASSIFIED") })).json() as Record<string, unknown> & {
      classification: string;
      tracks: { reports: Track[] };
    };
    expect(lowHistory.classification).toBe("UNCLASSIFIED");
    expect(lowHistory.tracks.reports.map((t) => t.callsign)).toEqual(["PLAIN", null]);
    const withHistory = (await app.inject({ url: "/api/rooms/default/bundle?hours=1", headers: await supervisor("SECRET") })).json() as Record<string, unknown>;
    expect((await verify(withHistory)).json()).toMatchObject({ ok: true, tracks: { count: 2, truncated: false } });
    const importAs = async (headers: Record<string, string>, payload: Record<string, unknown>) =>
      app.inject({ method: "POST", url: "/api/bundles/import-tracks?room=default", headers, payload });
    expect((await importAs(await as({ clearance: "SECRET" }), withHistory)).statusCode).toBe(403);
    expect((await importAs(await supervisor("SECRET"), { ...withHistory, exportedBy: "x" })).statusCode).toBe(422);
    expect((await importAs(await supervisor("SECRET"), withHistory)).json()).toEqual({ ok: true, added: 2, of: 2 });
    expect(imported.map((t) => t.id)).toEqual(["plain", "cui"]);
  });

  it("replays a room's map with only the layers the operator may open", async () => {
    const point = (id: string): Annotation => ({ id, kind: "point", coordinates: [[120, 24]], label: id, color: "#e6194b", createdBy: "Amira", createdAt: 1, updatedAt: 1 });
    const asked: Array<[string, number]> = [];
    const poller = new TrackPoller({ source: new SyntheticSource(1, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const app = await buildApi({
      poller,
      bbox,
      verifier: issuer.verifier("nizam-api"),
      authorizer: createStaticAuthorizer({
        room: (user, room) => {
          const read = isLevel(user.clearance) && dominates(user.clearance, room.classification);
          return { read, draw: read, admin: false };
        },
      }),
      replay: {
        pictureAt: async () => [],
        span: async () => null,
        mapAt: async (document, at) => {
          asked.push([document, at]);
          return document === "map-default" ? [point("open")] : document === "map-default.secret" ? [point("hidden")] : [];
        },
      },
    });
    cleanups.push(() => poller.stop(), () => app.close());
    const mapFor = async (clearance: string) =>
      (await app.inject({ url: "/api/replay/map?room=default&at=5000", headers: await as({ clearance }) })).json() as {
        annotations: Array<{ id: string; classification: string }>;
        classification: string;
      };
    const low = await mapFor("UNCLASSIFIED");
    expect(low.annotations.map((a) => a.id)).toEqual(["open"]);
    expect(asked.every(([doc, at]) => doc === "map-default" && at === 5_000)).toBe(true);
    const high = await mapFor("SECRET");
    expect(high.annotations.map((a) => `${a.id}:${a.classification}`).sort()).toEqual(["hidden:SECRET", "open:UNCLASSIFIED"]);
    expect(high.classification).toBe("SECRET");
  });

  it("puts on the replay timeline only the room's events this operator could have seen", async () => {
    const tracks = (await new SyntheticSource(4, 1, () => 1_000).fetch(bbox)).tracks; // syn00003 is SECRET
    const open = tracks.find((t) => t.id === "syn00000")!;
    const secret = { ...tracks.find((t) => t.id === "syn00003")!, classification: "SECRET" as const };
    const fence = (room: string) => ({ document: `map-${room}`, room, id: "f", label: "Box", classification: "UNCLASSIFIED" as const });
    const alert = (room: string, track: Track): Alert => ({ id: `${room}-${track.id}`, time: 2_000, severity: "warning", geofence: fence(room), track, classification: "UNCLASSIFIED" });
    const anomaly = (track: Track): Anomaly => ({ id: `n-${track.id}`, time: 3_000, kind: "went_dark", severity: "critical", detail: "stopped", track, source: "synthetic", classification: track.classification ?? "UNCLASSIFIED" });
    const poller = new TrackPoller({ source: new SyntheticSource(1, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const app = await buildApi({
      poller,
      bbox,
      verifier: issuer.verifier("nizam-api"),
      authorizer: createStaticAuthorizer(),
      replay: {
        pictureAt: async () => [],
        span: async () => null,
        events: async () => [
          { kind: "alert", at: 2_000, body: alert("default", open) },
          { kind: "alert", at: 2_100, body: alert("harbor", open) },
          { kind: "anomaly", at: 3_000, body: anomaly(open) },
          { kind: "anomaly", at: 3_100, body: anomaly(secret) },
        ],
      },
      coas: {
        statuses: async () => new Map(),
        history: async () => [],
        saved: async () => [],
        decide: async () => {
          throw new Error("unused");
        },
        between: async () => [
          { seq: 1, document: "map-default", coaId: "c", status: "approved", actor: "amira", actorId: "user-amira", at: 4_000, note: "", content: { title: "Screen" }, digest: "d" },
        ],
      },
    });
    cleanups.push(() => poller.stop(), () => app.close());
    const res = await app.inject({ url: "/api/replay/events?room=default&from=0&to=9000", headers: await as({ clearance: "UNCLASSIFIED", roles: ["viewer"] }) });
    const { events } = res.json() as { events: Array<{ at: number; kind: string; text: string }> };
    expect(events.map((e) => `${e.at} ${e.kind} ${e.text}`)).toEqual([
      "2000 alert SYN00000 entered Box",
      "3000 anomaly SYN00000: went dark (stopped)",
      '4000 decision amira approved "Screen"',
    ]);
    // Asked for a SECRET operator but capped at the room's level: the SECRET anomaly stays out, callsigns are withheld.
    const capped = (
      (await app.inject({ url: "/api/replay/events?room=default&from=0&to=9000&level=UNCLASSIFIED", headers: await as({ clearance: "SECRET" }) })).json() as {
        events: Array<{ kind: string; text: string; classification: string }>;
      }
    ).events;
    expect(capped.filter((e) => e.kind === "anomaly").map((e) => e.text)).toEqual(["SYN00000: went dark (stopped)"]);
    expect(capped.every((e) => e.classification === "UNCLASSIFIED")).toBe(true);
    expect((await app.inject({ url: "/api/replay/events?room=default&from=0&to=9000&level=COSMIC", headers: await as() })).statusCode).toBe(400);
  });

  it("lists the rooms an operator may open, with their rights", async () => {
    const { app } = await setup(
      createStaticAuthorizer({
        room: (user, room) => ({
          read: room.name !== "harbor",
          draw: user.roles.includes("operator"),
          admin: user.roles.includes("supervisor"),
        }),
      }),
    );
    const rooms = (await app.inject({ url: "/api/rooms", headers: await as({ roles: ["operator"] }) })).json() as { rooms: RoomEntry[] };
    expect(rooms.rooms.map((r) => [r.name, r.access])).toEqual([
      ["default", { read: true, draw: true, admin: false }],
      ["sentinel", { read: true, draw: true, admin: false }],
    ]);

    const one = await app.inject({ url: "/api/rooms/sentinel", headers: await as({ roles: ["viewer"] }) });
    expect(one.json()).toMatchObject({ name: "sentinel", classification: "CONFIDENTIAL", access: { read: true, draw: false, admin: false } });
    // An ad-hoc room is open and unclassified.
    expect((await app.inject({ url: "/api/rooms/ops-1", headers: await as() })).json()).toMatchObject({ classification: "UNCLASSIFIED" });
    // A room they may not open is not described.
    expect((await app.inject({ url: "/api/rooms/harbor", headers: await as() })).json()).toEqual({
      name: "harbor",
      access: { read: false, draw: false, admin: false },
    });
    expect((await app.inject({ url: "/api/rooms/Bad_Name", headers: await as() })).statusCode).toBe(400);
  });

  it("fails closed when the policies can't be asked", async () => {
    const { app } = await setup(createUnavailableAuthorizer());
    for (const url of ["/api/tracks", "/api/tracks/stream", "/api/rooms", "/api/rooms/default"]) {
      const res = await app.inject({ url, headers: await as() });
      expect(res.statusCode, url).toBe(503);
      expect(res.json()).toEqual({ error: "authorization service unavailable" });
    }
  });
});

describe("api when what it depends on is down (failure drills)", async () => {
  const issuer = await createTestIssuer();
  const cleanups: Array<() => Promise<void> | void> = [];
  afterEach(async () => {
    for (const c of cleanups.splice(0)) await c();
  });
  const refused = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" });

  it("says which dependency is down on /health/ready, and stays live on /health", async () => {
    const poller = new TrackPoller({ source: new SyntheticSource(3, 1, () => 1_000), bbox, intervalMs: 60_000 });
    let database = true;
    const app = await buildApi({
      poller,
      bbox,
      verifier: issuer.verifier("nizam-api"),
      authorizer: createStaticAuthorizer(),
      dependencies: { database: async () => database, authorization: async () => true, identity: async () => { throw new Error("timeout"); } },
    });
    cleanups.push(() => poller.stop(), () => app.close());
    const down = await app.inject("/health/ready");
    expect(down.statusCode).toBe(503);
    expect(down.json()).toMatchObject({ status: "not ready", dependencies: { database: "ok", authorization: "ok", identity: "down" } });
    database = false;
    expect((await app.inject("/health/ready")).json().dependencies.database).toBe("down");
    expect((await app.inject("/health")).statusCode).toBe(200);
  });

  it("answers 503 'database unavailable' when the database can't be reached, and recovers", async () => {
    const poller = new TrackPoller({ source: new SyntheticSource(3, 1, () => 1_000), bbox, intervalMs: 60_000 });
    let up = false;
    const app = await buildApi({
      poller,
      bbox,
      verifier: issuer.verifier("nizam-api"),
      authorizer: createStaticAuthorizer(),
      coas: {
        statuses: async () => {
          if (!up) throw refused;
          return new Map();
        },
        history: async () => [],
        decide: async () => { throw refused; },
        between: async () => [],
        saved: async () => [],
      },
    });
    cleanups.push(() => poller.stop(), () => app.close());
    const headers = { authorization: `Bearer ${await issuer.token()}` };
    const res = await app.inject({ url: "/api/rooms/default/coas", headers });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: "database unavailable" });
    // Other faults are still errors, not outages.
    up = true;
    expect((await app.inject({ url: "/api/rooms/default/coas", headers })).statusCode).toBe(200);
  });
});

describe("map tile packages served by the site", async () => {
  const issuer = await createTestIssuer();
  const dir = await mkdtemp(join(tmpdir(), "nizam-tiles-"));
  const bytes = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
  await writeFile(join(dir, "strait.pmtiles"), bytes);
  await writeFile(join(dir, "notes.txt"), "not a package");
  const audited: AuditEntry[] = [];

  async function setup(tilePackagesDir: string | null = dir) {
    const poller = new TrackPoller({ source: new SyntheticSource(1, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const app = await buildApi({
      poller,
      bbox,
      verifier: issuer.verifier("nizam-api"),
      authorizer: createStaticAuthorizer(),
      tilePackagesDir,
      audit: { record: (e) => audited.push(e), recent: async () => [], verify: async () => ({ ok: true, count: 0 }) as AuditCheck },
    });
    return app;
  }

  it("lists the packages to signed-in operators and serves them a range at a time", async () => {
    const app = await setup();
    const headers = { authorization: `Bearer ${await issuer.token()}` };
    expect((await app.inject({ url: "/api/tiles" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/tiles", headers })).json()).toMatchObject({ packages: [{ name: "strait.pmtiles", size: 1000 }] });

    const part = await app.inject({ url: "/api/tiles/strait.pmtiles", headers: { ...headers, range: "bytes=10-19" } });
    expect(part.statusCode).toBe(206);
    expect(part.headers["content-range"]).toBe("bytes 10-19/1000");
    expect(part.rawPayload.equals(bytes.subarray(10, 20))).toBe(true);
    const tail = await app.inject({ url: "/api/tiles/strait.pmtiles", headers: { ...headers, range: "bytes=-5" } });
    expect(tail.rawPayload.equals(bytes.subarray(995))).toBe(true);
    const whole = await app.inject({ url: "/api/tiles/strait.pmtiles", headers });
    expect(whole.statusCode).toBe(200);
    expect(whole.rawPayload.length).toBe(1000);
    expect((await app.inject({ url: "/api/tiles/strait.pmtiles", headers: { ...headers, range: "bytes=2000-" } })).statusCode).toBe(416);

    // Only package files in the folder, by name.
    for (const name of ["notes.txt", "..%2Fsecret.pmtiles", "missing.pmtiles"]) {
      expect((await app.inject({ url: `/api/tiles/${name}`, headers })).statusCode, name).toBe(404);
    }
    // Listing is audited; the tile reads that follow every pan are not.
    expect(audited.map((e) => e.action)).toContain("GET /api/tiles");
    expect(audited.some((e) => e.action === "GET /api/tiles/:name" && e.outcome === "allowed")).toBe(false);
    await app.close();
  });

  it("lists none when no folder is set", async () => {
    const app = await setup(null);
    expect((await app.inject({ url: "/api/tiles", headers: { authorization: `Bearer ${await issuer.token()}` } })).json()).toEqual({ packages: [] });
    await app.close();
  });
});

describe("loadConfig", () => {
  it("defaults to anonymous OpenSky over the Taiwan Strait", () => {
    const c = loadConfig({});
    expect(c.source.id).toBe("opensky");
    expect(c.bbox).toEqual(bbox);
    expect(c.pollIntervalMs).toBe(120_000);
  });

  it("polls faster with OpenSky credentials and supports the synthetic feed", () => {
    expect(loadConfig({ OPENSKY_CLIENT_ID: "a", OPENSKY_CLIENT_SECRET: "b" }).pollIntervalMs).toBe(30_000);
    expect(loadConfig({ TRACK_SOURCE: "synthetic", TRACK_BBOX: "0,0,1,1" }).source.id).toBe("synthetic");
    expect(() => loadConfig({ TRACK_SOURCE: "radar" })).toThrow();
    expect(() => loadConfig({ TRACK_POLL_INTERVAL_MS: "10" })).toThrow();
  });
});
