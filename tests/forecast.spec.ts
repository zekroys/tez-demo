import { expect, test, type Locator, type Page } from "@playwright/test";
import type { ArchiveForecast, Experiment, ExperimentList } from "../src/archive";

const rolling = "rolling-ssr-matrix-12.4";
const followup = "locked-m1-followup-8";
const posthoc = "posthoc-m1-transfer-2023-2025-v1";
const periods = [posthoc, followup, rolling];
const pollutants = ["no2", "o3", "pm10", "pm25"];
const horizons = [1, 6, 24];
const windows = ["last_5_calendar_years", "last_10_calendar_years", "all_history"];
const features = ["M0", "M1", "M1+SSR"];

function controls(page: Page) {
  const panel = page.locator("#tahmin-ozeti");
  const field = (name: string) => panel.getByRole("combobox", { name, exact: true });
  return {
    panel, pollutant: field("Kirletici"), horizon: field("Tahmin ufku"), period: field("Değerlendirme"),
    family: field("Model ailesi"), window: field("Eğitim penceresi"), feature: field("Özellik seti"),
    fixed: panel.getByTestId("fixed-feature-set"),
  };
}

async function archive<T>(page: Page, path: string, params: Record<string, string> = {}) {
  return page.evaluate(async ({ path, params }) => {
    const response = await fetch("/api/" + path + "?" + new URLSearchParams(params));
    if (!response.ok) throw new Error(await response.text());
    return response.json();
  }, { path, params }) as Promise<T>;
}

async function choose(field: Locator, value: string) {
  await expect(field).toBeEnabled();
  if (await field.inputValue() !== value) await field.selectOption(value);
  await expect(field).toBeEnabled();
  await expect(field).toHaveValue(value);
}

async function values(field: Locator) {
  return field.locator("option").evaluateAll((options: HTMLOptionElement[]) =>
    options.map((option) => [option.value, option.disabled]));
}

async function expectOptions(field: Locator, expected: string[]) {
  await expect.poll(async () => (await values(field)).map(([value]) => value).sort()).toEqual([...expected].sort());
  expect((await values(field)).every(([, disabled]) => !disabled)).toBe(true);
}

async function openLab(page: Page) {
  await page.goto("./#tahmin-laboratuvari");
  const lab = controls(page);
  await expect(lab.family).toBeVisible();
  await lab.panel.getByText("Gelişmiş ayarlar", { exact: true }).click();
  return lab;
}

async function verifyPrediction(page: Page, lab: ReturnType<typeof controls>, cohort: Experiment[]) {
  const family = await lab.family.inputValue();
  const window = await lab.window.inputValue();
  const feature = await lab.feature.count() ? await lab.feature.inputValue() : "M1";
  const origin = await lab.panel.locator("#forecast-date").inputValue() + "T"
    + await lab.panel.getByRole("combobox", { name: "Başlangıç saati (UTC)" }).inputValue() + ":00Z";
  const candidates = cohort.filter((item) => item.model_family === family && item.training_window === window && item.feature_set === feature);
  expect(candidates.length).toBeGreaterThan(0);
  const experiment = candidates.find((item) => item.role === "selected") ?? candidates[0];
  const { point } = await archive<ArchiveForecast>(page, "forecast", { experiment_id: experiment.id, origin });
  expect(point.prediction.value).not.toBeNull();
  expect(point.common_eligible).toBe(true);
  const formatted = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  await expect(lab.panel.getByTestId("value-model")).toHaveText(formatted.format(point.prediction.value!) + " µg/m³");
  await expect(lab.panel.locator(".forecast-chart")).toBeVisible();
}

for (const pollutant of pollutants) {
  for (const horizon of horizons) {
    test(`archive selection matrix for ${pollutant} at ${horizon}h`, async ({ page }) => {
      const lab = await openLab(page);
      await choose(lab.pollutant, pollutant);
      await choose(lab.horizon, String(horizon));
      for (const protocol of periods) {
        await choose(lab.period, protocol);
        await expect(lab.pollutant).toHaveValue(pollutant);
        await expect(lab.horizon).toHaveValue(String(horizon));
        const { items } = await archive<ExperimentList>(page, "experiments", { protocol, pollutant, limit: "500" });
        const cohort = items.filter((item) => item.horizon_hours === horizon && item.year_segments && item.model_family !== "persistence");
        const families = [...new Set(cohort.map((item) => item.model_family))];
        expect(families.length).toBeGreaterThan(0);
        await expectOptions(lab.family, families);
        for (const family of families) {
          await choose(lab.family, family);
          const variants = cohort.filter((item) => item.model_family === family);
          const windowOptions = windows.filter((window) => variants.some((item) => item.training_window === window));
          await expectOptions(lab.window, windowOptions);
          for (const window of windowOptions) {
            await choose(lab.window, window);
            const featureOptions = features.filter((feature) => variants.some((item) => item.training_window === window && item.feature_set === feature));
            if (protocol === rolling) {
              await expectOptions(lab.feature, featureOptions);
              await expect(lab.fixed).toHaveCount(0);
            } else {
              expect(featureOptions).toEqual(["M1"]);
              await expect(lab.feature).toHaveCount(0);
              await expect(lab.fixed).toHaveText("M1");
            }
          }
        }
        if (protocol === rolling) {
          for (const feature of features) {
            await choose(lab.feature, feature);
            await verifyPrediction(page, lab, cohort);
          }
        } else {
          await verifyPrediction(page, lab, cohort);
        }
      }
    });
  }
}

test("web archive smoke", async ({ page }) => {
  const lab = await openLab(page);
  await expect(lab.period).toHaveValue(posthoc);
  await expect(lab.fixed).toHaveText("M1");
  await expect(lab.feature).toHaveCount(0);
  await expect(lab.panel.getByText("Kayıtlı tahmin", { exact: true })).toBeVisible();
  await expect(page.getByText("Modeli çalıştır", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Yerel model sağlayıcısı bu sunucuda etkin değil", { exact: false })).toHaveCount(0);
  await expect(lab.panel.locator(".forecast-chart")).toBeVisible();
  await expect(lab.panel.getByTestId("value-model")).toContainText("µg/m³");
  await lab.panel.getByRole("button", { name: "Saatlik tahminler" }).click();
  await expect(lab.panel.locator(".forecast-chart")).toHaveAttribute("aria-label", /^Hedef UTC saatlerine/);
});

test("analysis pages hide unavailable options", async ({ page }) => {
  const views = {
    "model-karsilastirmalari": ".ranking-model",
    "performans-analizleri": ".analysis-table",
    meteoroloji: ".effect-metrics",
    "gunes-radyasyonu": ".effect-metrics",
    "aciklanabilir-yapay-zeka": "select[aria-label='Model'] option",
  };
  for (const [route, result] of Object.entries(views)) {
    await page.goto("./#" + route);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    const advanced = page.getByText("Gelişmiş ayarlar", { exact: true }).first();
    if (await advanced.count()) await advanced.click();
    if (route === "performans-analizleri")
      await choose(page.getByRole("combobox", { name: "Değerlendirme" }), followup);
    await expect(page.locator(result).first()).toBeAttached();
    await expect(page.locator("main option:disabled")).toHaveCount(0);
  }
});

test("presentation shows the hourly archive", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Sunum modu" }).click();
  const next = page.getByRole("button", { name: "Sonraki sahne" });
  await next.click();
  await expect(page.getByTestId("presentation-scene")).toHaveText("scene-2");
  await next.click();
  await expect(page.getByTestId("presentation-scene")).toHaveText("scene-3");
  await expect(controls(page).panel.locator(".forecast-chart")).toHaveAttribute("aria-label", /^Hedef UTC saatlerine/);
  await expect(page.locator(".presentation-caption")).toContainText("Saatlik tahminler");
  await expect(page.getByRole("button", { name: "Başlat", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Önceki sahne" }).click();
  await expect(controls(page).panel.locator(".forecast-chart")).toHaveAttribute("aria-label", /^Hedef UTC grafiği/);
});

const posterViews = [
  { hash: "genel-bakis", result: ".forecast-chart canvas" },
  { hash: "tahmin-laboratuvari", result: ".forecast-chart canvas" },
  { hash: "model-karsilastirmalari", result: ".ranking-model" },
  { hash: "meteoroloji", result: ".effect-metrics" },
  { hash: "egitim-gecmisi", result: ".training-tally" },
  { hash: "gunes-radyasyonu", result: ".effect-metrics" },
  { hash: "performans-analizleri", result: ".analysis-chart" },
  { hash: "aciklanabilir-yapay-zeka", result: ".xai-bars" },
  { hash: "bilimsel-sonuclar", result: ".research-answer" },
  { hash: "bagimsiz-test", result: ".independent-detail-grid" },
];

for (const viewport of [{ width: 1366, height: 900 }, { width: 390, height: 844 }]) {
  test(`poster screens at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("./");
    for (const view of posterViews) {
      await page.evaluate((hash) => { location.hash = hash; }, view.hash);
      await expect(page.locator(view.result).first()).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      const visibleCopy = await page.locator("main").innerText();
      expect(visibleCopy).not.toMatch(/Rolling doğrula|kilitli M1|genişletilmiş post-hoc|tarihsel protokol|kilitli aday|Holm/i);
      expect(visibleCopy).not.toMatch(/2019[–-]2022|2023[–-]2025/);
      if (view.hash === "genel-bakis") {
        await expect(page.locator("#forecast-date")).toHaveAttribute("type", "date");
        const ssrCard = page.locator(".finding").filter({ hasText: "Güneş radyasyonu (SSR)" });
        await expect(ssrCard).toContainText("Model doğrulamasında");
        await expect(ssrCard).not.toContainText("bağımsız test");
      }
      if (view.hash === "tahmin-laboratuvari") {
        const lab = controls(page);
        await lab.panel.getByText("Gelişmiş ayarlar", { exact: true }).click();
        await expect(lab.period.locator("option")).toHaveText(["Bağımsız test", "Keşifsel karşılaştırma", "Model doğrulaması"]);
        await expect(lab.panel.locator(".forecast-advanced")).toContainText("2023–2025");
        await lab.panel.getByText("Gelişmiş ayarlar", { exact: true }).click();
      }
      if (view.hash === "gunes-radyasyonu") {
        await expect(page.getByText("Model doğrulaması sonuçları", { exact: true })).toBeVisible();
        await page.getByText("Girdiler ve değerlendirme kapsamı", { exact: true }).click();
        await expect(page.locator(".effect-definitions")).toContainText("2019–2022");
        await expect(page.locator(".effect-definitions")).not.toContainText("2023–2025");
      }
      if (view.hash === "bagimsiz-test") {
        await page.locator(".independent-statistics summary").click();
        await expect(page.getByRole("columnheader", { name: "Holm p", exact: true })).toBeVisible();
      }
    }
  });
}

test("forecast canvas and displayed values match the previous build", async ({ page, context }) => {
  const baselineURL = process.env.DEMO_BASELINE_URL;
  test.skip(!baselineURL, "Set DEMO_BASELINE_URL to compare with the previous production build.");
  const baseline = await context.newPage();
  await Promise.all([baseline.goto(baselineURL!), page.goto("./")]);
  for (const mode of ["Tek tahmin", "Saatlik tahminler"]) {
    const panels = [controls(baseline).panel, controls(page).panel];
    for (const [index, panel] of panels.entries()) {
      await expect(panel.locator(".forecast-chart canvas").first()).toBeVisible();
      const label = index === 0 && mode === "Saatlik tahminler" ? "Saatlik arşiv" : mode;
      await panel.getByRole("button", { name: label, exact: true }).click();
      await panel.page().mouse.move(0, 0);
      await expect(panel.locator(".forecast-chart")).toHaveAttribute("aria-label",
        mode === "Tek tahmin" ? /^Hedef UTC grafiği/ : /^Hedef UTC saatlerine/);
    }
    const snapshot = async (panel: Locator) => ({
      chart: await panel.locator(".forecast-chart canvas").evaluateAll((canvases: HTMLCanvasElement[]) =>
        canvases.map((canvas) => canvas.toDataURL())),
      values: await panel.locator("[data-testid^='value-'], [data-testid$='-time']").allTextContents(),
    });
    const previous = await snapshot(panels[0]);
    expect(previous.values).toHaveLength(6);
    await expect.poll(() => snapshot(panels[1])).toEqual(previous);
  }
});
