import { useState } from "react";
import { count, decimal, endpoint, MODELS, POLLUTANTS, ROLLING, useArchive, WINDOWS,
  type Horizon, type Pollutant, type Source, type Theme } from "./archive";
import { AnalysisChart } from "./charts";
import { metricNames, type Metric, type RankResponse } from "./comparison-data";
import { analysisHorizons, featureSets, Filter, MetricFilter, metricUnit, metricValue, MetricsTable, modelFamilies,
  PollutantFilter, SourceList } from "./analysis-fields";
import { ErrorMessage, Loading } from "./overview";

const windows = Object.keys(WINDOWS);
type WindowCounts = Record<string, number>;
type WindowsResult = { family: string; pollutant: Pollutant; horizon: Horizon;
  best_window: string; all_history: number; last_5_calendar_years: number; last_10_calendar_years: number };
type Analysis<T> = { items: T[]; source: Source; total: number };
const labels = Object.keys(POLLUTANTS) as Pollutant[];

function median(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function TrainingHistory({ theme }: { theme: Theme }) {
  const [pollutant, setPollutant] = useState<Pollutant>("no2");
  const [family, setFamily] = useState("xgboost");
  const [horizon, setHorizon] = useState<Horizon>(6);
  const [metric, setMetric] = useState<Metric>("mae");
  const [feature, setFeature] = useState("M1");
  const tallies = useArchive<Analysis<WindowCounts>>(endpoint("analysis", { protocol: ROLLING, topic: "window_counts" }));
  const outcomes = useArchive<Analysis<WindowsResult>>(endpoint("analysis", { protocol: ROLLING, topic: "windows", limit: 200 }));
  const detail = useArchive<RankResponse & { sources: Record<string, Source> }>(endpoint("ranking", {
    protocol: ROLLING, pollutant, horizon_hours: horizon, model_family: family, feature_set: feature, metric,
  }));
  const totals = Object.fromEntries(windows.map((window) => [window,
    tallies.data?.items.reduce((sum, item) => sum + (item[window] ?? 0), 0) ?? 0]));
  const total = Object.values(totals).reduce((sum, value) => sum + value, 0);
  const rows = windows.map((window) => ({ item: detail.data?.items.find((item) => item.training_window === window), window }));
  const common = rows.every(({ item }) => !!item && item.mask_id === rows[0].item?.mask_id && item.n === rows[0].item?.n && item.n > 0);
  const best = detail.data?.items.find((item) => item[metric] !== null);
  const allHistory = rows.at(-1)?.item?.mae;
  const contrast = (key: "last_5_calendar_years" | "last_10_calendar_years") => {
    const values = outcomes.data?.items.filter((row) => row.all_history > 0)
      .map((row) => 100 * (row[key] / row.all_history - 1)) ?? [];
    return values.length ? decimal(median(values), 2) : "—";
  };

  return <div className="comparisons-page analysis-page">
    <header className="lab-intro"><h1>Eğitim geçmişi</h1>
      <p>Daha fazla geçmiş veri kullanmak her zaman daha başarılı tahmin sağlar mı?</p></header>
    <section className="panel comparison-section" aria-labelledby="training-general">
      <div className="comparison-heading"><h2 id="training-general">En düşük MAE veren eğitim pencereleri</h2></div>
      <p className="summary-context">M1 · Aynı model ailesi, kirletici ve ufuk içinde</p>
      {tallies.error ? <ErrorMessage error={tallies.error} retry={tallies.retry} /> : tallies.pending ? <Loading>Pencere sayımları yükleniyor</Loading> :
        total ? <>
          <figure className="training-tallies" aria-label={`${total} karşılaştırmada en düşük MAE veren pencereler`}>
            {windows.map((window) => <div className="training-tally" key={window}>
              <span>{WINDOWS[window]}</span><span className="training-meter" aria-hidden="true"><i style={{ width: 100 * totals[window] / total + "%" }} /></span>
              <strong>{totals[window]}/{total}</strong><span>%{decimal(100 * totals[window] / total, 1)}</span>
            </div>)}
          </figure>
          <p className="analysis-note"><strong>Hayır.</strong> En düşük hata farklı eğitim pencerelerinde görüldü. Bu dağılım, arşivdeki eşleştirilmiş M1 deneylerini özetler.</p>
          {outcomes.data && <p className="analysis-note">Tüm geçmişe göre medyan göreli MAE farkı 5 yıllık pencerede %{contrast("last_5_calendar_years")},
            10 yıllık pencerede %{contrast("last_10_calendar_years")}. Negatif fark daha düşük hata demektir.</p>}
        </> : <p className="chart-notice">Kayıtlı pencere sayımı bulunamadı.</p>}
    </section>
    <section className="panel comparison-section" aria-labelledby="training-detail">
      <div className="comparison-heading"><h2 id="training-detail">Eğitim pencerelerini karşılaştır</h2>
        <div className="forecast-controls">
          <PollutantFilter value={pollutant} change={setPollutant} />
          <Filter label="Model ailesi" value={family} change={setFamily} options={modelFamilies.map(([value, name]) => ({ value, name }))} />
          <Filter label="Tahmin ufku" value={horizon} change={(value) => setHorizon(Number(value) as Horizon)}
            options={analysisHorizons.map((value) => ({ value, name: value + " saat" }))} />
          <MetricFilter value={metric} change={setMetric} />
        </div></div>
      <details className="advanced-settings comparison-advanced"><summary>Gelişmiş ayarlar</summary>
        <div className="forecast-controls"><Filter label="Özellik seti" value={feature} change={setFeature}
          options={featureSets.map((value) => ({ value, name: value }))} /></div>
        <p>2019–2022 Rolling doğrulama · M1. Üç pencerenin ortak saatleri ve birleştirilmiş dört yıllık metrikleri kullanılır.</p>
      </details>
      {detail.error ? <ErrorMessage error={detail.error} retry={detail.retry} /> : detail.pending ? <Loading>Deneyler yükleniyor</Loading> :
        common ? <>
          <p className="summary-context">{POLLUTANTS[pollutant]} · {MODELS[family]} · {horizon} saat · {feature} · {count(rows[0].item!.n)} ortak saat</p>
          <AnalysisChart points={rows.map(({ window, item }) => ({ label: WINDOWS[window], value: item![metric], n: item!.n }))}
            kind="horizontal" metric={metricNames[metric]} unit={metricUnit(metric)} theme={theme} />
          {best && <p className="analysis-note">Bu koşulda {metric === "r2" ? "en yüksek" : "en düşük"} {metricNames[metric]} değeri
            {" "}{WINDOWS[best.training_window!]} penceresinde görüldü ({metricValue(best[metric], metric)} {metricUnit(metric)}).
            Pencereler arasındaki bu kıyas için kayıtlı bir anlamlılık testi gösterilmiyor.</p>}
          <details className="metric-details"><summary>Metrikler, hata farkı ve kaynaklar</summary>
            <MetricsTable rows={rows.map(({ item, window }) => ({ ...item!, label: WINDOWS[window] }))}
              caption="Birleştirilmiş metrikler · MAE ve RMSE µg/m³, R² boyutsuz" />
            {allHistory != null && <p className="analysis-note">Tüm geçmişe göre işaretli MAE farkı
              {" "}{rows.slice(0, 2).map(({ item, window }) => `${WINDOWS[window]} ${decimal(item!.mae === null ? null : item!.mae - allHistory, 3)} µg/m³`).join(" · ")}.</p>}
            <SourceList sources={detail.data?.sources} />
          </details>
        </> : <p className="chart-notice" role="status">Üç pencere için aynı değerlendirme örneklemi bulunamadı.</p>}
    </section>
    <section className="panel comparison-section" aria-labelledby="training-scenarios">
      <div className="comparison-heading"><h2 id="training-scenarios">Kirletici ve ufka göre pencere sonuçları</h2></div>
      <p className="summary-context">M1 · İlk üç sütun dokuz aile içindeki birincilik sayılarıdır. Son sütun seçili aileyi gösterir.</p>
      {outcomes.error ? <ErrorMessage error={outcomes.error} retry={outcomes.retry} /> : outcomes.pending ? <Loading>Senaryolar yükleniyor</Loading> :
        <div className="comparison-table-wrap" tabIndex={0} role="region" aria-label="Eğitim penceresi senaryo tablosu">
          <table className="comparison-table training-scenario-table"><thead><tr><th>Kirletici</th><th>Ufuk</th>
            {windows.map((window) => <th key={window}>{WINDOWS[window]}</th>)}<th>{MODELS[family]}</th></tr></thead>
            <tbody>{labels.flatMap((key) => analysisHorizons.map((horizon) => {
              const matches = outcomes.data?.items.filter((row) => row.pollutant === key && row.horizon === horizon) ?? [];
              const model = matches.find((row) => row.family === family);
              return <tr key={key + horizon}><th scope="row">{POLLUTANTS[key]}</th><td>{horizon} sa</td>
                {windows.map((window) => <td key={window}>{matches.length ? matches.filter((row) => row.best_window === window).length : "—"}</td>)}
                <td>{model ? WINDOWS[model.best_window] : "—"}</td></tr>;
            }))}</tbody></table></div>}
    </section>
  </div>;
}
