import { expect, test } from "@playwright/test";

test("opens the overview and reads an on-demand forecast on a mobile browser", async ({ page }) => {
  await page.goto("./");
  const panel = page.locator("#tahmin-ozeti");
  const date = panel.locator("#forecast-date");
  await expect(panel.locator(".forecast-chart canvas").first()).toBeVisible();
  await expect(date).toHaveAttribute("type", "date");
  await expect(date).toBeEnabled();
  await expect(panel.getByTestId("value-model")).toContainText("µg/m³");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

  await panel.getByRole("button", { name: "Saatlik tahminler", exact: true }).tap();
  await expect(panel.locator(".forecast-chart")).toHaveAttribute("aria-label", /^Hedef UTC saatlerine/);
  await expect(panel.getByTestId("value-model")).toContainText("µg/m³");

  await page.getByRole("button", { name: "Karşılaştırmalar" }).tap();
  await page.getByRole("link", { name: "Güneş radyasyonu" }).tap();
  await expect(page.locator(".effect-metrics")).toBeVisible();
  await expect(page.getByText("Model doğrulaması sonuçları", { exact: true })).toBeVisible();
  await page.getByText("Girdiler ve değerlendirme kapsamı", { exact: true }).tap();
  await expect(page.locator(".effect-definitions")).toContainText("2019–2022");
});
