#!/usr/bin/env node
// Failure drills (Plan 18): with the local stack running (`pnpm services:up`,
// the API and the map server), takes each dependency down in turn and checks
// what operators get, then that everything recovers once it is back.
//
//   pnpm drill            all drills
//   pnpm drill db cerbos  only these
//
// Practice realm only: signs in as the practice operator amira. Never point it
// at a real deployment, because it stops and starts the Docker services.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { signIn } from "./signin.mjs";

const require = createRequire(new URL("../../apps/collab/package.json", import.meta.url));
const { HocuspocusProvider } = require("@hocuspocus/provider");
const Y = require("yjs");

const API = process.env.NIZAM_API_URL ?? "http://localhost:4000";
const COLLAB = process.env.NIZAM_COLLAB_URL ?? "ws://localhost:1234";
const COLLAB_HTTP = COLLAB.replace(/^ws/, "http");

const compose = (...args) => execFileSync("docker", ["compose", ...args], { stdio: "pipe" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, token) {
  try {
    const res = await fetch(url, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(10_000) });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  } catch (err) {
    return { status: 0, body: { error: err.cause?.code ?? err.message } };
  }
}

/** Opens a map on the map server and says whether it synced, was refused, or neither within the time. */
function openMap(token, name = "map-default", timeoutMs = 8_000) {
  return new Promise((resolve) => {
    const provider = new HocuspocusProvider({
      url: COLLAB,
      name,
      document: new Y.Doc(),
      token,
      onSynced: () => done("synced"),
      onAuthenticationFailed: ({ reason }) => done(`refused: ${reason}`),
    });
    const timer = setTimeout(() => done("no answer"), timeoutMs);
    function done(outcome) {
      clearTimeout(timer);
      provider.destroy();
      resolve(outcome);
    }
  });
}

async function snapshot(token) {
  const [ready, rooms, tracks, coas, audit, collabReady] = await Promise.all([
    get(`${API}/health/ready`),
    get(`${API}/api/rooms`, token),
    get(`${API}/api/tracks`, token),
    get(`${API}/api/rooms/default/coas`, token),
    get(`${API}/api/audit?limit=1`, token),
    get(`${COLLAB_HTTP}/health/ready`),
  ]);
  return {
    "api ready": ready.status === 200 ? "ready" : `${ready.status} ${Object.entries(ready.body.dependencies ?? {}).filter(([, v]) => v !== "ok").map(([k]) => k).join(",") || ready.body.error}`,
    rooms: rooms.status === 200 ? "200" : `${rooms.status} ${rooms.body.error}`,
    aircraft: tracks.status === 200 ? "200" : `${tracks.status} ${tracks.body.error}`,
    "saved plans": coas.status === 200 ? "200" : `${coas.status} ${coas.body.error}`,
    "audit log": audit.status === 200 ? "200" : `${audit.status} ${audit.body.error}`,
    "map server ready": collabReady.status === 200 ? "ready" : `${collabReady.status}`,
    "open a map": await openMap(token),
  };
}

const allHealthy = (s) => Object.values(s).every((v) => v === "200" || v === "ready" || v === "synced");

const DRILLS = {
  db: "Postgres (saved maps, plans, history, audit log)",
  cerbos: "Cerbos (access rules)",
  keycloak: "Keycloak (sign-in)",
};

const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(DRILLS);
const token = await signIn("amira", "nizam-demo");
const before = await snapshot(token);
console.log("before:", before);
if (!allHealthy(before)) {
  console.error("Start the stack first: pnpm services:up, then the API and the map server.");
  process.exit(2);
}

let failed = false;
for (const service of wanted) {
  if (!DRILLS[service]) throw new Error(`unknown drill "${service}" (one of ${Object.keys(DRILLS).join(", ")})`);
  console.log(`\n=== ${DRILLS[service]} down`);
  compose("stop", service);
  await sleep(2_000);
  console.log(await snapshot(token));
  compose("up", "-d", "--wait", service);
  let after;
  for (let i = 0; i < 15; i++) {
    after = await snapshot(token);
    if (allHealthy(after)) break;
    await sleep(2_000);
  }
  console.log("back:", after);
  if (!allHealthy(after)) {
    failed = true;
    console.error(`!! not recovered after ${service} came back`);
  }
}
const chain = await get(`${API}/api/audit/verify`, token);
console.log("\naudit chain after the drills:", chain.body);
if (!chain.body.ok) failed = true;
process.exit(failed ? 1 : 0);
