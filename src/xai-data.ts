import { FOLLOWUP, POLLUTANTS, endpoint, type Horizon, type Pollutant, type Source } from "./archive";

export type XaiTable<T> = { items: T[]; total: number; source: Source };
export type XaiRecipe = {
  candidate_id: string; family: string; pollutant: Pollutant; horizon_hours: Horizon; training_window: string;
};
export type Diagnostics = XaiRecipe & {
  method: string; n: number; background_n: number; permutation_n: number;
  max_additivity_error: number; max_prediction_replay_error: number;
};
export type GlobalFeature = XaiRecipe & {
  method: string; feature: string; stream: string; group: string; lag: number | null;
  mean_abs_attribution: number; mean_signed_attribution: number; rank_within_stream: number;
};
export type GroupImpact = XaiRecipe & {
  scope: string; group: string; repeats: number; n: number; base_mae: number;
  delta_mae_mean: number; relative_mae_increase_pct: number; relative_mc_sd_pct: number;
};
export type SequencePeriod = XaiRecipe & { from_lag: number; to_lag: number; sum_mean_abs: number; sequential_share_pct: number };
export type LocalSample = XaiRecipe & {
  datetime_utc: string; band: string; prediction: number; reference_prediction: number; actual: number;
  rank: number; input: string; stream: string; group: string; attribution: number; value: number; method: string;
};
export type LocalRecord = {
  items: { recipe: string; origin_utc: string; attribution: { method: string; origin_utc: string;
    target_utc: string; actual: number; prediction: number; base: number } }[];
  sources: Record<string, Source>;
};

export const xaiPath = (topic: string, params: Record<string, string | number> = {}) =>
  endpoint("analysis", { protocol: FOLLOWUP, topic, ...params });

export const groupNames: Record<string, string> = {
  history: "Kirletici geçmişi", weather: "Meteoroloji", calendar: "Takvim",
  calendar_date: "Takvim tarihi", daily_clock: "Gün saati", long_lags: "Uzun gecikmeler", short_lags: "Kısa gecikmeler",
  rolling: "Kayan ortalamalar", rain: "Yağış", thermodynamic: "Sıcaklık, nem ve basınç", wind: "Rüzgâr",
};

const names: Record<string, string> = {
  temperature_c: "Sıcaklık", relative_humidity_pct: "Bağıl nem", surface_pressure_hpa: "Yüzey basıncı",
  total_precipitation_mm: "Yağış", wind_speed_ms: "Rüzgâr hızı", wind_direction_deg_from: "Rüzgâr yönü",
  wind_direction_sin: "Rüzgâr yönü (sin)", wind_direction_cos: "Rüzgâr yönü (cos)",
  hour: "UTC saati", weekday: "Haftanın günü", month: "Ay", season: "Mevsim",
  hour_sin: "Günlük döngü (sin)", hour_cos: "Günlük döngü (cos)",
  weekday_sin: "Haftalık döngü (sin)", weekday_cos: "Haftalık döngü (cos)",
  month_sin: "Yıllık döngü (sin)", month_cos: "Yıllık döngü (cos)", ...POLLUTANTS,
};

export function featureName(key: string) {
  const trailing = /^([a-z0-9_]+?)_(lag|rolling_mean)_([0-9]+)h$/.exec(key);
  if (trailing) {
    const [, field, kind, hours] = trailing;
    return `${names[field] ?? field} · ${hours} sa ${kind === "lag" ? "gecikme" : "ortalama"}`;
  }
  const coordinate = /^(.*?) \[t([+-]\d+)\]$/.exec(key);
  if (coordinate) return (names[coordinate[1]] ?? coordinate[1]) + " · " + lagLabel(Number(coordinate[2]));
  return names[key] ?? key;
}

export const lagLabel = (lag: number) => lag === 0 ? "t" : "t−" + Math.abs(lag);

export function sequenceProfile(features: GlobalFeature[], periods: SequencePeriod[]) {
  if (!periods.length) return [];
  const steps = new Map<number, { sum: number; channels: Set<string> }>();
  for (const row of features) {
    if (row.stream !== "sequence" || row.lag === null || !Number.isInteger(row.lag) || row.method !== "Integrated Gradients") continue;
    const step = steps.get(row.lag) ?? { sum: 0, channels: new Set<string>() };
    if (step.channels.has(row.feature)) return [];
    step.sum += row.mean_abs_attribution;
    step.channels.add(row.feature);
    steps.set(row.lag, step);
  }
  const expectedLags = periods.flatMap((row) => Array.from({ length: row.to_lag - row.from_lag + 1 }, (_, i) => row.from_lag + i));
  const count = steps.get(0)?.channels.size;
  if (!count || steps.size !== expectedLags.length || new Set(expectedLags).size !== steps.size ||
      expectedLags.some((lag) => steps.get(lag)?.channels.size !== count)) return [];
  for (const period of periods) {
    const sum = expectedLags.filter((lag) => lag >= period.from_lag && lag <= period.to_lag)
      .reduce((total, lag) => total + steps.get(lag)!.sum, 0);
    if (Math.abs(sum - period.sum_mean_abs) > 1e-8) return [];
  }
  const total = [...steps.values()].reduce((sum, step) => sum + step.sum, 0);
  return total > 0 ? [...steps].sort(([x], [y]) => x - y).map(([lag, step]) =>
    ({ label: lagLabel(lag), value: 100 * step.sum / total })) : [];
}

export const originOf = (row: LocalSample) => row.datetime_utc.replace(" ", "T") + "Z";
