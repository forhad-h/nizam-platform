import { expect, test, type Page } from "@playwright/test";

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

/** Opens a room, signs in on Keycloak's page, and lands back in the same room. */
async function signIn(page: Page, url: string, username: string) {
  await page.goto(url);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/realms\/nizam\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#kc-login").click();
  await page.waitForURL((u) => u.pathname === "/" && u.search === url.slice(1));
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
  const alpha = await (await browser.newContext()).newPage();
  const bravo = await (await browser.newContext()).newPage();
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
  const charlie = await (await browser.newContext()).newPage();
  await signIn(charlie, url, "chen");
  await expect(charlie.getByTestId("annotations")).toContainText("Patrol box");
  await expect(charlie.getByTestId("annotations")).toContainText("by Amira Haddad");

  // Signing out ends the session and leaves the map.
  await bravo.getByRole("button", { name: "Sign out" }).click();
  await expect(bravo.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(alpha.getByRole("heading", { name: "Operators (2)" })).toBeVisible();
});
