import { useEffect, useState } from "react";
import { archiveHour, count, dayLabel, decimal, endpoint, FOLLOWUP, HOUR, hourLabel, iso, MODELS, POLLUTANTS, POSTHOC,
  ROLLING, timeLabel, useArchive, useArchiveBatch, WINDOWS,
  type ArchiveForecast, type Evaluation, type Experiment, type ExperimentList, type Horizon,
  type Observation, type Observations, type Pollutant } from "./archive";
import { colors, comparisonColors, ComparisonPlot } from "./charts";
import { commonPoints, experimentLabel, metricNames, pooledRanking, recipeLabel, references,
  type Metric, type MetricsResponse, type RankResponse, type RankedExperiment, type Reference, type ScoreRow } from "./comparison-data";
import { archivedRecipes, useNearestArchive } from "./laboratory";
import { DateField, ErrorMessage, Loading } from "./overview";
import { ScenarioSummary } from "./scenario-summary";

const unit = "µg/m³";
const years = { [ROLLING]: [2019, 2022], [FOLLOWUP]: [2023, 2025], [POSTHOC]: [2023, 2025] } as const;
const horizons = [1, 6, 24] as const;
const featureSets = ["M0", "M1", "M1+SSR"];
const hours = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0") + ":00");
const forecastDefault = "2020-12-01T10:00:00Z";
const posthocDefault = "2025-10-06T15:00:00Z";
type Theme = "light" | "dark";
type Settings = { window: string; feature: string };
type Trial = { block_hours: number; p_holm: number; reject_holm: boolean; delta_mae: number; n: number };

export function ModelComparisons({ theme, posthocAvailable }: { theme: Theme; posthocAvailable?: boolean }) {
  const [pollutant, setPollutant] = useState<Pollutant>("no2");
  const [horizon, setHorizon] = useState<Horizon>(6);
  const [metric, setMetric] = useState<Metric>("mae");
  const [protocol, setProtocol] = useState<Evaluation>(POSTHOC);
  const [settings, setSettings] = useState<Record<Evaluation, Settings>>({
    [ROLLING]: { window: "last_10_calendar_years", feature: "M1" },
    [FOLLOWUP]: { window: "", feature: "M1" },
    [POSTHOC]: { window: "", feature: "M1" },
  });
  const [origin, setOrigin] = useState(posthocDefault);
  useEffect(() => {
    if (posthocAvailable === false && protocol === POSTHOC) {
      setProtocol(ROLLING);
      setOrigin(forecastDefault);
    }
  }, [posthocAvailable, protocol]);
  const [firstYear, lastYear] = years[protocol];
  const preferred = settings[protocol];
  const catalog = useArchive<ExperimentList>(endpoint("experiments", {
    protocol, ...(protocol === ROLLING ? { pollutant } : {}), limit: 500,
  }));
  const archived = archivedRecipes(catalog.data?.items);
  const available = archived.filter((item) => item.pollutant === pollutant);
  const cohort = available.filter((item) => item.horizon_hours === horizon);
  const active = preferred.window && catalog.data && !cohort.some((item) =>
    item.training_window === preferred.window && item.feature_set === preferred.feature)
    ? { ...preferred, window: protocol === ROLLING ? cohort.find((item) => item.feature_set === preferred.feature)?.training_window ?? "" : "" }
    : preferred;
  const filters = { protocol, pollutant, horizon_hours: horizon, feature_set: active.feature,
    ...(active.window ? { training_window: active.window } : {}) };
  const candidates = cohort.filter((item) => (!active.window || item.training_window === active.window) &&
    item.feature_set === active.feature);
  const roll = useArchive<RankResponse>(protocol !== FOLLOWUP && candidates.length ? endpoint("ranking", filters) : null);
  const pooled = useArchiveBatch<MetricsResponse>(protocol === FOLLOWUP ? candidates.map((item) =>
    endpoint("metrics", { experiment_id: item.id })) : roll.data?.items.slice(0, 1).map((item) =>
      endpoint("metrics", { experiment_id: item.id })) ?? null);
  const models = protocol !== FOLLOWUP ? roll.data?.items ?? [] : (pooled.data ?? []).flatMap(({ experiment, items }) => {
    const score = items.find((item) => item.role === "prediction");
    return score ? [{ ...experiment, ...score, role: experiment.role }] : [];
  });
  const baseline = pooled.data?.[0]?.items;
  const ranking = pooledRanking(models, baseline, metric);
  const historicalPersistence = catalog.data?.items.some((item) => item.pollutant === pollutant && item.horizon_hours === horizon &&
    item.role === "historical_reference" && item.model_family === "persistence");
  const hasTestPair = protocol === FOLLOWUP && models.some((item) => item.role === "selected") &&
    (models.some((item) => item.role === "historical_reference") || historicalPersistence);
  const significance = useArchive<{ items: Trial[] }>(hasTestPair && metric === "mae" && ranking.comparable ?
    endpoint("analysis", { protocol, topic: "significance", "f.pollutant": pollutant, "f.horizon_hours": horizon }) : null);
  const loading = catalog.pending || roll.pending || pooled.pending;
  const error = catalog.error ?? roll.error ?? pooled.error;
  const retry = catalog.error ? catalog.retry : roll.error ? roll.retry : pooled.retry;
  const chartReady = !loading && !error && models.length === candidates.length && ranking.comparable && ranking.rows.length >= 2;
  const windowOptions = cohort.filter((item) => item.feature_set === active.feature);
  const featureOptions = cohort.filter((item) => !active.window || item.training_window === active.window);
  const format = (value: number | null) => decimal(value, metric === "r2" ? 4 : 3);
  const metricUnit = metric === "r2" ? "boyutsuz" : unit;
  const setAdvanced = (patch: Partial<Settings>) => setSettings((current) =>
    ({ ...current, [protocol]: { ...current[protocol], ...patch } }));

  return <div className="comparisons-page">
    <header className="lab-intro"><h1>Model karşılaştırmaları</h1></header>
    <section className="panel comparison-section" aria-labelledby="ranking-title">
      <div className="comparison-heading"><h2 id="ranking-title">Model performansı</h2>
        <div className="forecast-controls">
          <label className="field"><span className="control-label">Kirletici</span><select aria-label="Kirletici" value={pollutant}
            onChange={(event) => setPollutant(event.currentTarget.value as Pollutant)}>
            {Object.entries(POLLUTANTS).map(([value, name]) => {
              const unavailable = protocol === FOLLOWUP && !!catalog.data && !archived.some((item) =>
                item.pollutant === value && item.horizon_hours === horizon && item.feature_set === active.feature &&
                (!active.window || item.training_window === active.window));
              return unavailable ? null : <option key={value} value={value}>{name}</option>;
            })}
          </select></label>
          <label className="field"><span className="control-label">Tahmin ufku</span><select aria-label="Tahmin ufku" value={horizon}
            onChange={(event) => setHorizon(Number(event.currentTarget.value) as Horizon)}>
            {horizons.filter((value) => !catalog.data || available.some((item) =>
              item.horizon_hours === value && item.feature_set === active.feature && (!active.window || item.training_window === active.window)))
              .map((value) => <option key={value} value={value}>
              {value} saat
            </option>)}
          </select></label>
          <label className="field"><span className="control-label">Performans ölçütü</span><select aria-label="Performans ölçütü" value={metric}
            onChange={(event) => setMetric(event.currentTarget.value as Metric)}>
            {Object.entries(metricNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        </div>
      </div>
      <details className="advanced-settings comparison-advanced">
        <summary>Gelişmiş ayarlar</summary>
        <div className="forecast-controls advanced-controls">
          <label className="field"><span className="control-label">Deney dönemi</span><select aria-label="Deney dönemi" value={protocol}
            onChange={(event) => {
              const next = event.currentTarget.value as Evaluation;
              setProtocol(next);
              if (next === POSTHOC && !origin.startsWith("2023") && !origin.startsWith("2024") && !origin.startsWith("2025"))
                setOrigin("2025-10-06T15:00:00Z");
            }}>
            <option value={ROLLING}>2019–2022 · Rolling doğrulama</option><option value={FOLLOWUP}>2023–2025 · Kilitli M1 takibi</option>
            {posthocAvailable !== false && <option value={POSTHOC}>2023–2025 · Genişletilmiş post-hoc M1</option>}
          </select></label>
          <label className="field"><span className="control-label">Eğitim penceresi</span><select aria-label="Eğitim penceresi" value={active.window}
            onChange={(event) => setAdvanced({ window: event.currentTarget.value })}>
            {protocol !== ROLLING && <option value="">{protocol === POSTHOC ? "Her ailenin doğrulama penceresi" : "Tüm kayıtlı pencereler"}</option>}
            {Object.entries(WINDOWS).filter(([value]) => windowOptions.some((item) => item.training_window === value))
              .map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select></label>
          {featureOptions.length > 0 && (featureOptions.every((item) => item.feature_set === "M1")
            ? <div className="field"><span className="control-label">Özellik seti</span><span className="fixed-field-value">M1</span></div>
            : <label className="field"><span className="control-label">Özellik seti</span><select aria-label="Özellik seti" value={active.feature}
              onChange={(event) => setAdvanced({ feature: event.currentTarget.value })}>
              {featureSets.filter((value) => featureOptions.some((item) => item.feature_set === value))
                .map((value) => <option key={value} value={value}>{value}</option>)}
            </select></label>)}
        </div>
        <p>{protocol === FOLLOWUP ? "Kilitli takipte yalnızca arşivlenmiş M1 tarifleri ve tarihsel karşılaştırıcı bulunur."
          : protocol === POSTHOC ? "Aileler ortak saatlerde, 2019–2022’de seçilen kendi M1 eğitim pencereleriyle değerlendirilir."
            : "Dokuz model ailesi, aynı eğitim penceresi ve özellik setiyle sıralanır."}</p>
      </details>
      {error ? <ErrorMessage error={error} retry={retry} /> : loading ? <Loading>Ortak deney sonuçları yükleniyor</Loading> :
        chartReady ? <>
          <RankingChart rows={ranking.rows} metric={metric} metricUnit={metricUnit} format={format} />
          <RankingNotes rows={ranking.rows} models={models} metric={metric} metricUnit={metricUnit} format={format}
            tests={significance.data?.items} significancePending={significance.pending} significanceError={significance.error}
            protocol={protocol} />
        </> : <div className="lab-notice" role="status">
          <p>Bu filtrelerle sıralama için yeterli ortak değerlendirme sonucu bulunamadı. Gelişmiş ayarlardan deney koşullarını kontrol edin.</p>
          {protocol === FOLLOWUP && active.window && <button className="button" type="button" onClick={() => setAdvanced({ window: "" })}>
            Tüm kayıtlı pencereleri kullan</button>}
        </div>}
    </section>
    {(protocol === ROLLING ? !catalog.pending && !catalog.error && cohort.length > 0 : chartReady) &&
      <ForecastComparison key={protocol === ROLLING ? [protocol, pollutant, horizon].join(":") : JSON.stringify(filters)}
      models={models.length ? models : candidates.length ? candidates : cohort}
      rollingRecipes={protocol === ROLLING ? cohort : undefined} preferred={active} pollutant={pollutant}
      horizon={horizon} bounds={[`${firstYear}-01-01`, `${lastYear}-12-31`]} theme={theme} origin={origin} setOrigin={setOrigin} />}
    {protocol === POSTHOC ? <RankTransfer pollutant={pollutant} horizon={horizon} /> : <ScenarioSummary protocol={protocol} />}
  </div>;
}

type Transfer = { pollutant: Pollutant; horizon_hours: Horizon; n: number; validation_winner: string; test_winner: string;
  top1_agreement: boolean; regret_mae: number; regret_pct_of_best: number; spearman_rho: number; kendall_tau_b: number };
type TransferTrial = { candidate: string; locked: string; block_hours: number; delta_mae: number; p_holm: number; improves_locked_holm: boolean };

function RankTransfer({ pollutant, horizon }: { pollutant: Pollutant; horizon: Horizon }) {
  const data = useArchive<{ items: Transfer[] }>(endpoint("analysis", { protocol: POSTHOC, topic: "rank_transfer" }));
  const [showTrials, setShowTrials] = useState(false);
  const trials = useArchive<{ items: TransferTrial[] }>(showTrials ? endpoint("analysis", { protocol: POSTHOC, topic: "paired_bootstrap",
    "f.pollutant": pollutant, "f.horizon_hours": horizon }) : null);
  const rows = data.data?.items ?? [];
  const active = rows.find((r) => r.pollutant === pollutant && r.horizon_hours === horizon);
  const median = (values: number[]) => {
    const ordered = [...values].sort((a, b) => a - b);
    return (ordered[Math.floor((ordered.length - 1) / 2)] + ordered[Math.floor(ordered.length / 2)]) / 2;
  };
  return <section className="panel comparison-section" aria-labelledby="rank-transfer-title">
    <div className="comparison-heading"><h2 id="rank-transfer-title">Sıralama aktarımı</h2></div>
    {!!rows.length && <p className="summary-context">
      {rows.length} senaryonun {rows.filter((r) => r.top1_agreement).length}’ünde en düşük hatayı veren model iki dönemde de aynıydı.
    </p>}
    <details className="metric-details">
    <summary>Sıralama ölçütleri ve istatistiksel testler</summary>
    <p className="summary-context">2019–2022 doğrulaması ve 2023–2025 keşifsel takip karşılaştırıldı. Spearman ve Kendall,
      sıralamaların benzerliğini ölçer. Regret, kilitli modelin takipte gözlenen en düşük MAE’ye göre ek hatasıdır.</p>
    {data.error ? <ErrorMessage error={data.error} retry={data.retry} /> : data.pending ? <Loading>Sıralamalar yükleniyor</Loading> : !!rows.length && <>
      <p data-testid="posthoc-summary"><strong>{rows.filter((r) => r.top1_agreement).length}/{rows.length} top-1 uyumu</strong>
        {` · Medyan Spearman ${decimal(median(rows.map((r) => r.spearman_rho)), 3)} · Medyan Kendall ${decimal(median(rows.map((r) => r.kendall_tau_b)), 3)}`}
        {` · Medyan regret ${decimal(median(rows.map((r) => r.regret_mae)), 3)} µg/m³`}</p>
      {active && <p className="summary-context">{POLLUTANTS[pollutant]} · {horizon} sa · {count(active.n)} ortak saat ·
        Kilitli {MODELS[active.validation_winner]} · Takipte en düşük MAE {MODELS[active.test_winner]}</p>}
      <details className="metric-details"><summary>12 senaryonun sıra ölçüleri</summary>
        <div className="comparison-table-wrap" tabIndex={0} role="region" aria-label="Sıralama aktarımı tablosu"><table className="comparison-table">
          <thead><tr>{["Senaryo", "Kilitli", "Takipte en düşük MAE", "Spearman", "Kendall", "Ek hata (µg/m³)"].map((label) => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{rows.map((r) => <tr key={r.pollutant + r.horizon_hours}><th scope="row">{POLLUTANTS[r.pollutant]} · {r.horizon_hours} sa</th>
            <td>{MODELS[r.validation_winner]}</td><td>{MODELS[r.test_winner]}</td><td>{decimal(r.spearman_rho, 3)}</td>
            <td>{decimal(r.kendall_tau_b, 3)}</td><td>{decimal(r.regret_mae, 3)}</td></tr>)}</tbody>
        </table></div></details>
    </>}
    <details className="metric-details" onToggle={(event) => setShowTrials(event.currentTarget.open)}><summary>Seçili senaryonun ayrı Holm testleri</summary>
      <p className="summary-context">24 ve 168 saatlik blok sonuçları ayrı 96’lı test ailelerinden gelir. Negatif MAE farkı aday lehinedir.</p>
      {trials.error ? <ErrorMessage error={trials.error} retry={trials.retry} /> : trials.pending ? <Loading>Test sonuçları yükleniyor</Loading> :
        <div className="comparison-table-wrap" role="region" aria-label="Post-hoc Holm sonuçları" tabIndex={0}><table className="comparison-table">
          <thead><tr><th>Aday</th><th>Blok</th><th>MAE farkı (µg/m³)</th><th>Holm p</th><th>İyileşme</th></tr></thead>
          <tbody>{trials.data?.items.map((r) => <tr key={r.candidate + r.block_hours}><th scope="row">{MODELS[r.candidate]}</th>
            <td>{r.block_hours} sa</td><td>{decimal(r.delta_mae, 3)}</td><td>{decimal(r.p_holm, 4)}</td><td>{r.improves_locked_holm ? "Desteklendi" : "Eşiği geçmedi"}</td></tr>)}</tbody>
        </table></div>}
    </details>
    </details>
  </section>;
}

function RankingChart({ rows, metric, metricUnit, format }: {
  rows: ScoreRow[]; metric: Metric; metricUnit: string; format: (value: number | null) => string;
}) {
  const minimum = Math.min(0, ...rows.map(({ score }) => score[metric]!));
  const maximum = Math.max(0, ...rows.map(({ score }) => score[metric]!));
  const range = maximum - minimum || 1;
  const zero = 100 * -minimum / range;
  return <figure className="model-ranking">
    <figcaption>{metricNames[metric]} ({metricUnit}) · {metric === "r2" ? "Yüksek değer daha iyi" : "Düşük değer daha iyi"}
      <span>{count(rows[0].score.n)} ortak saat</span></figcaption>
    <ol>
      {rows.map(({ id, label, score, experiment }) => {
        const value = score[metric]!;
        return <li key={id} className={experiment ? "ranking-model" : "ranking-reference"} data-model={id}>
          <span className="ranking-label">{label}{experiment && <small>{recipeLabel(experiment)}</small>}</span>
          <span className="ranking-track" aria-hidden="true" style={{ "--zero": zero + "%" } as React.CSSProperties}>
            <i style={{ left: Math.min(zero, zero + 100 * value / range) + "%", width: 100 * Math.abs(value) / range + "%" }} />
          </span>
          <strong className="score-value" title={value.toLocaleString("tr-TR", { maximumFractionDigits: 8 })}>{format(value)}</strong>
        </li>;
      })}
    </ol>
    <p className="ranking-key"><i /> Referans yöntem</p>
  </figure>;
}

function RankingNotes({ rows, models, metric, metricUnit, format, tests, significancePending, significanceError, protocol }: {
  rows: ScoreRow[]; models: RankedExperiment[]; metric: Metric; metricUnit: string;
  format: (value: number | null) => string; tests?: Trial[]; significancePending: boolean;
  significanceError?: string; protocol: Evaluation;
}) {
  const best = rows.find((item) => item.experiment);
  const base = rows.find((item) => item.id === "persistence");
  const gain = best?.score.mae != null && base?.score.mae ? 100 * (1 - best.score.mae / base.score.mae) : undefined;
  const matchedTests = tests?.filter((test) => test.n === models[0]?.n);
  const recipe = best?.experiment;
  const acrossHorizons = useArchiveBatch<MetricsResponse>(protocol === ROLLING && recipe && recipe.training_window && recipe.feature_set
    ? horizons.map((horizon_hours) => endpoint("metrics", { protocol, pollutant: recipe.pollutant, horizon_hours,
      model_family: recipe.model_family, training_window: recipe.training_window!, feature_set: recipe.feature_set!, role: "model" }))
    : null);
  const horizonScores = acrossHorizons.data?.map((data) => data.items.find((item) => item.role === "prediction"));
  return <div className="ranking-notes">
    {best && <p>{metric === "r2" ? "En yüksek" : "En düşük"} gözlenen model {metricNames[metric]} değeri
      {" "}<strong>{best.label} · {format(best.score[metric])}{metric === "r2" ? "" : " " + metricUnit}</strong>.
      {gain !== undefined && gain !== 0 && ` Persistence’a göre ortalama mutlak hata %${decimal(Math.abs(gain), 2)} ${gain > 0 ? "daha düşük" : "daha yüksek"}.`}</p>}
    <details className="metric-details"><summary>Örneklem, istatistiksel testler ve kaynaklar</summary>
    <p>{protocol === POSTHOC ? "Bu sıralama betimseldir. Kilitli modele karşı post-hoc testler Sıralama aktarımı bölümündedir." :
      significancePending ? "Yayımlanmış Holm sonuçları yükleniyor." : significanceError ? "Yayımlanmış Holm sonuçları okunamadı." :
      matchedTests?.length ? <>Kilitli aday ile tarihsel karşılaştırıcının MAE farkı için yayımlanmış Holm p değerleri
        {" "}{matchedTests.map((test) => `${test.block_hours} sa ${decimal(test.p_holm, 4)}`).join(" · ")}.
        {" "}{matchedTests.every((test) => test.delta_mae === 0) ? "Arşivde MAE farkı sıfır."
          : matchedTests.every((test) => test.reject_holm) ? "Aday lehine sonuç iki blok genişliğinde de destekleniyor."
            : "Aday lehine sonuç iki blok genişliğinde birden desteklenmiyor."}</> :
        protocol === ROLLING ? "Bu model aileleri sıralaması için eşleştirilmiş anlamlılık testi arşivde bulunmuyor."
          : "Bu ölçüt ve filtrelerle eşleşen yayımlanmış anlamlılık testi bulunmuyor."}</p>
      <p>Sıralama aynı uygunluk maskesinde, birleştirilmiş dönem değerleriyle hesaplanır. Gözlenen hata farkı ile istatistiksel test kararı ayrı değerlendirilir.</p>
      {horizonScores?.length === 3 && horizonScores.every((score) => score?.mae != null) && <p>
        {best?.label} için aynı eğitim penceresi ve özellik setiyle MAE
        {" "}{horizonScores.map((score, index) => `${horizons[index]} saatte ${decimal(score?.mae, 3)} ${unit} (n = ${count(score!.n)})`).join(" · ")}.
        {" "}Her ufuk kendi uygun saatleri üzerinde değerlendirilir.
      </p>}
      <ul>{[...new Set(models.map((item) => item.source_id))].map((source) => <li key={source}>
        <a href={endpoint("source", { id: source })} target="_blank" rel="noreferrer">Metrik arşivi {source}</a></li>)}</ul>
    </details>
  </div>;
}

function RollingRecipeControls({ index, recipes, value, preferred, onChange }: {
  index: number; recipes: Experiment[]; value: string; preferred: Settings; onChange: (id: string) => void;
}) {
  const active = recipes.find((item) => item.id === value);
  const families = [...new Set(recipes.map((item) => item.model_family))];
  const variants = recipes.filter((item) => item.model_family === active?.model_family);
  const label = `Model ${index + 1}`;
  function changeFamily(family: string) {
    if (!family) { onChange(""); return; }
    const choices = recipes.filter((item) => item.model_family === family);
    const feature = active?.feature_set ?? preferred.feature;
    const window = active?.training_window ?? preferred.window;
    const next = choices.find((item) => item.feature_set === feature && item.training_window === window)
      ?? choices.find((item) => item.feature_set === feature)
      ?? choices.find((item) => item.training_window === window)
      ?? choices[0];
    if (next) onChange(next.id);
  }
  return <div className="comparison-recipe-slot" role="group" aria-label={`${label} tarifi`}>
    <label className="field"><span className="control-label">{label}{index === 2 ? " (isteğe bağlı)" : ""}</span>
      <select aria-label={label} value={active?.model_family ?? ""} data-experiment-id={active?.id}
        onChange={(event) => changeFamily(event.currentTarget.value)}>
        {index === 2 && <option value="">Ek model seçin</option>}
        {families.map((family) => <option key={family} value={family}>{MODELS[family] ?? family}</option>)}
      </select></label>
    {active && <><label className="field"><span className="control-label">Eğitim penceresi</span>
      <select aria-label={`${label} eğitim penceresi`} value={active.training_window ?? ""}
        onChange={(event) => {
          const next = variants.find((item) => item.training_window === event.currentTarget.value && item.feature_set === active?.feature_set);
          if (next) onChange(next.id);
        }}>
        {Object.entries(WINDOWS).filter(([window]) => variants.some((item) =>
          item.training_window === window && item.feature_set === active.feature_set))
          .map(([window, name]) => <option key={window} value={window}>{name}</option>)}
      </select></label>
    <label className="field"><span className="control-label">Özellik seti</span>
      <select aria-label={`${label} özellik seti`} value={active.feature_set ?? ""}
        onChange={(event) => {
          const next = variants.find((item) => item.feature_set === event.currentTarget.value && item.training_window === active?.training_window);
          if (next) onChange(next.id);
        }}>
        {featureSets.filter((feature) => variants.some((item) =>
          item.feature_set === feature && item.training_window === active.training_window))
          .map((feature) => <option key={feature} value={feature}>{feature}</option>)}
      </select></label></>}
  </div>;
}

function ForecastComparison({ models, rollingRecipes, preferred, pollutant, horizon, bounds, origin, setOrigin, theme }: {
  models: Experiment[]; rollingRecipes?: Experiment[]; preferred: Settings;
  pollutant: Pollutant; horizon: Horizon; bounds: readonly [string, string];
  origin: string; setOrigin: (time: string) => void; theme: Theme;
}) {
  const [manual, setManual] = useState<string[]>();
  const [visibleRefs, setRefs] = useState<Reference[]>([]);
  const selected = manual ?? models.slice(0, 2).map((item) => item.id);
  const chosen = selected.filter(Boolean);
  const day = origin.slice(0, 10);
  const dateValid = day >= bounds[0] && day <= bounds[1];
  const comparableChoice = chosen.length >= 2;
  const forecast = useArchiveBatch<ArchiveForecast>(dateValid && comparableChoice ?
    chosen.map((id) => endpoint("forecast", { experiment_id: id, origin })) : null);
  const nearest = useNearestArchive(chosen[0], origin, Number(bounds[0].slice(0, 4)), Number(bounds[1].slice(0, 4)));
  const common = commonPoints(forecast.data, origin, horizon);
  const start = Date.parse(origin);
  const history = useArchive<Observations>(common ? endpoint("observations", { from: iso(start - 23 * HOUR), to: iso(start + HOUR) }) : null);
  const records = common ? forecast.data : undefined;
  const point = records?.[0].point;
  const target = start + horizon * HOUR;
  const actual = point?.outcome.actual;
  const compatibleOptions = (rollingRecipes ?? models).length >= 2;
  const setSlot = (index: number, id: string) => {
    const next = [...selected];
    next[index] = id;
    setManual(next);
  };
  const label = (item: Experiment) => `${experimentLabel(item)} · ${recipeLabel(item)}`;
  const markers = [
    { name: "Hedefteki ölçüm", value: actual ?? null, color: colors[theme].actual, symbol: "circle", size: 19 },
    ...(records ?? []).map(({ experiment, point: sample }, index) => ({ name: label(experiment),
      value: sample.prediction.value, color: comparisonColors[theme][index], symbol: ["diamond", "rect", "triangle"][index], size: 14 - index * 2 })),
    ...visibleRefs.map((ref) => ({ name: references[ref], value: point?.references[ref].value ?? null,
      color: colors[theme][ref === "persistence" ? "persistence" : "seasonal"], symbol: "pin", size: 11 })),
  ];
  return <section className="panel comparison-section" aria-labelledby="forecast-compare-title">
    <div className="comparison-heading"><h2 id="forecast-compare-title">Aynı saat için arşiv tahminleri</h2></div>
    {compatibleOptions ? <>
      <div className="comparison-model-controls">
        {[0, 1, 2].map((index) => rollingRecipes ? <RollingRecipeControls key={index} index={index}
          recipes={rollingRecipes.filter((item) => !selected.some((id, slot) => id === item.id && slot !== index))}
          value={selected[index] ?? ""} preferred={preferred} onChange={(id) => setSlot(index, id)} /> : <label className="field" key={index}>
          <span className="control-label">Model {index + 1}{index === 2 ? " (isteğe bağlı)" : ""}</span>
          <select aria-label={`Model ${index + 1}`} value={selected[index] ?? ""} onChange={(event) => setSlot(index, event.currentTarget.value)}>
            {index === 2 && <option value="">Ek model seçin</option>}
            {models.filter((item) => !selected.some((id, slot) => id === item.id && slot !== index))
              .map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}
          </select>
        </label>)}
        <DateField id="comparison-date" label="Başlangıç tarihi" date={day} bounds={bounds}
          onChange={(next) => setOrigin(archiveHour(next, origin.slice(11, 19)))} />
        <label className="field"><span className="control-label">Başlangıç saati (UTC)</span>
          <select aria-label="Başlangıç saati (UTC)" value={origin.slice(11, 16)}
            onChange={(event) => setOrigin(archiveHour(day, event.currentTarget.value + ":00"))}>
            {hours.map((hour) => <option key={hour}>{hour}</option>)}
          </select></label>
      </div>
      <div className="comparison-times"><span>Başlangıç <b>{timeLabel(origin)} UTC</b></span>
        <span>Hedef <b>{timeLabel(target)} UTC</b></span></div>
      {!dateValid ? <div className="lab-notice" role="status"><p>Seçili tarih deney dönemi dışında.
        {nearest.pending ? " Uygun başlangıç aranıyor." : nearest.origin ? ` İlk modelin arşivinde önerilen başlangıç ${dayLabel(nearest.origin)}, ${hourLabel(nearest.origin)} UTC.`
          : " Bu dönemin içinden bir tarih seçin."}</p>
        {nearest.origin && <button className="button" type="button" onClick={() => setOrigin(nearest.origin!)}>Önerilen tarihi kullan</button>}</div>
        : forecast.error ? <ErrorMessage error={forecast.error} retry={forecast.retry} />
          : forecast.pending ? <Loading>Ortak başlangıç ve hedef kontrol ediliyor</Loading>
            : !records ? <p className="chart-notice" role="status">Bu başlangıç ve hedef için seçili modellerin ortak, geçerli arşiv tahmini bulunamadı.</p>
              : <>
                <ul className="comparison-recipe-legend" aria-label="Grafikteki model tarifleri">
                  {records.map(({ experiment }, index) => <li key={experiment.id}>
                    <i style={{ background: comparisonColors[theme][index] }} aria-hidden="true" />{label(experiment)}</li>)}
                </ul>
                {history.error ? <ErrorMessage error={history.error} retry={history.retry} /> : history.data ?
                  <ComparisonPlot history={history.data.items.map((row: Observation) =>
                    ({ time: Date.parse(row.time.utc), value: row.pollutants[pollutant] }))} origin={start} target={target}
                    entries={markers} theme={theme} unit={unit} /> : <Loading>Geçmiş ölçümler yükleniyor</Loading>}
                <div className="comparison-references" aria-label="Referans tahminleri">
                  {(Object.keys(references) as Reference[]).map((ref) => <label key={ref}><input type="checkbox"
                    checked={visibleRefs.includes(ref)} onChange={(event) => setRefs(event.target.checked
                      ? [...visibleRefs, ref] : visibleRefs.filter((item) => item !== ref))} /> {references[ref]}
                    {visibleRefs.includes(ref) && <> · {decimal(point?.references[ref].value, 2)} {unit}</>}</label>)}
                </div>
                <div className="comparison-table-wrap"><table className="comparison-table">
                  <caption>Hedef saatin arşiv sonuçları ({unit})</caption>
                  <thead><tr><th>Model</th><th>Eğitim · Özellik</th><th>Tahmin</th><th>Ölçüm</th><th>Mutlak hata</th></tr></thead>
                  <tbody>{records.map(({ experiment, point: sample }, index) => <tr key={experiment.id}>
                    <th scope="row"><i style={{ background: comparisonColors[theme][index] }} />{experimentLabel(experiment)}</th>
                    <td>{recipeLabel(experiment)}</td><td>{decimal(sample.prediction.value, 2)}</td><td>{decimal(actual, 2)}</td>
                    <td>{decimal(Math.abs(sample.prediction.value! - actual!), 2)}</td>
                  </tr>)}</tbody>
                </table></div>
              </>}
    </> : <p className="chart-notice">Seçili deney koşullarında iki ayrı model arşivi bulunmuyor.</p>}
  </section>;
}
