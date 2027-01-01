import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { solidPng, writePmtiles } from "../../apps/web/src/lib/testing/pmtiles-writer";

const roomUrl = () => `/?room=e2e-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function mapPoint(page: Page, fx: number, fy: number) {
  const box = (await page.getByTestId("map").boundingBox())!;
  return { x: box.x + box.width * fx, y: box.y + box.height * fy };
}

async function clickMap(page: Page, fx: number, fy: number) {
  const p = await mapPoint(page, fx, fy);
  await page.mouse.click(p.x, p.y);
}

/** Demo operators from infra/keycloak/nizam-realm.json. */
const PASSWORD = "nizam-demo";

/**
 * What each signed-in page logged: console errors, page errors, and failed or
 * refused requests, printed when a test fails so CI logs show why.
 */
const pageLogs = new Map<Page, string[]>();
function watch(page: Page, username: string) {
  const log: string[] = [];
  pageLogs.set(page, log);
  const at = () => new Date().toISOString().slice(11, 23);
  page.on("console", (m) => m.type() === "error" && log.push(`${at()} console: ${m.text()}`));
  page.on("pageerror", (e) => log.push(`${at()} page error: ${e.message}`));
  page.on("requestfailed", (r) => log.push(`${at()} request failed: ${r.method()} ${r.url()} ${r.failure()?.errorText ?? ""}`));
  page.on("response", (r) => {
    const api = /localhost:(4000|8080)/.test(r.url());
    if (r.status() >= 400 || api) log.push(`${at()} ${r.status()} ${r.request().method()} ${r.url().slice(0, 120)} (${Math.round(r.request().timing().responseEnd)} ms)`);
  });
  page.on("framenavigated", (f) => f === page.mainFrame() && log.push(`${at()} at ${f.url().slice(0, 120)}`));
  page.on("websocket", (ws) => {
    log.push(`${at()} websocket open ${ws.url()}`);
    ws.on("close", () => log.push(`${at()} websocket closed ${ws.url()}`));
    let sent = 0;
    let received = 0;
    ws.on("framesent", () => ++sent <= 2 && log.push(`${at()} websocket frame sent #${sent}`));
    ws.on("framereceived", () => ++received <= 2 && log.push(`${at()} websocket frame received #${received}`));
  });
  log.push(`${at()} signing in as ${username}`);
}

/**
 * A page in a fresh browser context (its own operator session), closed when
 * the test ends. Left open, every earlier test's map kept drawing in software
 * WebGL, starving later tests of CPU until a page took 20 s to join the map.
 */
const contexts: BrowserContext[] = [];
async function openPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  contexts.push(context);
  return context.newPage();
}

// eslint-disable-next-line no-empty-pattern -- Playwright needs the fixtures argument destructured
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    for (const [page, log] of pageLogs) {
      const text = await page
        .locator("body")
        .innerText({ timeout: 1_000 })
        .catch(() => "(page closed)");
      console.log(`--- ${page.url()}\n${log.join("\n")}\n--- on screen: ${text.slice(0, 400).replace(/\s+/g, " ")}`);
    }
  }
  pageLogs.clear();
  for (const context of contexts.splice(0)) await context.close();
});

/** Opens a room, signs in on Keycloak's page, and lands back in the same room. */
async function signIn(page: Page, url: string, username: string) {
  watch(page, username);
  await page.goto(url);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/realms\/nizam\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#kc-login").click();
  await page.waitForURL((u) => u.pathname === "/" && u.search === url.slice(1));
  pageLogs.get(page)?.push(`${new Date().toISOString().slice(11, 23)} signed in, back in the room`);
  // Then wait until the room is usable: the map joined live, or the operator told they may not open it.
  // Starting the map blocks the page for a few seconds in CI, where WebGL is drawn in software,
  // which used to eat most of the next check's time and fail one test's first attempt in most runs.
  await expect(page.getByTestId("collab-status").filter({ hasText: "Live" }).or(page.getByTestId("access-denied"))).toBeVisible({ timeout: 30_000 });
  pageLogs.get(page)?.push(`${new Date().toISOString().slice(11, 23)} room ready`);
}

/** Whether this device's copy of a map (IndexedDB, Plan 13) already holds `text`, so a reload will show it. */
async function keptOnDevice(page: Page, text: string): Promise<boolean> {
  return page.evaluate(async (needle) => {
    const bytes = new TextEncoder().encode(needle);
    const has = (u: Uint8Array) => {
      outer: for (let i = 0; i <= u.length - bytes.length; i++) {
        for (let j = 0; j < bytes.length; j++) if (u[i + j] !== bytes[j]) continue outer;
        return true;
      }
      return false;
    };
    const names = (await indexedDB.databases()).map((d) => d.name).filter((n): n is string => !!n && n.startsWith("nizam-map:"));
    for (const name of names) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      try {
        if (!db.objectStoreNames.contains("updates")) continue;
        const all = await new Promise<unknown[]>((resolve, reject) => {
          const r = db.transaction("updates").objectStore("updates").getAll();
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => reject(r.error);
        });
        if (all.some((v) => v instanceof Uint8Array && has(v))) return true;
      } finally {
        db.close();
      }
    }
    return false;
  }, text);
}

test("the map and the API are closed to anyone who hasn't signed in", async ({ page, request }) => {
  await page.goto(roomUrl());
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(page.getByTestId("map")).toHaveCount(0);

  for (const path of ["/api/tracks", "/api/config", "/api/tracks/stream"]) {
    expect((await request.get(`http://localhost:4000${path}`)).status(), path).toBe(401);
  }
});

test("two operators share presence, drawings and the air picture", async ({ browser }) => {
  const url = roomUrl();
  // Separate contexts = separate operators, each with their own Keycloak account.
  const alpha = await openPage(browser);
  const bravo = await openPage(browser);
  await Promise.all([signIn(alpha, url, "amira"), signIn(bravo, url, "bilal")]);

  await expect(alpha.getByTestId("signed-in-as")).toHaveText("Amira Haddad");
  await expect(bravo.getByTestId("signed-in-as")).toHaveText("Bilal Qureshi");
  for (const page of [alpha, bravo]) {
    await expect(page.getByTestId("collab-status")).toHaveText("Live");
    await expect(page.getByRole("heading", { name: "Operators (2)" })).toBeVisible();
  }
  // Each sees the other by their real name.
  await expect(alpha.getByTestId("operators")).toContainText("Bilal Qureshi");
  await expect(bravo.getByTestId("operators")).toContainText("Amira Haddad");

  // Alpha's cursor appears on Bravo's map, labelled with Alpha's name.
  const p = await mapPoint(alpha, 0.5, 0.5);
  await alpha.mouse.move(p.x, p.y);
  await alpha.mouse.move(p.x + 20, p.y + 10, { steps: 5 });
  await expect(bravo.locator(".peer-cursor-label", { hasText: "Amira Haddad" })).toBeVisible();

  // Alpha draws an area; Bravo sees it.
  await alpha.keyboard.press("g");
  await clickMap(alpha, 0.4, 0.4);
  await clickMap(alpha, 0.6, 0.4);
  await clickMap(alpha, 0.55, 0.65);
  await alpha.keyboard.press("Enter");
  await expect(bravo.getByRole("heading", { name: "Annotations (1)" })).toBeVisible();

  // Bravo drops a point; Alpha sees it.
  await bravo.keyboard.press("p");
  await clickMap(bravo, 0.3, 0.3);
  await expect(alpha.getByRole("heading", { name: "Annotations (2)" })).toBeVisible();

  // Alpha labels the area; the label reaches Bravo.
  await alpha.keyboard.press("Escape");
  await alpha.getByText("Untitled area").click();
  await alpha.getByLabel("Label").fill("Patrol box");
  await alpha.getByLabel("Label").press("Enter");
  await expect(bravo.getByTestId("annotations")).toContainText("Patrol box");

  // Bravo deletes the point; it disappears for Alpha.
  await bravo.keyboard.press("Escape");
  await bravo.getByText("Untitled point").click();
  await bravo.getByRole("button", { name: "Delete" }).click();
  await expect(alpha.getByRole("heading", { name: "Annotations (1)" })).toBeVisible();

  // The live air picture is on (the stream is authenticated with the operator's token).
  await expect(alpha.getByTestId("aircraft-count")).not.toHaveText("0");

  // A latecomer gets the persisted map, and sees who drew what.
  const charlie = await openPage(browser);
  await signIn(charlie, url, "chen");
  await expect(charlie.getByTestId("annotations")).toContainText("Patrol box");
  await expect(charlie.getByTestId("annotations")).toContainText("by Amira Haddad");

  // Signing out ends the session and leaves the map.
  await bravo.getByRole("button", { name: "Sign out" }).click();
  await expect(bravo.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(alpha.getByRole("heading", { name: "Operators (2)" })).toBeVisible();
});

test("each operator sees the map their role, clearance, region and need-to-know allow", async ({ browser }) => {
  const url = roomUrl();
  const supervisor = await openPage(browser);
  const viewer = await openPage(browser);
  const northern = await openPage(browser);
  await Promise.all([signIn(supervisor, url, "amira"), signIn(viewer, url, "dana"), signIn(northern, "/?room=harbor", "bilal")]);

  // Amira supervises: drawing tools and the supervision panel.
  await expect(supervisor.getByTestId("room-access")).toHaveText("Supervising");
  await expect(supervisor.getByTestId("profile")).toContainText("Supervisor · SECRET · All regions");
  await expect(supervisor.getByRole("toolbar", { name: "Drawing tools" })).toBeVisible();
  await expect(supervisor.getByTestId("supervision")).toBeVisible();
  await expect(supervisor.getByTestId("room-classification")).toHaveText("room UNCLASSIFIED");

  // Dana is a viewer: she follows the map but gets no tools, and keys do nothing.
  await expect(viewer.getByTestId("room-access")).toHaveText("Read only");
  await expect(viewer.getByRole("toolbar", { name: "Drawing tools" })).toHaveCount(0);
  await expect(viewer.getByTestId("supervision")).toHaveCount(0);
  await supervisor.keyboard.press("p");
  await clickMap(supervisor, 0.5, 0.5);
  await expect(viewer.getByRole("heading", { name: "Annotations (1)" })).toBeVisible();
  await viewer.keyboard.press("p");
  await clickMap(viewer, 0.3, 0.3);
  await viewer.getByText("Untitled point").click();
  await expect(viewer.getByTestId("not-editable")).toHaveText("Only Amira Haddad or a supervisor can change this.");
  await expect(supervisor.getByRole("heading", { name: "Annotations (1)" })).toBeVisible();
  // She covers every region and is read into air: she sees aircraft.
  await expect(viewer.getByTestId("aircraft-count")).not.toHaveText("0");
  await expect(viewer.getByTestId("classification")).toHaveText("UNCLASSIFIED");

  // Bilal (CONFIDENTIAL, northern region, air only) can't open the SECRET southern maritime room...
  await expect(northern.getByTestId("access-denied")).toBeVisible();
  await expect(northern.getByTestId("map")).toHaveCount(0);
  await expect(northern.getByTestId("allowed-rooms")).toContainText("Sentinel (northern air watch)");
  await expect(northern.getByTestId("allowed-rooms")).not.toContainText("Harbor");
  // ...but can draw in the CONFIDENTIAL northern room, seeing only northern aircraft.
  await northern.getByRole("link", { name: "Sentinel (northern air watch)" }).click();
  await expect(northern.getByTestId("classification")).toHaveText("CONFIDENTIAL");
  await expect(northern.getByTestId("room-access")).toHaveText("Drawing");
  await expect(northern.getByTestId("air-scope")).toHaveText("Strait north");
  await expect(northern.getByTestId("supervision")).toHaveCount(0);

  // The API filters the same way: Bilal's tracks are all north of 24°N.
  const token = await northern.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    return key ? (JSON.parse(sessionStorage.getItem(key)!) as { access_token: string }).access_token : null;
  });
  expect(token).not.toBeNull();
  const res = await northern.request.get("http://localhost:4000/api/tracks", { headers: { authorization: `Bearer ${token}` } });
  const body = (await res.json()) as { snapshot: { tracks: Array<{ lat: number }> } | null; scope: string[] };
  expect(body.scope).toEqual(["strait-north:air", "strait-north:public"]);
  expect(body.snapshot?.tracks.every((t) => t.lat >= 24)).toBe(true);
});

/** The operator's access token, for asking the API directly. */
async function tokenOf(page: Page): Promise<string> {
  const token = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    return key ? (JSON.parse(sessionStorage.getItem(key)!) as { access_token: string }).access_token : null;
  });
  expect(token).not.toBeNull();
  return token!;
}

test("labelled drawings and aircraft reach only operators cleared for them", async ({ browser }) => {
  const url = roomUrl();
  const secret = await openPage(browser);
  const confidential = await openPage(browser);
  const unclassified = await openPage(browser);
  await Promise.all([signIn(secret, url, "amira"), signIn(confidential, url, "bilal"), signIn(unclassified, url, "dana")]);
  for (const page of [secret, confidential, unclassified]) await expect(page.getByTestId("collab-status")).toHaveText("Live");

  // Amira (SECRET) marks a drawing SECRET: it goes in the room's SECRET layer,
  // which only operators cleared for SECRET can open.
  await expect(secret.getByTestId("mark-as")).toHaveValue("UNCLASSIFIED");
  await secret.getByTestId("mark-as").selectOption("SECRET");
  await secret.keyboard.press("p");
  await clickMap(secret, 0.5, 0.5);
  await expect(secret.getByRole("heading", { name: "Annotations (1)" })).toBeVisible();
  await expect(secret.getByTestId("portion-mark")).toHaveText("(S)");

  // Then an unclassified one, which everyone in the room sees.
  await secret.getByTestId("mark-as").selectOption("UNCLASSIFIED");
  await clickMap(secret, 0.3, 0.3);
  await expect(secret.getByRole("heading", { name: "Annotations (2)" })).toBeVisible();
  for (const page of [confidential, unclassified]) {
    await expect(page.getByRole("heading", { name: "Annotations (1)" })).toBeVisible();
    await expect(page.getByTestId("portion-mark")).toHaveText("(U)");
  }
  // Bilal (CONFIDENTIAL) may draw up to CONFIDENTIAL here, not SECRET.
  await expect(confidential.getByTestId("mark-as").locator("option")).toHaveText(["UNCLASSIFIED", "CUI", "CONFIDENTIAL"]);

  // The banner shows the highest label on screen: SECRET aircraft and the SECRET drawing for Amira.
  await expect(secret.getByTestId("aircraft-count")).not.toHaveText("0");
  await expect(secret.getByTestId("classification")).toHaveText("SECRET");
  await expect(unclassified.getByTestId("classification")).toHaveText("UNCLASSIFIED");

  // Dana (UNCLASSIFIED) gets no SECRET aircraft, and their callsigns (CUI) are withheld.
  await expect(unclassified.getByTestId("withheld-count")).toBeVisible();
  const get = async (page: Page) =>
    (await (
      await page.request.get("http://localhost:4000/api/tracks", { headers: { authorization: `Bearer ${await tokenOf(page)}` } })
    ).json()) as { snapshot: { tracks: Array<{ callsign: string | null; classification: string; redacted?: string[] }> } | null; classification: string };
  const amiraSees = await get(secret);
  const danaSees = await get(unclassified);
  expect(amiraSees.snapshot!.tracks.some((t) => t.classification === "SECRET")).toBe(true);
  expect(danaSees.snapshot!.tracks.length).toBeLessThan(amiraSees.snapshot!.tracks.length);
  expect(danaSees.snapshot!.tracks.every((t) => t.callsign === null && t.redacted?.includes("callsign"))).toBe(true);
  expect(danaSees.classification).toBe("UNCLASSIFIED");
});

test("earthquakes and aircraft history follow the same rules", async ({ browser }) => {
  const url = roomUrl();
  const everywhere = await openPage(browser);
  const northern = await openPage(browser);
  await Promise.all([signIn(everywhere, url, "dana"), signIn(northern, url, "bilal")]);

  // Earthquakes are open information: everyone sees those in the regions they cover.
  await expect(everywhere.getByTestId("quake-count")).toHaveText("4");
  await expect(northern.getByTestId("quake-count")).not.toHaveText("0");
  await expect(northern.getByTestId("quake-count")).not.toHaveText("4");

  // The API records the air picture: an aircraft's history builds up poll by poll,
  // redacted like the live picture (dana is UNCLASSIFIED: callsigns are CUI).
  const token = await tokenOf(everywhere);
  const headers = { authorization: `Bearer ${token}` };
  const live = (await (await everywhere.request.get("http://localhost:4000/api/tracks", { headers })).json()) as {
    snapshot: { tracks: Array<{ id: string; source: string }> };
  };
  const first = live.snapshot.tracks[0]!;
  await expect
    .poll(
      async () => {
        const res = await everywhere.request.get(`http://localhost:4000/api/tracks/${first.source}/${first.id}/history?minutes=5`, { headers });
        return ((await res.json()) as { points: unknown[] }).points.length;
      },
      { timeout: 20_000 },
    )
    .toBeGreaterThan(1);
});

test("an area made a geofence raises alerts for the aircraft each operator may see", async ({ browser }) => {
  const url = roomUrl();
  const supervisor = await openPage(browser);
  const viewer = await openPage(browser);
  await Promise.all([signIn(supervisor, url, "amira"), signIn(viewer, url, "dana")]);
  await expect(supervisor.getByTestId("collab-status")).toHaveText("Live");

  // Amira draws an area over most of the map and makes it a critical geofence.
  await supervisor.keyboard.press("g");
  await clickMap(supervisor, 0.08, 0.08);
  await clickMap(supervisor, 0.92, 0.08);
  await clickMap(supervisor, 0.92, 0.92);
  await clickMap(supervisor, 0.08, 0.92);
  await supervisor.keyboard.press("Enter");
  await supervisor.keyboard.press("Escape");
  await supervisor.getByText("Untitled area").click();
  await supervisor.getByLabel("Label").fill("Watch box");
  await supervisor.getByLabel("Label").press("Enter");
  await supervisor.getByTestId("geofence").selectOption("critical");
  await expect(viewer.getByTestId("annotations")).toContainText("Geofence");

  // Aircraft inside raise alerts: Amira sees them, and so does Dana, minus what's above her clearance.
  await expect(supervisor.getByTestId("alerts")).toContainText("entered Watch box", { timeout: 20_000 });
  await expect(viewer.getByTestId("alerts")).toContainText("entered Watch box", { timeout: 20_000 });
  const alertsOf = async (page: Page) =>
    (
      (await (
        await page.request.get("http://localhost:4000/api/alerts", { headers: { authorization: `Bearer ${await tokenOf(page)}` } })
      ).json()) as { alerts: Array<{ severity: string; track: { classification: string; callsign: string | null } }> }
    ).alerts;
  const danas = await alertsOf(viewer);
  expect(danas.length).toBeGreaterThan(0);
  expect(danas.every((a) => a.severity === "critical" && a.track.classification === "UNCLASSIFIED" && a.track.callsign === null)).toBe(true);
});

test("aircraft that turn back or go dark show as anomalies", async ({ browser }) => {
  // The synthetic feed turns one aircraft back every minute and silences another for 45 s every 135 s.
  test.setTimeout(180_000);
  const page = await openPage(browser);
  await signIn(page, roomUrl(), "amira");
  const anomalies = page.getByTestId("anomalies");
  await expect(anomalies.locator('[data-kind="course_change"]').first()).toContainText("changed course sharply", { timeout: 90_000 });
  await expect(anomalies.locator('[data-kind="went_dark"]').first()).toContainText("went dark", { timeout: 150_000 });
});

test("the audit log records who opened which map, and only supervisors may read it", async ({ browser }) => {
  const url = roomUrl();
  const supervisor = await openPage(browser);
  const viewer = await openPage(browser);
  await Promise.all([signIn(supervisor, url, "amira"), signIn(viewer, url, "dana")]);
  await expect(viewer.getByTestId("collab-status")).toHaveText("Live");
  const get = async (page: Page, path: string) =>
    page.request.get(`http://localhost:4000${path}`, { headers: { authorization: `Bearer ${await tokenOf(page)}` } });

  expect((await get(viewer, "/api/audit")).status()).toBe(403);
  const room = new URL(url, "http://localhost").searchParams.get("room")!;
  await expect
    .poll(async () => {
      const { entries } = (await (await get(supervisor, "/api/audit?limit=500")).json()) as {
        entries: Array<{ service: string; actor: string; action: string; resource: string; outcome: string }>;
      };
      const opened = entries.filter((e) => e.service === "collab" && e.action === "map.open" && e.resource === `map-${room}` && e.outcome === "allowed").map((e) => e.actor);
      return [...new Set(opened)].sort();
    })
    .toEqual(["amira", "dana"]);
  expect(await (await get(supervisor, "/api/audit/verify")).json()).toMatchObject({ ok: true });

  // On screen: Amira gets the audit log from the sidebar and checks the chain; Dana gets neither.
  await expect(viewer.getByTestId("audit-link")).toHaveCount(0);
  await supervisor.getByTestId("audit-link").click();
  await expect(supervisor.getByRole("heading", { name: "Audit log" })).toBeVisible();
  await expect(supervisor.getByTestId("audit-entries").locator('[data-action="map.open"]').first()).toContainText("opened map");
  await supervisor.getByLabel("Operator").fill("dana");
  await supervisor.getByRole("button", { name: "Filter" }).click();
  await expect(supervisor.getByTestId("audit-entries").locator("tr").first()).toContainText("dana");
  await supervisor.getByRole("button", { name: "Check chain" }).click();
  await expect(supervisor.getByTestId("audit-check")).toContainText("Chain intact");
  await viewer.goto("/audit");
  await expect(viewer.getByText("Only supervisors with a recognised clearance may read the audit log.")).toBeVisible();
});

test("replay shows the recorded air picture, then goes back to live", async ({ browser }) => {
  const page = await openPage(browser);
  await signIn(page, roomUrl(), "amira");
  await expect(page.getByTestId("aircraft-count")).not.toHaveText("0");
  await page.getByTestId("replay-start").click();
  await expect(page.getByTestId("replay-banner")).toContainText("Replay");
  // The picture ten minutes back (or from the start of the record) has aircraft too.
  await expect(page.getByTestId("aircraft-count")).not.toHaveText("0");
  const before = await page.getByTestId("replay-time").textContent();
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByTestId("replay-time")).not.toHaveText(before ?? "", { timeout: 10_000 });
  await page.getByRole("button", { name: "Pause" }).click();
  // The anomalies raised earlier in the run are marked on the timeline; clicking one goes there.
  // The latest one, well after where replay started.
  const mark = page.getByTestId("replay-events").locator('[data-kind="anomaly"]').last();
  await expect(mark).toBeVisible();
  const paused = await page.getByTestId("replay-time").textContent();
  // The live anomaly list above keeps growing and shifting the panel, so the mark is clicked where it is rather than waited on to sit still.
  await mark.dispatchEvent("click");
  await expect(page.getByTestId("replay-time")).not.toHaveText(paused ?? "");
  await page.getByTestId("replay-stop").click();
  await expect(page.getByTestId("replay-banner")).toHaveCount(0);
  await expect(page.getByTestId("aircraft-count")).not.toHaveText("0");
});

test("a course of action is written together, submitted, and approved by a supervisor", async ({ browser }) => {
  const url = roomUrl();
  const author = await openPage(browser);
  const supervisor = await openPage(browser);
  await Promise.all([signIn(author, url, "bilal"), signIn(supervisor, url, "amira")]);
  await expect(author.getByTestId("collab-status")).toHaveText("Live");

  // Bilal draws a point, writes a plan with one phase and links the point.
  await author.keyboard.press("p");
  await clickMap(author, 0.5, 0.5);
  await author.keyboard.press("Escape");
  await author.getByText("Untitled point").click();
  await author.getByLabel("Label").fill("Rally point");
  await author.getByLabel("Label").press("Enter");
  // The point stays selected, ready to link.
  await author.getByRole("button", { name: "New plan" }).click();
  await author.getByLabel("Plan title").fill("Screen the strait");
  await author.getByLabel("Plan summary").fill("Two pairs hold the north.");
  await author.getByRole("button", { name: "Add phase" }).click();
  await author.getByRole("button", { name: "Link the selected drawing" }).click();
  await expect(author.getByTestId("coa-editor")).toContainText("Rally point");
  await expect(author.getByTestId("coa-timeline")).toBeVisible();

  // Amira sees it live, and the summary Bilal wrote.
  await supervisor.getByTestId("coas").getByText("Screen the strait").click();
  await expect(supervisor.getByLabel("Plan summary")).toHaveValue("Two pairs hold the north.");

  // Submitting waits until the server has saved the plan, which it does every few seconds.
  await expect(async () => {
    await author.getByRole("button", { name: "Submit for review" }).click();
    await expect(author.getByTestId("coa-status")).toHaveText("under review", { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(author.getByLabel("Plan title")).toBeDisabled();

  supervisor.once("dialog", (d) => void d.accept("Good to go"));
  await expect(supervisor.getByTestId("coa-status")).toHaveText("under review", { timeout: 10_000 });
  await supervisor.getByRole("button", { name: "Approve", exact: true }).click();
  for (const page of [supervisor, author]) {
    await expect(page.getByTestId("coa-status")).toHaveText("approved", { timeout: 10_000 });
  }
  await expect(author.getByTestId("coa-decision")).toContainText("approved by amira");
  await expect(author.getByTestId("coa-decision")).toContainText("Good to go");
  // Bilal may not approve, so he is offered no decision.
  await expect(author.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
});

test("stepping through a plan's timeline picks out each phase's drawings on the map", async ({ browser }) => {
  const url = roomUrl();
  const page = await openPage(browser);
  await signIn(page, url, "amira");
  await expect(page.getByTestId("collab-status")).toHaveText("Live");

  // Two points: where the team gathers, and where it goes.
  for (const [x, label] of [[0.4, "Staging"], [0.6, "Objective"]] as const) {
    await page.keyboard.press("p");
    await clickMap(page, x, 0.5);
    await page.keyboard.press("Escape");
    await page.getByText("Untitled point").click();
    await page.getByLabel("Label").fill(label);
    await page.getByLabel("Label").press("Enter");
  }

  await page.getByRole("button", { name: "New plan" }).click();
  await page.getByLabel("Plan title").fill("Two steps");
  await page.getByRole("button", { name: "Add phase" }).click();
  await page.getByRole("button", { name: "Add phase" }).click();
  // Objective is still selected: it goes with the second phase; then Staging with the first.
  const phases = page.getByTestId("phase-drawings");
  await phases.nth(1).getByRole("button", { name: "Link selected" }).click();
  await page.getByTestId("annotations").getByText("Staging").click();
  await phases.nth(0).getByRole("button", { name: "Link selected" }).click();
  await expect(phases.nth(0)).toContainText("Staging");
  await expect(phases.nth(1)).toContainText("Objective");

  await page.getByTestId("plan-step-start").click();
  await expect(page.getByTestId("plan-step-phases")).toHaveText("Under way: Phase 1. 1 drawing picked out on the map.");
  await page.getByRole("button", { name: "Next phase" }).click();
  await expect(page.getByTestId("plan-step-phases")).toHaveText("Under way: Phase 2. 1 drawing picked out on the map.");
  await expect(page.getByRole("button", { name: "Next phase" })).toBeDisabled();
  await page.getByRole("button", { name: "Previous phase" }).click();
  await expect(page.getByTestId("plan-step-phases")).toContainText("Phase 1");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByTestId("plan-step-start")).toBeVisible();
});

test("replay keeps the map as it stood: a drawing removed later is still there before its removal", async ({ browser }) => {
  const url = roomUrl();
  const room = new URL(url, "http://localhost").searchParams.get("room")!;
  const page = await openPage(browser);
  await signIn(page, url, "amira");
  await expect(page.getByTestId("collab-status")).toHaveText("Live");
  const mapAt = async (at: number) =>
    (
      (await (
        await page.request.get(`http://localhost:4000/api/replay/map?room=${room}&at=${at}`, { headers: { authorization: `Bearer ${await tokenOf(page)}` } })
      ).json()) as { annotations: Array<{ label: string }> }
    ).annotations.map((a) => a.label);

  await page.keyboard.press("p");
  await clickMap(page, 0.4, 0.4);
  await page.keyboard.press("Escape");
  await page.getByText("Untitled point").click();
  await page.getByLabel("Label").fill("Old post");
  await page.getByLabel("Label").press("Enter");
  // The server saves a few seconds after the last edit; then the snapshot has it.
  await expect.poll(() => mapAt(Date.now()), { timeout: 20_000 }).toEqual(["Old post"]);
  const whileThere = Date.now();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(() => mapAt(Date.now()), { timeout: 20_000 }).toEqual([]);
  expect(await mapAt(whileThere)).toEqual(["Old post"]);
});

test("an after-action review is written together and filled from the record", async ({ browser }) => {
  const url = roomUrl();
  const author = await openPage(browser);
  const viewer = await openPage(browser);
  await Promise.all([signIn(author, url, "amira"), signIn(viewer, url, "dana")]);

  await author.getByRole("button", { name: "New review" }).click();
  await author.getByLabel("Review title").fill("Last hour");
  await author.getByLabel("Review notes").fill("What went well: the watch held.");
  // The anomalies the synthetic feed acted out earlier in the run are in the record.
  await author.getByRole("button", { name: "Add the record" }).click();
  await expect(author.getByLabel("Review notes")).toHaveValue(/From the record, .*anomalies/s);
  await expect(author.getByLabel("Review notes")).toHaveValue(/Anomaly \(/);

  // Dana reads it live but can't change it.
  await viewer.getByTestId("reviews").getByText("Last hour").click();
  await expect(viewer.getByLabel("Review notes")).toHaveValue(/What went well: the watch held\./);
  await expect(viewer.getByLabel("Review notes")).toBeDisabled();

  // The period can be watched again.
  await author.getByRole("button", { name: "Replay this period" }).click();
  await expect(author.getByTestId("replay-banner")).toBeVisible();
});

test("plans are scored side by side, wargamed, and put in a briefing to print", async ({ browser }) => {
  const url = roomUrl();
  const author = await openPage(browser);
  const viewer = await openPage(browser);
  await Promise.all([signIn(author, url, "amira"), signIn(viewer, url, "dana")]);
  await expect(author.getByTestId("collab-status")).toHaveText("Live");

  // Two plans, one with a phase that works only half the time.
  await author.getByRole("button", { name: "New plan" }).click();
  await author.getByLabel("Plan title").fill("Hold north");
  await author.getByRole("button", { name: "Add phase" }).click();
  await author.getByLabel("Chance it works (%)").fill("50");
  await author.getByRole("button", { name: "New plan" }).click();
  await author.getByLabel("Plan title").fill("Go around");
  await author.getByRole("button", { name: "Add phase" }).click();

  const compare = author.getByTestId("analysis");
  await compare.getByRole("button", { name: "Use the usual criteria" }).click();
  await compare.getByLabel("Hold north: Achieves the mission").selectOption("5");
  await compare.getByLabel("Go around: Achieves the mission").selectOption("2");
  await expect(compare.getByTestId("plan-score")).toHaveText(["100% (best)", "40%"]);
  await expect(compare.getByTestId("plan-wargame").first()).toHaveText(/^(4[0-9]|5[0-9])%$/);
  await expect(compare.getByTestId("plan-wargame").last()).toHaveText("100%");

  // Dana sees the same table but can't score.
  const seen = viewer.getByTestId("analysis");
  await expect(seen.getByTestId("plan-score")).toHaveText(["100% (best)", "40%"]);
  await expect(seen.getByLabel("Hold north: Achieves the mission")).toBeDisabled();

  // The briefing carries the room's marking and prints on its own.
  await compare.getByRole("button", { name: "Decision briefing" }).click();
  const briefing = author.getByTestId("briefing");
  await expect(briefing.getByRole("heading", { name: "Decision briefing" })).toBeVisible();
  await expect(briefing.getByTestId("briefing-best")).toContainText("Hold north scores highest");
  await expect(briefing.getByTestId("classification")).toHaveText([/UNCLASSIFIED/, /UNCLASSIFIED/]);
  await expect(briefing).toContainText("Weakest phase: Phase 1");
  await author.emulateMedia({ media: "print" });
  await expect(author.getByTestId("coas")).toBeHidden();
  await expect(briefing).toBeVisible();
  const pdf = await author.pdf();
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
});

test("the map opens from this device's copy when the collab server can't be reached, and edits made meanwhile are sent later", async ({ browser }) => {
  const url = roomUrl();
  const page = await openPage(browser);
  const other = await openPage(browser);
  await Promise.all([signIn(page, url, "bilal"), signIn(other, url, "amira")]);
  await page.keyboard.press("p");
  await clickMap(page, 0.45, 0.45);
  await page.keyboard.press("Escape");
  await page.getByText("Untitled point").click();
  await page.getByLabel("Label").fill("Kept point");
  await page.getByLabel("Label").press("Enter");
  await expect(other.getByText("Kept point")).toBeVisible();
  // The device's copy is written a moment after the edit; reloading before that would lose it.
  await expect.poll(() => keptOnDevice(page, "Kept point"), { timeout: 10_000 }).toBe(true);

  // Cut Bilal off from the collab server (sockets to it close at once), then reload.
  let blocked = true;
  await page.routeWebSocket(/:1234/, (ws) => (blocked ? ws.close() : ws.connectToServer()));
  await page.reload();
  await expect(page.getByText("Kept point")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("collab-status")).not.toHaveText("Live");
  await expect(page.getByTestId("offline-note")).toContainText("kept on this device");

  await page.keyboard.press("p");
  await clickMap(page, 0.55, 0.55);
  await page.keyboard.press("Escape");
  await page.getByText("Untitled point").click();
  await page.getByLabel("Label").fill("Offline point");
  await page.getByLabel("Label").press("Enter");
  await expect(page.getByTestId("offline-note")).toContainText(/waits? here/);
  await expect(other.getByText("Offline point")).toHaveCount(0);

  // Back online: the edit reaches Amira.
  blocked = false;
  await expect(page.getByTestId("collab-status")).toHaveText("Live", { timeout: 45_000 });
  await expect(other.getByText("Offline point")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("offline-note")).toHaveCount(0);
});

test("a supervisor carries a room across an air gap in a signed bundle", async ({ browser }) => {
  const from = roomUrl();
  const to = roomUrl();
  const room = new URL(from, "http://localhost").searchParams.get("room")!;
  const page = await openPage(browser);
  await signIn(page, from, "amira");
  await page.keyboard.press("p");
  await clickMap(page, 0.5, 0.5);
  await page.keyboard.press("Escape");
  await page.getByText("Untitled point").click();
  await page.getByLabel("Label").fill("Carried point");
  await page.getByLabel("Label").press("Enter");
  // The bundle holds the map as the collab server last saved it, a few seconds after the edit.
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`http://localhost:4000/api/rooms/${room}/bundle`, { headers: { authorization: `Bearer ${await tokenOf(page)}` } });
        if (!res.ok()) return false;
        const body = (await res.json()) as { documents: Array<{ state: string }> };
        return body.documents.some((d) => Buffer.from(d.state, "base64").includes("Carried point"));
      },
      { timeout: 20_000 },
    )
    .toBe(true);

  // With the last hour of aircraft, as Amira may see them: the file is marked with the highest of it all.
  await page.getByLabel("Aircraft history to include").selectOption("1");
  const download = page.waitForEvent("download");
  await page.getByTestId("bundles").getByRole("button", { name: "Export this room" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(new RegExp(`^nizam-${room}-(UNCLASSIFIED|CUI|CONFIDENTIAL|SECRET)-\\d+\\.json$`));
  const path = await file.path();

  // Into another room: checked, then merged.
  await page.goto(to);
  await expect(page.getByTestId("collab-status")).toHaveText("Live", { timeout: 30_000 });
  await expect(page.getByText("Carried point")).toHaveCount(0);
  await page.getByLabel("Bundle file").setInputFiles(path);
  await expect(page.getByTestId("bundle-summary")).toContainText(`room ${room}`);
  await expect(page.getByTestId("bundle-summary")).toContainText(/aircraft reports from/);
  await page.getByRole("button", { name: "Merge into this room" }).click();
  await expect(page.getByTestId("bundle-message")).toContainText("Merged the UNCLASSIFIED map");
  // Same site, so the record already holds every report.
  await expect(page.getByTestId("bundle-message")).toContainText(/Added 0 of [1-9]\d* aircraft reports/);
  await expect(page.getByText("Carried point")).toBeVisible();

  // A changed file is refused.
  const fs = await import("node:fs/promises");
  const tampered = JSON.parse(await fs.readFile(path, "utf8")) as Record<string, unknown>;
  tampered.exportedBy = "someone else";
  await page.getByLabel("Bundle file").setInputFiles({ name: "changed.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(tampered)) });
  await expect(page.getByTestId("bundle-message")).toContainText("changed after it was signed");
});

test("the app starts with no network from what the device kept, and edits made then reach the others later", async ({ browser }) => {
  const url = roomUrl();
  const page = await openPage(browser);
  const other = await openPage(browser);
  await Promise.all([signIn(page, url, "bilal"), signIn(other, url, "amira")]);
  await page.keyboard.press("p");
  await clickMap(page, 0.4, 0.5);
  await page.keyboard.press("Escape");
  await page.getByText("Untitled point").click();
  await page.getByLabel("Label").fill("Kept for offline");
  await page.getByLabel("Label").press("Enter");
  await expect(other.getByText("Kept for offline")).toBeVisible();
  await expect.poll(() => keptOnDevice(page, "Kept for offline"), { timeout: 10_000 }).toBe(true);
  // The service worker is in charge and has the page and its files.
  await expect
    .poll(() => page.evaluate(async () => !!navigator.serviceWorker.controller && !!(await caches.match("/")) && (await (await caches.open("nizam-app-v1")).keys()).length > 5), {
      timeout: 30_000,
    })
    .toBe(true);

  // No network at all, then a reload: the page, the room and the map come from the device.
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByTestId("offline-start")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Kept for offline")).toBeVisible();

  await page.keyboard.press("p");
  await clickMap(page, 0.6, 0.5);
  await page.keyboard.press("Escape");
  await page.getByText("Untitled point").click();
  await page.getByLabel("Label").fill("Drawn offline");
  await page.getByLabel("Label").press("Enter");
  await expect(other.getByText("Drawn offline")).toHaveCount(0);

  // Back online: if the session ran out meanwhile Bilal signs in again (Keycloak remembers him), and the edit goes out.
  await page.context().setOffline(false);
  const live = page.getByTestId("collab-status").filter({ hasText: "Live" });
  const signInAgain = page.getByRole("button", { name: "Sign in" });
  await expect(live.or(signInAgain)).toBeVisible({ timeout: 45_000 });
  if (await signInAgain.isVisible()) {
    await signInAgain.click();
    await expect(live).toBeVisible({ timeout: 45_000 });
  }
  await expect(other.getByText("Drawn offline")).toBeVisible({ timeout: 15_000 });
});

/** WCAG 2.1 A and AA, the rules axe can check automatically (Plan 18); each screen reports all it finds. */
async function checkAccessibility(page: Page, screen: string) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const found = results.violations.map(
    (v) => `${v.id} (${v.impact ?? "?"}): ${v.help} at ${v.nodes.slice(0, 6).map((n) => n.target.join(" ")).join(" | ")}`,
  );
  console.log(`[a11y] ${screen}: ${found.length ? `\n  ${found.join("\n  ")}` : "no violations"}`);
  expect.soft(found, `accessibility problems on ${screen}`).toEqual([]);
}

test("the sign-in screen, the map and the audit log pass the automated WCAG 2.1 AA checks", async ({ browser }) => {
  const url = roomUrl();
  const page = await openPage(browser);
  await page.goto(url);
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await checkAccessibility(page, "the sign-in screen");

  await signIn(page, url, "amira");
  await page.getByRole("button", { name: "New plan" }).click();
  await checkAccessibility(page, "the map with a plan open");

  await page.getByTestId("audit-link").click();
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
  await checkAccessibility(page, "the audit log");
});

test("a map tile package loaded from the device is drawn and kept for next time", async ({ browser }) => {
  const url = roomUrl();
  const page = await openPage(browser);
  await signIn(page, url, "amira");
  await expect(page.getByTestId("collab-status")).toHaveText("Live");
  const tile = solidPng([24, 54, 80]);
  const archive = writePmtiles([{ z: 0, x: 0, y: 0, data: tile }, { z: 1, x: 1, y: 0, data: tile }], { bounds: [119, 22, 122, 26] });

  // Not a package: said plainly, nothing changes.
  await page.getByLabel("Tile package file").setInputFiles({ name: "notes.pmtiles", mimeType: "application/octet-stream", buffer: Buffer.from("not tiles") });
  await expect(page.getByTestId("tiles-error")).toContainText("isn't a PMTiles tile package");

  await page.getByLabel("Tile package file").setInputFiles({ name: "strait.pmtiles", mimeType: "application/octet-stream", buffer: archive });
  await expect(page.getByTestId("basemap")).toHaveText("Basemap: tile package strait.pmtiles");
  // The map's own layers come back on the new basemap: drawing still works.
  await page.keyboard.press("p");
  await clickMap(page, 0.5, 0.5);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("annotations").getByText("Untitled point")).toBeVisible();

  // Kept on the device: there after a reload, gone once removed.
  await page.reload();
  await expect(page.getByTestId("basemap")).toHaveText("Basemap: tile package strait.pmtiles", { timeout: 30_000 });
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByTestId("basemap")).not.toContainText("tile package");
});

test("a map tile package from the site is read as the map needs it, and a copy can be kept on the device", async ({ browser }) => {
  const url = roomUrl();
  const page = await openPage(browser);
  await signIn(page, url, "bilal");
  await expect(page.getByTestId("collab-status")).toHaveText("Live");
  const ranges: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/tiles/region.pmtiles")) ranges.push(r.headers()["range"] ?? "whole");
  });

  await page.getByRole("button", { name: "Use region.pmtiles" }).click();
  await expect(page.getByTestId("basemap")).toHaveText("Basemap: tile package region.pmtiles");
  await expect(page.getByText("Read from the site")).toBeVisible();
  // Read a range at a time, not downloaded whole.
  expect(ranges.length).toBeGreaterThan(0);
  expect(ranges.every((r) => r.startsWith("bytes="))).toBe(true);
  // The choice is remembered.
  await page.reload();
  await expect(page.getByTestId("basemap")).toHaveText("Basemap: tile package region.pmtiles", { timeout: 30_000 });

  // A copy kept on the device is used from there.
  await page.getByTestId("tiles-keep").click();
  await expect(page.getByText(/Kept on this device/)).toBeVisible();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByTestId("basemap")).not.toContainText("tile package");
});

test("the dense-picture layers and the 3D view draw over the map on the GPU without errors", async ({ browser }) => {
  const url = roomUrl();
  const page = await openPage(browser);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page, url, "amira");
  await expect(page.getByTestId("collab-status")).toHaveText("Live");
  await expect(page.getByTestId("aircraft-count")).not.toHaveText("0", { timeout: 30_000 });

  const layers = page.getByTestId("dense-layers");
  await expect(page.getByTestId("map").locator("canvas")).toHaveCount(1);
  for (const name of ["Density heatmap", "Aircraft per hexagon", "Paths, last 30 minutes"]) await layers.getByLabel(name).check();
  // deck.gl draws on its own canvas over the map's.
  await expect(page.getByTestId("map").locator("canvas")).toHaveCount(2, { timeout: 20_000 });
  // A few more pictures arrive and the layers keep up.
  await page.waitForTimeout(5_000);
  for (const name of ["Density heatmap", "Aircraft per hexagon", "Paths, last 30 minutes"]) await layers.getByLabel(name).uncheck();

  // The 3D view: a geofence becomes a wall and aircraft stand at their altitude, on the same map.
  // The tool from its button: the keyboard shortcut goes to the checkbox that has focus.
  await page.getByRole("toolbar", { name: "Drawing tools" }).getByRole("button", { name: "Area" }).click();
  for (const [x, y] of [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6]] as const) await clickMap(page, x, y);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.getByTestId("annotations").getByText("Untitled area").click();
  await page.getByTestId("geofence").selectOption("critical");
  await layers.getByLabel("3D view: aircraft at their altitude").check();
  await page.waitForTimeout(3_000);
  await expect(page.getByTestId("map").locator("canvas")).toHaveCount(2);
  // Drawing and the sidebar still work while tilted.
  await expect(page.getByTestId("annotations").getByText("Untitled area")).toBeVisible();
  await layers.getByLabel("3D view: aircraft at their altitude").uncheck();
  expect(errors).toEqual([]);
});

test("an operator can switch to Arabic, laid out right to left, and the choice is kept", async ({ browser }) => {
  const url = roomUrl();
  const page = await openPage(browser);
  await signIn(page, url, "amira");
  await page.getByTestId("language").selectOption("ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expect(page.getByTestId("collab-status")).toHaveText("مباشر");
  await expect(page.getByText("مسارات العمل (0)")).toBeVisible();
  // The sidebar's own panels too: drawing tools, the air picture and replay.
  await expect(page.getByRole("toolbar", { name: "أدوات الرسم" }).getByRole("button", { name: "منطقة" })).toBeVisible();
  await expect(page.getByTestId("replay-start")).toHaveText("إعادة العرض");
  await expect(page.getByTestId("feed-status")).toContainText("المصدر synthetic");
  // And the plan, compare and review panels.
  await expect(page.getByRole("button", { name: "خطة جديدة" })).toBeVisible();
  await expect(page.getByRole("button", { name: "مراجعة جديدة" })).toBeVisible();
  await expect(page.getByRole("button", { name: "إحاطة القرار" })).toBeVisible();
  // The sidebar moves to the right of the map.
  const side = (await page.getByTestId("sidebar").boundingBox())!;
  const map = (await page.getByTestId("map").boundingBox())!;
  expect(side.x).toBeGreaterThan(map.x);
  await checkAccessibility(page, "the map in Arabic");

  await page.reload();
  await expect(page.getByTestId("collab-status")).toHaveText("مباشر", { timeout: 30_000 });
  await page.getByTestId("language").selectOption("en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.getByTestId("collab-status")).toHaveText("Live");
});
