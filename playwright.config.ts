import { defineConfig, devices } from "@playwright/test";

const liveURL = process.env.DEMO_WEB_URL;
const baseURL = liveURL ?? "http://127.0.0.1:4173/";
export default defineConfig({
  testDir: "./tests",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  workers: 3,
  projects: [
    { name: "chromium", testIgnore: "**/mobile.spec.ts" },
    ...(process.env.DEMO_MOBILE === "1" ? [
      { name: "android-chrome", testMatch: "**/mobile.spec.ts", use: { ...devices["Pixel 7"] } },
      { name: "ios-webkit", testMatch: "**/mobile.spec.ts", use: { ...devices["iPhone 13"] } },
    ] : []),
  ],
  use: { baseURL, viewport: { width: 1366, height: 900 }, locale: "tr-TR", reducedMotion: "reduce" },
  webServer: liveURL ? undefined : {
    command: "python -m http.server --bind 127.0.0.1 --directory dist 4173",
    url: baseURL,
    reuseExistingServer: true,
  },
});
