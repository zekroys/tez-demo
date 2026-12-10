import { expect, test } from "@playwright/test";

test("the overview opens without Pyodide or the full archive", async ({ page }) => {
  const heavy = /archive-worker\.js|core\.sqlite3\.gz|explanations\.sqlite3\.gz|\/archive\/blobs\/|cdn\.jsdelivr\.net/;
  const requests: string[] = [];
  await page.route(heavy, async (route) => {
    requests.push(route.request().url());
    await route.abort();
  });
  await page.goto("./");
  const panel = page.locator("#tahmin-ozeti");
  await expect(panel.locator(".forecast-chart canvas").first()).toBeVisible();
  await expect(panel.getByTestId("value-model")).toContainText("µg/m³");
  await expect(page.locator(".finding")).toHaveCount(5);
  await expect(page.locator(".study-scope li")).toHaveCount(7);
  expect(requests).toEqual([]);
});

test("a stalled worker leaves the menu usable and can be restarted", async ({ page }) => {
  const worker = /archive-worker\.js$/;
  await page.clock.install();
  await page.route(worker, (route) => route.fulfill({ contentType: "application/javascript", body: "self.onmessage = () => {};" }));
  await page.goto("./");
  const panel = page.locator("#tahmin-ozeti");
  await expect(panel.locator(".forecast-chart")).toBeVisible();
  const workerRequest = page.waitForRequest(worker);
  await panel.getByRole("button", { name: "Saatlik tahminler", exact: true }).click();
  await workerRequest;
  await expect(page.getByRole("button", { name: "Karşılaştırmalar" })).toBeEnabled();
  await expect(panel.getByRole("status").filter({ hasText: "Grafik yükleniyor" })).toBeVisible();
  await page.clock.fastForward(31_000);
  const failure = panel.getByRole("alert");
  await expect(failure).toContainText("Veriler yüklenemedi");
  await page.unroute(worker);
  await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
  await failure.getByRole("button", { name: "Tekrar dene" }).click();
  await expect(panel.locator(".forecast-chart")).toHaveAttribute("aria-label", /^Hedef UTC saatlerine/);
});
