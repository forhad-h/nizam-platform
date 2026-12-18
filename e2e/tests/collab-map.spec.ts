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

test("two operators share presence, drawings and the air picture", async ({ browser }) => {
  const url = roomUrl();
  // Separate contexts = separate operators.
  const alpha = await (await browser.newContext()).newPage();
  const bravo = await (await browser.newContext()).newPage();
  await Promise.all([alpha.goto(url), bravo.goto(url)]);

  for (const page of [alpha, bravo]) {
    await expect(page.getByTestId("collab-status")).toHaveText("Live");
    await expect(page.getByRole("heading", { name: "Operators (2)" })).toBeVisible();
  }

  // Alpha's cursor appears on Bravo's map, labelled with Alpha's callsign.
  const alphaName = await alpha.getByLabel("Your callsign").inputValue();
  const p = await mapPoint(alpha, 0.5, 0.5);
  await alpha.mouse.move(p.x, p.y);
  await alpha.mouse.move(p.x + 20, p.y + 10, { steps: 5 });
  await expect(bravo.locator(".peer-cursor-label", { hasText: alphaName })).toBeVisible();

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

  // The live air picture is on.
  await expect(alpha.getByTestId("aircraft-count")).not.toHaveText("0");

  // A latecomer gets the persisted map.
  const charlie = await (await browser.newContext()).newPage();
  await charlie.goto(url);
  await expect(charlie.getByTestId("annotations")).toContainText("Patrol box");
});
