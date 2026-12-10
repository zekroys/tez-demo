import { useEffect, useState } from "react";
import {
  FOLLOWUP, HOUR, POSTHOC, ROLLING, endpoint, iso, recipeOf,
  type ArchiveForecast, type ArchiveSeries, type Evaluation, type Experiment, type Recipe,
} from "./archive";

export function archivedRecipes<T extends Experiment>(items: T[] | undefined): T[] {
  return items?.filter((item) => Boolean(item.year_segments) && item.model_family !== "persistence") ?? [];
}

export function matchingRecipe(item: Experiment, recipe: Recipe) {
  const dimensions = recipeOf(item);
  return dimensions.family === recipe.family && dimensions.window === recipe.window && dimensions.features === recipe.features;
}

const periods: Record<Evaluation, readonly [number, number]> = {
  [FOLLOWUP]: [2023, 2025], [POSTHOC]: [2023, 2025], [ROLLING]: [2019, 2022],
};
const PAGE = 31 * 24 * HOUR;

export async function nearestValidOrigin(experiment: Experiment, origin: string, signal: AbortSignal) {
  const [firstYear, lastYear] = periods[experiment.protocol];
  const first = Date.UTC(firstYear, 0, 1);
  const end = Date.UTC(lastYear + 1, 0, 1);
  const requested = Date.parse(origin);
  if (requested >= first && requested < end) {
    const response = await fetch(endpoint("forecast", { experiment_id: experiment.id, origin }), { signal });
    if (response.ok) {
      const { point }: ArchiveForecast = await response.json();
      if (point.common_eligible && point.prediction.value !== null) return point;
    } else if (response.status !== 404) throw new Error("Arşiv tahmini okunamadı.");
  }
  const anchor = Math.max(first, Math.min(end - 1, requested));
  const center = Math.max(first, Math.min(end - PAGE, anchor - PAGE / 2));
  const radii = Math.ceil((end - first) / PAGE);

  for (let radius = 0; radius <= radii; radius++) {
    const starts = radius === 0 ? [center] : [center - radius * PAGE, center + radius * PAGE];
    const pages = await Promise.all(starts.filter((start) => start >= first && start < end).map(async (start) => {
      const response = await fetch(endpoint("series", {
        experiment_id: experiment.id, from: iso(start), to: iso(Math.min(end, start + PAGE)),
      }), { signal });
      if (!response.ok) throw new Error("Arşivde geçerli tahmin tarihleri aranamadı.");
      const series = await response.json() as ArchiveSeries;
      return series.items.filter((point) => point.common_eligible && point.prediction.value !== null);
    }));
    const available = pages.flat();
    if (available.length) {
      return available.reduce((nearest, point) =>
        Math.abs(Date.parse(point.origin.utc) - requested) < Math.abs(Date.parse(nearest.origin.utc) - requested)
          ? point : nearest, available[0]);
    }
  }
}

export function useNearestArchive(experimentId: string | undefined, origin: string | undefined, firstYear: number, lastYear: number) {
  const first = Date.UTC(firstYear, 0, 1);
  const end = Date.UTC(lastYear + 1, 0, 1);
  const time = origin ? Date.parse(origin) : NaN;
  const backwards = time >= end;
  const key = experimentId && (time < first || backwards) ? [experimentId, time, first, end].join("/") : null;
  const [result, setResult] = useState<{ key: string; origin?: string; error?: boolean }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!key || !experimentId) return;
    const controller = new AbortController();
    async function search() {
      try {
        for (let offset = 0; offset < end - first; offset += PAGE) {
          const from = backwards ? Math.max(first, end - offset - PAGE) : first + offset;
          const to = backwards ? end - offset : Math.min(end, from + PAGE);
          const response = await fetch(endpoint("series", { experiment_id: experimentId!, from: iso(from), to: iso(to) }),
            { signal: controller.signal });
          if (!response.ok) throw new Error("Archive window unavailable");
          const { items }: ArchiveSeries = await response.json();
          const eligible = items.filter((item) => item.common_eligible && item.prediction.value !== null);
          const edge = backwards ? eligible.at(-1) : eligible[0];
          if (edge) {
            const day = edge.origin.utc.slice(0, 10);
            const sameHour = eligible.find((item) => item.origin.utc.slice(0, 10) === day &&
              Date.parse(item.origin.utc) % (24 * HOUR) === time % (24 * HOUR));
            if (!controller.signal.aborted) setResult({ key: key!, origin: (sameHour ?? edge).origin.utc });
            return;
          }
        }
        if (!controller.signal.aborted) setResult({ key: key! });
      } catch {
        if (!controller.signal.aborted) setResult({ key: key!, error: true });
      }
    }
    void search();
    return () => controller.abort();
  }, [key, experimentId, time, backwards, first, end, attempt]);

  return {
    pending: Boolean(key && result?.key !== key),
    origin: key && result?.key === key ? result.origin : undefined,
    error: Boolean(key && result?.key === key && result.error),
    retry: () => { setResult(undefined); setAttempt((value) => value + 1); },
  };
}
