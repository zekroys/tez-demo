import { FOLLOWUP, MODELS, WINDOWS, type ArchiveForecast, type Experiment, type Performance } from "./archive";

export type Metric = "mae" | "rmse" | "r2";
export const metricNames: Record<Metric, string> = { mae: "MAE", rmse: "RMSE", r2: "R²" };
export const references = { persistence: "Persistence", seasonal_24: "Seasonal Naive-24" } as const;
export type Reference = keyof typeof references;
export type Score = Pick<Performance, "mae" | "mse" | "rmse" | "r2" | "n" | "mask_id" | "source_id">;
export type RankedExperiment = Experiment & Score;
export interface MetricsResponse { experiment: Experiment; items: Performance[] }
export interface RankResponse { period: string; items: RankedExperiment[] }
export interface ScoreRow { id: string; label: string; score: Score; experiment?: Experiment }

export function experimentLabel(item: Experiment) {
  const label = MODELS[item.model_family] ?? item.model_family;
  if (item.protocol !== FOLLOWUP) return label;
  return label + (item.role === "selected" ? " · Seçilen" : " · Önceki referans");
}

export function recipeLabel(item: Pick<Experiment, "training_window" | "feature_set">) {
  return [WINDOWS[item.training_window ?? ""] ?? item.training_window, item.feature_set].filter(Boolean).join(" · ");
}

export function pooledRanking(models: RankedExperiment[], baseline: Performance[] | undefined, metric: Metric) {
  if (!models.length || !baseline) return { rows: [], comparable: false };
  const referenceRows = baseline.filter((row) => row.role in references);
  const matched = [...models, ...referenceRows];
  const comparable = models[0].n > 0 && matched.every((row) =>
    row.mask_id === models[0].mask_id && row.n === models[0].n);
  if (!comparable) return { rows: [], comparable };
  const rows: ScoreRow[] = [
    ...models.map((item) => ({ id: item.id, label: experimentLabel(item), score: item, experiment: item })),
    ...referenceRows.map((row) => ({ id: row.role, label: references[row.role as Reference], score: row })),
  ];
  const direction = metric === "r2" ? -1 : 1;
  return { comparable, rows: rows.filter(({ score }) => score[metric] !== null)
    .sort((a, b) => direction * (a.score[metric]! - b.score[metric]!)) };
}

export function commonPoints(records: ArchiveForecast[] | undefined, origin: string, horizon: number) {
  if (!records || records.length < 2) return false;
  const first = records[0].point;
  const target = Date.parse(origin) + horizon * 3_600_000;
  return first.outcome.actual !== null && Boolean(first.mask_id) && records.every(({ point }) =>
    point.origin.utc === origin && Date.parse(point.target.utc) === target && point.horizon_hours === horizon &&
    point.common_eligible && point.prediction.value !== null && point.outcome.actual === first.outcome.actual &&
    point.mask_id === first.mask_id && point.references.persistence.value === first.references.persistence.value &&
    point.references.seasonal_24.value === first.references.seasonal_24.value);
}
