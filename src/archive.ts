import { useEffect, useState } from "react";

export const FOLLOWUP = "locked-m1-followup-8";
export const POSTHOC = "posthoc-m1-transfer-2023-2025-v1";
export const ROLLING = "rolling-ssr-matrix-12.4";
export const OBSERVATIONS = "madrid-casa-de-campo-era5";
export const HOUR = 3_600_000;
export const POLLUTANTS = { no2: "NO₂", o3: "O₃", pm10: "PM₁₀", pm25: "PM₂.₅" } as const;
export type Pollutant = keyof typeof POLLUTANTS;
export type Horizon = 1 | 6 | 24;
export type Evaluation = typeof FOLLOWUP | typeof ROLLING | typeof POSTHOC;
export const EVALUATION_LABELS: Record<Evaluation, string> = {
  [ROLLING]: "Model doğrulaması",
  [FOLLOWUP]: "Bağımsız test",
  [POSTHOC]: "Keşifsel karşılaştırma",
};

export const EVALUATION_METHODS: Record<Evaluation, string> = {
  [ROLLING]: "2019–2022’de yıllar sırayla değerlendirme için ayrıldı. Modeller aynı saatlerde karşılaştırıldı.",
  [FOLLOWUP]: "2019–2022 doğrulamasında seçilen M1 modelleri ve önceki referanslar 2023–2025’te karşılaştırıldı. Bu dönem eğitim ve model seçimine katılmadı.",
  [POSTHOC]: "Dokuz model ailesi, 2019–2022’de seçilen kendi M1 eğitim penceresiyle 2023–2025’in ortak saatlerinde karşılaştırıldı. Bu karşılaştırma sonradan yapıldı.",
};

export type Theme = "light" | "dark";

const cacheLimit = 120;
const archiveResponseCache = new Map<string, unknown>();
const archiveBatchCache = new Map<string, unknown>();

function cached<T>(cache: Map<string, unknown>, key: string) {
  if (!cache.has(key)) return { hit: false as const };
  const value = cache.get(key) as T;
  cache.delete(key);
  cache.set(key, value);
  return { hit: true as const, value };
}

function remember(cache: Map<string, unknown>, key: string, value: unknown) {
  cache.delete(key);
  if (cache.size >= cacheLimit) {
    const oldest = cache.keys().next().value as string | undefined;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

export const WINDOWS: Record<string, string> = {
  last_5_calendar_years: "5 yıl", last_10_calendar_years: "10 yıl", all_history: "Tüm geçmiş",
};
export const MODELS: Record<string, string> = {
  xgboost: "XGBoost", lightgbm: "LightGBM", random_forest: "Random Forest", catboost: "CatBoost",
  extra_trees: "Extra Trees", scalable_svr: "Scalable SVR", lstm: "LSTM", gru: "GRU",
  sarima_sarimax: "SARIMA/SARIMAX", persistence: "Persistence",
};
export const CATEGORIES = {
  high_observed: "Yüksek konsantrasyon", rapid_change: "Hızlı değişim",
  beats_references: "Referanslara göre kazanım", meteorology_gain: "Meteoroloji katkısı",
  model_failure: "Yüksek model hatası", day_ahead_value: "24 saatlik tahmin",
} as const;
export type Category = keyof typeof CATEGORIES;

export interface Source {
  id: number;
  path: string;
  sha256: string;
}
export interface ProtocolInfo {
  id: string;
  source_version: string;
  experiments?: number;
  years?: [number, number];
}
export interface Catalog {
  data_version: string;
  protocols: ProtocolInfo[];
  pollutants: Pollutant[];
  horizon_hours: Horizon[];
  station: { name: string; code: string };
  counts: { rolling_cells: number; rolling_prediction_rows: number };
  units: Record<string, string>;
}
export interface Timestamp { utc: string; madrid: string; madrid_fold: number }
export interface Observation {
  time: Timestamp;
  pollutants: Record<Pollutant, number | null>;
}
export interface Observations { items: Observation[]; sources: Record<string, Source> }
export interface Experiment {
  id: string;
  protocol: Evaluation;
  pollutant: Pollutant;
  horizon_hours: Horizon;
  model_family: string;
  training_window: string | null;
  feature_set: string | null;
  role: string;
  year_segments?: number;
}
export interface ExperimentList { items: Experiment[] }
export interface LockedSelections {
  items: { pollutant: Pollutant; horizon_hours: Horizon; family: string; training_window: string; feature_set: string }[];
}
export type Recipe = Partial<{ family: string; window: string; features: string }>;
export const recipeOf = (item: Experiment): Recipe => ({
  family: item.model_family ?? undefined, window: item.training_window ?? undefined, features: item.feature_set ?? undefined,
});
export interface Performance {
  period: string; role: string; source_id: number; n: number; mask_id: string; mae: number | null; rmse: number | null;
  mse: number | null; r2: number | null; bias: number | null; coverage: number | null;
  skill_persistence: number | null; skill_seasonal_24: number | null;
}
export interface ForecastPoint {
  mask_id: string;
  origin: Timestamp;
  target: Timestamp;
  horizon_hours: Horizon;
  common_eligible: boolean;
  eligibility_reasons: string[];
  prediction: { value: number | null; source_type: "archive"; source_id: number };
  references: Record<"persistence" | "seasonal_24", { value: number | null; observation_start_utc: string }>;
  outcome: { actual: number | null; available_at_origin: false };
}
export interface ArchiveSeries {
  experiment: Experiment;
  unit: string;
  items: ForecastPoint[];
  sources: Record<string, Source>;
}
export interface ArchiveForecast {
  experiment: Experiment;
  point: ForecastPoint;
}
export interface HistoricalCase {
  id: string;
  category: Category;
  selection: { exploratory: boolean; selection_value: number; previous_target_actual?: number | null;
    error?: number; best_reference_error?: number };
  sample: ArchiveForecast;
  paired_sample?: ArchiveForecast;
}
export interface Cases { total: number; items: HistoricalCase[] }
export interface Findings {
  rolling: {
    protocol: typeof ROLLING;
    weather: { improved: number; configurations: number; median_mae_pct: number };
    ssr: { median_mae_pct: number };
    no2_6h: { n: number; improved: number; holm_both_improved: number };
    m1_window_wins: Record<string, number>;
    sources: number[];
  };
  followup: {
    protocol: typeof FOLLOWUP;
    n: number;
    new_recipes: number;
    improvement_retained: number;
    holm_both_improved: number;
    sources: number[];
  };
  publication: { source: number; evidence_dataset: string };
}

export function endpoint(path: string, params: Record<string, string | number> = {}) {
  const query = new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)]));
  const encoded = query.toString();
  return "/api/" + path + (encoded ? "?" + encoded : "");
}

export function useArchiveBatch<T>(paths: string[] | null) {
  const key = paths?.length ? JSON.stringify(paths) : "";
  const [result, setResult] = useState<{ key: string; data?: T[]; error?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!key) return;
    const cachedData = attempt === 0 ? cached<T[]>(archiveBatchCache, key) : { hit: false as const };
    if (cachedData.hit) {
      setResult({ key, data: cachedData.value });
      return;
    }
    const control = new AbortController();
    const urls: string[] = JSON.parse(key);
    Promise.all(urls.map(async (url) => {
      const response = await fetch(url, { signal: control.signal });
      if (!response.ok) throw new Error("Archive request failed");
      return response.json() as Promise<T>;
    })).then((data) => {
      if (!control.signal.aborted) {
        remember(archiveBatchCache, key, data);
        setResult({ key, data });
      }
    }).catch(() => {
      if (!control.signal.aborted) setResult({ key, error: true });
    });
    return () => control.abort();
  }, [key, attempt]);
  return {
    data: result?.key === key ? result.data : undefined,
    error: result?.key === key && result.error ? "Yerel karşılaştırma verileri yüklenemedi." : undefined,
    pending: Boolean(key && result?.key !== key),
    retry: () => { setResult(undefined); setAttempt((value) => value + 1); },
  };
}

export function useArchive<T>(path: string | null) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: T; error?: string }>();
  const key = path ? path + "@" + attempt : "";

  useEffect(() => {
    if (!path) return;
    const requestPath = path;
    const cachedData = attempt === 0 ? cached<T>(archiveResponseCache, requestPath) : { hit: false as const };
    if (cachedData.hit) {
      setResult({ key, data: cachedData.value });
      return;
    }
    const control = new AbortController();
    async function load() {
      try {
        const response = await fetch(requestPath, { signal: control.signal });
        if (!response.ok) throw new Error(response.status === 404
          ? "Bu seçim için kayıt yok."
          : "Veriler yüklenemedi.");
        const data: T = await response.json();
        if (!control.signal.aborted) {
          remember(archiveResponseCache, requestPath, data);
          setResult({ key, data });
        }
      } catch (error) {
        if (!control.signal.aborted) {
          setResult({ key, error: error instanceof TypeError
            ? "Verilere ulaşılamadı."
            : "Veriler yüklenemedi." });
        }
      }
    }
    void load();
    return () => control.abort();
  }, [path, key]);

  return {
    data: result?.key === key ? result.data : undefined,
    error: result?.key === key ? result.error : undefined,
    pending: Boolean(path && result?.key !== key),
    retry: () => setAttempt((value) => value + 1),
  };
}

const integer = new Intl.NumberFormat("tr-TR");
export const count = (value: number) => integer.format(value);
export function decimal(value: number | null | undefined, digits = 1, min = digits) {
  return value == null ? "—" : value.toLocaleString("tr-TR", {
    minimumFractionDigits: min, maximumFractionDigits: digits,
  });
}
const fullDay = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const shortDay = new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "short", timeZone: "UTC" });
const hour = new Intl.DateTimeFormat("tr-TR", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
export const dayLabel = (value: string | number) => fullDay.format(new Date(value));
export const shortDate = (value: string | number) => shortDay.format(new Date(value));
export const hourLabel = (value: string | number) => hour.format(new Date(value));
export const timeLabel = (value: string | number) => shortDate(value) + " " + hourLabel(value);
export const iso = (value: number) => new Date(value).toISOString().replace(".000Z", "Z");
export const yearsLabel = (years: readonly number[]) => years.join("–");
export const archiveHour = (day: string, time = "10:00:00") => day + "T" + time + "Z";

export function forecastRange(day: string, years: readonly [number, number], horizon: Horizon) {
  const pivot = Date.parse(archiveHour(day));
  // Include the source hour in the target-axis window even for 24-hour forecasts.
  const from = Math.max(Date.UTC(years[0], 0, 1), pivot - (32 + horizon) * HOUR);
  const to = Math.min(Date.UTC(years[1] + 1, 0, 1), pivot + 36 * HOUR);
  return { from: iso(from), to: iso(to) };
}

export function clampDay(day: string, years: readonly [number, number]) {
  const first = years[0] + "-01-01";
  const last = years[1] + "-12-31";
  return day < first ? first : day > last ? last : day;
}
