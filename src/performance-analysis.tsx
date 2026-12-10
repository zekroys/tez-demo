import { useState, type KeyboardEvent } from "react";
import { count, endpoint, EVALUATION_LABELS, EVALUATION_METHODS, FOLLOWUP, MODELS, POLLUTANTS, POSTHOC, ROLLING, useArchive, WINDOWS,
  type Evaluation, type ExperimentList, type Horizon, type Performance, type Pollutant, type Source, type Theme } from "./archive";
import { AnalysisChart } from "./charts";
import { metricNames, type Metric } from "./comparison-data";
import { analysisHorizons, featureSets, Filter, MetricFilter, metricUnit, metricValue, MetricsTable, modelFamilies,
  PollutantFilter, SourceList, type EvaluationRow } from "./analysis-fields";
import { archivedRecipes } from "./laboratory";
import { ErrorMessage, Loading } from "./overview";

const tabs = { year: "Yıllık", season: "Mevsimsel", hour: "Saatlik", horizon: "Tahmin ufku" } as const;
type Scope = keyof typeof tabs;
const orderedTabs = Object.keys(tabs) as Scope[];
const seasons = { MAM: "İlkbahar", JJA: "Yaz", SON: "Sonbahar", DJF: "Kış" };
const years = { [ROLLING]: [2019, 2020, 2021, 2022], [FOLLOWUP]: [2023, 2024, 2025], [POSTHOC]: [2023, 2024, 2025] } as const;
type ScopedMetrics = { items: (Performance & { available_n?: number })[]; sources: Record<string, Source>;
  group_time_basis: string; common_n?: number; derivation?: string };

export function PerformanceAnalysis({ theme }: { theme: Theme }) {
  const [scope, setScope] = useState<Scope>("year");
  const [pollutant, setPollutant] = useState<Pollutant>("no2");
  const [protocol, setProtocol] = useState<Evaluation>(ROLLING);
  const [model, setModel] = useState("xgboost");
  const [followRole, setFollowRole] = useState("selected");
  const [metric, setMetric] = useState<Metric>("mae");
  const [horizon, setHorizon] = useState<Horizon>(6);
  const [window, setWindow] = useState("last_10_calendar_years");
  const [feature, setFeature] = useState("M1");
  const [timezone, setTimezone] = useState("utc");
  const rolling = protocol === ROLLING;
  const catalog = useArchive<ExperimentList>(endpoint("experiments", { protocol, pollutant, limit: 500 }));
  const available = archivedRecipes(catalog.data?.items);
  const cohort = available.filter((item) => item.horizon_hours === horizon);
  const activeRole = !catalog.data || cohort.some((item) => item.role === followRole) ? followRole : "selected";
  const experiment = cohort.find((item) => rolling
    ? item.model_family === model && item.training_window === window && item.feature_set === feature
    : item.role === activeRole);
  const metrics = useArchive<ScopedMetrics>(experiment ? endpoint("metrics", {
    experiment_id: experiment.id, scope, ...(scope === "hour" ? { group_timezone: timezone } : {}),
  }) : null);
  const labels: [string, string][] = scope === "season" ? Object.entries(seasons) : scope === "year"
    ? years[protocol].map((year) => [String(year), String(year)])
    : scope === "hour" ? Array.from({ length: 24 }, (_, hour) => [String(hour), String(hour).padStart(2, "0") + ":00"])
      : analysisHorizons.map((hours) => [String(hours), hours + " saat"]);
  const rows: EvaluationRow[] = labels.map(([periodKey, label]) => {
    const row = metrics.data?.items.find((item) => item.period === periodKey && (scope === "horizon" || item.role === "prediction"));
    return row ? { ...row, label } : { label, n: 0, mae: null, rmse: null, r2: null, bias: null };
  });
  const hasValue = rows.some((row) => row[metric] !== null);
  const limited = rows.filter((row) => row.n > 0 && row.n < 30);
  const empty = rows.filter((row) => row.n === 0);
  const scored = rows.filter((row) => row[metric] !== null);
  const best = scored.reduce<EvaluationRow | undefined>((current, row) => !current ||
    (metric === "r2" ? row.r2! > current.r2! : row[metric]! < current[metric]!) ? row : current, undefined);
  const error = catalog.error ?? metrics.error;
  const followOptions = ["selected", "historical_reference"].map((value) => {
    const item = cohort.find((row) => row.role === value);
    const role = value === "selected" ? "Seçilen model" : "Önceki referans";
    return { value, name: item ? `${MODELS[item.model_family]} · ${role}` : role, disabled: !!catalog.data && !item };
  });
  const describe = {
    year: "Yıllar UTC tahmin başlangıcına göre gruplanır.",
    season: "Meteorolojik mevsimler tahmin başlangıcının UTC ayına göre belirlenir.",
    hour: timezone === "utc" ? "Günün 24 saati UTC tahmin başlangıcına göre gruplanır."
      : "Günün 24 saati Europe/Madrid yerel tahmin başlangıcına göre gruplanır. Yaz saati geçişleri arşiv saatinden dönüştürülür.",
    horizon: "Aynı model tarifi ve deney rolünün geçerli, ortak UTC hedef saatleri eşleştirilir.",
  }[scope];

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, tab: Scope) {
    const index = orderedTabs.indexOf(tab);
    const target = event.key === "ArrowRight" ? (index + 1) % orderedTabs.length
      : event.key === "ArrowLeft" ? (index + orderedTabs.length - 1) % orderedTabs.length
        : event.key === "Home" ? 0 : event.key === "End" ? orderedTabs.length - 1 : -1;
    if (target < 0) return;
    event.preventDefault();
    setScope(orderedTabs[target]);
    document.getElementById("analysis-tab-" + orderedTabs[target])?.focus();
  }

  return <div className="comparisons-page analysis-page">
    <header className="lab-intro"><h1>Performans analizleri</h1>
      <p>Hatanın zamana ve tahmin ufkuna göre değişimi</p></header>
    <section className="panel comparison-section" aria-labelledby="analysis-title">
      <div className="comparison-heading"><h2 id="analysis-title">Model performansı</h2>
        <div className="forecast-controls">
          <PollutantFilter value={pollutant} change={setPollutant} />
          <Filter label="Model" value={rolling ? model : activeRole} change={rolling ? setModel : setFollowRole}
            options={rolling ? modelFamilies.map(([value, name]) => ({ value, name, disabled: !!catalog.data &&
              !cohort.some((item) => item.model_family === value && item.training_window === window && item.feature_set === feature) }))
              : followOptions} />
          <MetricFilter value={metric} change={setMetric} />
        </div></div>
      <details className="advanced-settings comparison-advanced">
          <summary>Gelişmiş ayarlar</summary>
        <div className="forecast-controls advanced-controls">
          <Filter label="Değerlendirme" value={protocol} change={(value) => setProtocol(value as Evaluation)}
            options={[{ value: ROLLING, name: EVALUATION_LABELS[ROLLING] }, { value: FOLLOWUP, name: EVALUATION_LABELS[FOLLOWUP] }]} />
          <Filter label="Tahmin ufku" value={horizon} change={(value) => setHorizon(Number(value) as Horizon)}
            options={analysisHorizons.map((value) => ({ value, name: value + " saat", disabled: !!catalog.data &&
              !available.some((item) => item.horizon_hours === value && (rolling
                ? item.model_family === model && item.training_window === window && item.feature_set === feature : item.role === activeRole)) }))} />
          <Filter label="Eğitim penceresi" value={rolling ? window : experiment?.training_window ?? ""}
            change={setWindow} options={rolling ? Object.entries(WINDOWS).map(([value, name]) => ({ value, name, disabled: !!catalog.data &&
              !cohort.some((item) => item.model_family === model && item.training_window === value && item.feature_set === feature) }))
              : [{ value: experiment?.training_window ?? "", name: WINDOWS[experiment?.training_window ?? ""] ?? "Eğitim penceresi yok" }]} />
          <Filter label="Özellik seti" value={rolling ? feature : "M1"} change={setFeature}
            options={featureSets.map((value) => ({ value, name: value, disabled: rolling ? !!catalog.data &&
              !cohort.some((item) => item.model_family === model && item.training_window === window && item.feature_set === value) : value !== "M1" }))} />
        </div>
        <p>{EVALUATION_METHODS[protocol]}</p>
      </details>
      <div className="mode-options analysis-tabs" role="tablist" aria-label="Performans analizi">
        {orderedTabs.map((key) => <button type="button" role="tab" key={key} id={"analysis-tab-" + key}
          aria-selected={scope === key} aria-controls="analysis-panel" tabIndex={scope === key ? 0 : -1}
          onKeyDown={(event) => moveTab(event, key)} onClick={() => setScope(key)}>{tabs[key]}</button>)}
      </div>
      <div role="tabpanel" id="analysis-panel" aria-labelledby={"analysis-tab-" + scope} tabIndex={0}>
        {scope === "hour" && <div className="analysis-scope-heading">
          <Filter label="Saat dilimi" value={timezone} change={setTimezone}
            options={[{ value: "utc", name: "UTC" }, { value: "madrid", name: "Madrid yerel saati" }]} /></div>}
        {error ? <ErrorMessage error={error} retry={catalog.error ? catalog.retry : metrics.retry} />
          : catalog.pending || metrics.pending ? <Loading>Ölçütler yükleniyor</Loading>
            : !experiment ? <div className="lab-notice" role="status"><p>Bu seçim için model sonucu yok.</p>
              {!rolling && followRole !== "selected" && <button type="button" className="button" onClick={() => setFollowRole("selected")}>
                Seçilen modeli kullan</button>}</div>
              : <>
                <p className="analysis-context">{MODELS[experiment.model_family]} · {POLLUTANTS[pollutant]} · {experiment.training_window ? WINDOWS[experiment.training_window] + " · " : ""}
                  {experiment.feature_set ?? ""}{scope === "horizon" ? "" : ` · ${horizon} saat`}</p>
                {hasValue ? <AnalysisChart points={rows.map((row) => ({ label: row.label, value: row[metric], n: row.n }))}
                  kind={scope === "year" || scope === "hour" ? "line" : "bar"} metric={metricNames[metric]} unit={metricUnit(metric)} theme={theme} />
                  : <p className="chart-notice" role="status">{scope === "horizon"
                    ? "Ufukları karşılaştırmak için yeterli ortak saat yok." : "Bu ölçüt için değer yok."}</p>}
                {scope === "horizon" && !!metrics.data?.common_n && <p className="analysis-note">
                  Karşılaştırılan ortak saat sayısı <strong>{count(metrics.data.common_n)}</strong> saat.
                </p>}
                {best && <p className="analysis-note">Gözlenen {metric === "r2" ? "en yüksek" : "en düşük"} {metricNames[metric]} değeri
                  {" "}<strong>{best.label}</strong> grubunda ({metricValue(best[metric], metric)} {metricUnit(metric)}, n = {count(best.n)}).
                </p>}
                {!!limited.length && <p className="analysis-note">Az örnekli gruplar (n &lt; 30) {limited.map((row) => row.label).join(", ")}.</p>}
                {!!empty.length && <p className="analysis-note">{scope === "horizon" ? "Ortak değeri bulunmayan ufuklar" : "Geçerli kayıt bulunmayan gruplar"}
                  {" "}{empty.map((row) => row.label).join(", ")}.</p>}
                <details className="metric-details">
                  <summary>Ölçütler, örneklem ve kaynaklar</summary>
                  <p>{describe} Gözlenen grup farkları için anlamlılık testi sunulmuyor.</p>
                  {scope === "horizon" && <p>Kullanılabilir saat sayısı ufka göre değişebilir.</p>}
                  {scope === "season" && <p className="analysis-note">İlkbahar Mart–Mayıs, yaz Haziran–Ağustos, sonbahar Eylül–Kasım, kış Aralık–Şubat.</p>}
                  {scope === "hour" && timezone === "madrid" && <p className="analysis-note">
                    Sonbaharda tekrarlanan yerel saat iki farklı UTC kaydını içerir. İlkbaharda atlanan yerel saat için ek kayıt üretilmez.</p>}
                  <MetricsTable rows={rows} showAvailable={scope === "horizon"}
                    caption="MAE, RMSE ve ortalama hata µg/m³ · R² boyutsuz · n geçerli saat sayısı" />
                  <SourceList sources={metrics.data?.sources} />
                </details>
              </>}
      </div>
    </section>
  </div>;
}
