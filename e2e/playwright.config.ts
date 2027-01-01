import { defineConfig, devices } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { solidPng, writePmtiles } from "../apps/web/src/lib/testing/pmtiles-writer";

// A map tile package the site serves to every operator.
const tilesDir = join(tmpdir(), "nizam-e2e-tiles");
mkdirSync(tilesDir, { recursive: true });
const siteTile = solidPng([80, 40, 24]);
writeFileSync(join(tilesDir, "region.pmtiles"), writePmtiles([{ z: 0, x: 0, y: 0, data: siteTile }, { z: 1, x: 1, y: 0, data: siteTile }], { bounds: [119, 22, 122, 26] }));

/**
 * Starts collab, api (synthetic aircraft) and the production web build, then
 * drives browser contexts as separate operators who sign in through Keycloak.
 * Needs Postgres and Keycloak running (`pnpm services:up`) and the web app
 * built (`pnpm build`).
 *
 * PLAYWRIGHT_CHROMIUM_PATH lets you point at a locally installed Chromium.
 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined;
const reuse = !process.env.CI;

export default defineConfig({
  testDir: "tests",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:3000",
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          executablePath,
          // WebGL through SwiftShader so MapLibre renders in headless runs.
          args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
        },
      },
    },
  ],
  webServer: [
    {
      command: "pnpm --filter @nizam/collab start",
      url: "http://localhost:1234/health",
      reuseExistingServer: reuse,
      cwd: "..",
      // Its log (who joined which map, how long that took) shows in CI next to the tests.
      stdout: "pipe",
    },
    {
      command: "pnpm --filter @nizam/api start",
      url: "http://localhost:4000/health",
      reuseExistingServer: reuse,
      cwd: "..",
      // Synthetic aircraft and earthquakes; history recorded in the test database.
      env: { TRACK_SOURCE: "synthetic", QUAKE_SOURCE: "synthetic", TRACK_POLL_INTERVAL_MS: "2000", SYNTHETIC_ANOMALIES: "1", NIZAM_TILE_PACKAGES_DIR: tilesDir },
    },
    {
      command: "pnpm --filter @nizam/web start",
      url: "http://localhost:3000",
      reuseExistingServer: reuse,
      cwd: "..",
    },
  ],
});
