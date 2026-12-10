import { defineConfig } from "@playwright/test";

const liveURL = process.env.DEMO_WEB_URL;
const baseURL = liveURL ?? "http://127.0.0.1:4173/";
export default defineConfig({
  testDir: "./tests",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  workers: 3,
  use: { baseURL, viewport: { width: 1366, height: 900 }, locale: "tr-TR", reducedMotion: "reduce" },
  webServer: liveURL ? undefined : {
    command: "python -m http.server --bind 127.0.0.1 --directory dist 4173",
    url: baseURL,
    reuseExistingServer: true,
  },
});
