import { decimal, endpoint, FOLLOWUP, MODELS, POLLUTANTS, ROLLING, useArchive, useArchiveBatch, WINDOWS,
  type Evaluation, type Horizon, type LockedSelections, type Pollutant } from "./archive";
import { type MetricsResponse } from "./comparison-data";
import { ErrorMessage, Loading } from "./overview";

type Scenario = { pollutant: Pollutant; horizon_hours: Horizon };
type RollingWinner = Scenario & { model_family: string; training_window: string; scenario: string; mae: number; n: number };
type FollowupResult = Scenario & {
  selected_family: string; selected_window: string; selected_mae: number;
  historical_family: string; historical_window: string | null; historical_reference_mae: number; persistence_mae: number;
};
const pollutants = Object.keys(POLLUTANTS) as Pollutant[];

export function ScenarioSummary({ protocol }: { protocol: Evaluation }) {
  const rolling = protocol === ROLLING;
  const manifest = useArchive<LockedSelections>(endpoint("analysis", { protocol: ROLLING, topic: "rolling_selection" }));
  const wins = useArchive<{ items: RollingWinner[] }>(rolling ? endpoint("analysis", { protocol, topic: "winning_recipes" }) : null);
  const follow = useArchive<{ items: FollowupResult[] }>(rolling ? null : endpoint("analysis", { protocol, topic: "followup" }));
  const baseline = useArchiveBatch<MetricsResponse>(wins.data?.items.map((item) => endpoint("metrics", {
    protocol: ROLLING, pollutant: item.pollutant, horizon_hours: item.horizon_hours, model_family: item.model_family,
    training_window: item.training_window, feature_set: item.scenario, role: "model",
  })) ?? null);
  const error = manifest.error ?? wins.error ?? follow.error ?? baseline.error;
  const pending = manifest.pending || wins.pending || follow.pending || baseline.pending;
  const retry = manifest.error ? manifest.retry : wins.error ? wins.retry : follow.error ? follow.retry : baseline.retry;
  const rows = pollutants.flatMap((pollutant) => ([1, 6, 24] as const).map((horizon) => {
    const same = (row: Scenario) => row.pollutant === pollutant && row.horizon_hours === horizon;
    const locked = manifest.data?.items.find(same);
    const rollingIndex = wins.data?.items.findIndex(same) ?? -1;
    const win = wins.data?.items[rollingIndex];
    const comparison = follow.data?.items.find(same);
    const useHistorical = comparison && comparison.historical_reference_mae < comparison.selected_mae &&
      comparison.historical_family !== "persistence";
    const rows = baseline.data?.[rollingIndex]?.items;
    const model = rows?.find((item) => item.role === "prediction");
    const reference = rows?.find((item) => item.role === "persistence" && item.mask_id === model?.mask_id && item.n === win?.n);
    const sourceMatches = model && win && model.mae !== null && Math.abs(model.mae - win.mae) < 1e-8 && model.n === win.n;
    return {
      pollutant, horizon, locked,
      family: rolling ? (sourceMatches ? win.model_family : undefined) : useHistorical ? comparison.historical_family : comparison?.selected_family,
      window: rolling ? win?.training_window : useHistorical ? comparison.historical_window : comparison?.selected_window,
      feature: rolling ? win?.scenario : "M1",
      role: rolling ? "" : useHistorical ? " · Tarihsel" : comparison?.selected_mae === comparison?.historical_reference_mae
        ? " · Eşit MAE" : " · Kilitli",
      mae: rolling ? (sourceMatches ? win.mae : undefined) : useHistorical ? comparison.historical_reference_mae : comparison?.selected_mae,
      reference: rolling ? (sourceMatches ? reference?.mae : undefined) : comparison?.persistence_mae,
    };
  }));

  return <section className="panel comparison-section" aria-labelledby="summary-title">
    <div className="comparison-heading"><h2 id="summary-title">12 senaryoda başarı özeti</h2></div>
    <details className="metric-details"><summary>Senaryo tablosunu incele</summary>
    <p className="summary-context">{rolling ? "2019–2022 Rolling doğrulama · Arşivdeki tüm eğitim pencereleri ve özellik setlerinde en düşük MAE."
      : "2023–2025 Kilitli M1 takibi · Arşivlenmiş model tarifleri arasında gözlenen en düşük MAE."} Kilitli seçimler takip başlamadan belirlendi.</p>
    {error ? <ErrorMessage error={error} retry={retry} /> : pending ? <Loading>Senaryo özeti yükleniyor</Loading> :
      <><p className="scenario-scroll-hint">Kazanım ve kilitli model sütunlarını görmek için tabloyu yana kaydırın.</p>
      <div className="comparison-table-wrap" tabIndex={0} role="region" aria-label="On iki senaryo tablosu"><table className="comparison-table scenario-table">
        <thead><tr><th>Kirletici</th><th>Ufuk</th><th>En düşük gözlenen MAE</th><th>MAE (µg/m³)</th>
          <th>Persistence’a göre kazanım</th><th>Önceden kilitlenen M1</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.pollutant + row.horizon}>
          <th scope="row">{POLLUTANTS[row.pollutant]}</th><td>{row.horizon} sa</td>
          <td>{row.family ? <>{MODELS[row.family]}{row.role}<small>{WINDOWS[row.window ?? ""]} · {row.feature}</small></> : "—"}</td>
          <td>{decimal(row.mae, 3)}</td><td>{row.mae != null && row.reference ? "%" + decimal(100 * (1 - row.mae / row.reference), 2) : "—"}</td>
          <td>{row.locked ? <>{MODELS[row.locked.family]}<small>{WINDOWS[row.locked.training_window]} · {row.locked.feature_set}</small></> : "—"}</td>
        </tr>)}</tbody>
      </table></div></>}
    </details>
  </section>;
}
