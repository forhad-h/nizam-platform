import { createTestIssuer } from "@nizam/auth/testing";
import { SyntheticSource, TrackPoller } from "@nizam/feeds";
import { afterEach, describe, expect, it } from "vitest";
import { buildApi, type TracksPayload } from "./app";
import { loadConfig } from "./config";

const bbox = { minLat: 22, minLon: 119, maxLat: 26, maxLon: 122 };

describe("api", async () => {
  const issuer = await createTestIssuer();
  const auth = async (opts?: Parameters<typeof issuer.token>[0]) => ({ authorization: `Bearer ${await issuer.token(opts)}` });
  const cleanups: Array<() => Promise<void> | void> = [];
  afterEach(async () => {
    for (const c of cleanups.splice(0)) await c();
  });

  async function setup() {
    const poller = new TrackPoller({ source: new SyntheticSource(5, 1, () => 1_000), bbox, intervalMs: 60_000 });
    const app = await buildApi({ poller, bbox, corsOrigins: ["http://localhost:3000"], verifier: issuer.verifier("nizam-api") });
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
    const res = await fetch(`${address}/api/tracks/stream`, { headers: await auth({ ttlSec: 1 }) });
    const text = await res.text(); // resolves once the server ends the stream
    expect(text).toMatch(/^event: tracks\n/);
    expect(text.trimEnd().endsWith("event: expired\ndata: {}")).toBe(true);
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
