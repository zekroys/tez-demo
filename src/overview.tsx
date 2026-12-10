import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarDays, ChartLine, ChevronLeft, ChevronRight, Layers3,
  Target, X } from "lucide-react";
import {
  CATEGORIES, EVALUATION_LABELS, EVALUATION_METHODS, FOLLOWUP, MODELS, POLLUTANTS, POSTHOC, ROLLING, WINDOWS,
  archiveHour, count, dayLabel, decimal, endpoint, HOUR, hourLabel, iso, timeLabel, yearsLabel,
  type Catalog, type Category, type Evaluation, type Experiment, type Findings, type ForecastPoint,
  type HistoricalCase, type Horizon, type Observation, type Performance, type Pollutant, type Recipe, type Theme,
} from "./archive";
const loadCharts = () => import("./charts");
const ForecastChart = lazy(() => loadCharts().then((module) => ({ default: module.ForecastChart })));
const Sparkline = lazy(() => loadCharts().then((module) => ({ default: module.Sparkline })));

export function ErrorMessage({ error, retry }: { error: string; retry: () => void }) {
  return <div className="inline-error" role="alert"><span>{error}</span>
    <button type="button" className="text-button" onClick={retry}>Tekrar dene</button></div>;
}

export function Loading({ children }: { children: ReactNode }) {
  return <div className="loading" role="status"><span className="loading-indicator" aria-hidden="true" />{children}</div>;
}

export class LoadingBoundary extends Component<{ children: ReactNode; status?: string }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    const { children, status } = this.props;
    if (this.state.failed) {
      return status ? <ErrorMessage error="Görünüm yüklenemedi." retry={() => window.location.reload()} /> : null;
    }
    return <Suspense fallback={status ? <Loading>{status}</Loading> : null}>{children}</Suspense>;
  }
}

export function Modal({ title, close, children, className = "" }: {
  title: string; close: () => void; children: ReactNode; className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.showModal();
    return () => { if (previousFocus.current?.isConnected) previousFocus.current.focus(); };
  }, []);
  return <dialog ref={dialog} className={"modal " + className} aria-labelledby="modal-title"
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="modal-surface">
      <header className="modal-header"><h2 id="modal-title">{title}</h2>
        <button type="button" className="icon-button" onClick={close} aria-label="Kapat"><X /></button></header>
      {children}
    </div>
  </dialog>;
}

export function DateField({ id, label, date, bounds, onChange, disabled }: {
  id: string; label: string; date: string; bounds: readonly [string, string]; onChange: (value: string) => void; disabled?: boolean;
}) {
  return <div className="date-control">
    <label className="control-label" htmlFor={id}>{label}</label>
    <div className="date-input">
      <CalendarDays size={15} aria-hidden="true" />
      <span aria-hidden="true">{date.split("-").reverse().join(".")}</span>
      <input id={id} type="date" value={date} min={bounds[0]} max={bounds[1]} disabled={disabled}
        onClick={(event) => {
          try { event.currentTarget.showPicker?.(); } catch { /* Native date controls remain available. */ }
        }}
        onChange={(event) => {
          const value = event.currentTarget.value;
          if (value && value >= bounds[0] && value <= bounds[1]) onChange(value);
        }} />
    </div>
  </div>;
}

export function ObservationsPanel({ catalog, rows, date, selected, theme, bounds, changeDate, selectPollutant,
  pending, error, retry }: {
  catalog?: Catalog; rows?: Observation[]; date: string; selected: Pollutant; theme: Theme;
  bounds: readonly [string, string]; changeDate: (day: string) => void; selectPollutant: (value: Pollutant) => void;
  pending: boolean; error?: string; retry: () => void;
}) {
  const latest = rows?.at(-1);
  const active = catalog?.pollutants ?? Object.keys(POLLUTANTS) as Pollutant[];
  return <section className="observations" id="gecmis-olcumler" aria-labelledby="observations-title" aria-busy={pending}>
    <div className="section-heading observation-heading">
      <div>
        <h2 id="observations-title">Geçmiş ölçümler</h2>
        <p>{dayLabel(date + "T10:00:00Z")} · 10:00 UTC <span className="sep">/</span> Son 24 saat</p>
      </div>
      <DateField id="observation-date" label="Ölçüm tarihi (UTC)" date={date} bounds={bounds} onChange={changeDate} />
    </div>
    {error ? <ErrorMessage error={error} retry={retry} /> : <div className="measure-grid">
      {active.map((pollutant) => {
        const value = latest?.pollutants[pollutant];
        const history = rows?.map((row) => row.pollutants[pollutant]) ?? [];
        const start = history[0];
        const change = start == null || value == null ? null : value - start;
        const interval = change == null ? "" : (change > 0 ? "+" : "") + decimal(change, 1);
        return <button className="measure" key={pollutant} type="button"
          aria-pressed={selected === pollutant} onClick={() => selectPollutant(pollutant)}
          aria-label={POLLUTANTS[pollutant] + " için tahmini göster"}>
          <span className="measure-name">{POLLUTANTS[pollutant]}</span>
          <span className="measure-reading">
            <span className="measure-value" data-testid={"reading-" + pollutant}>{decimal(value, 1, 0)}</span>
            <span className="measure-unit">{catalog?.units[pollutant] ?? "µg/m³"}</span>
          </span>
          <span className="measure-change">
            {pending ? "Yükleniyor" : value == null ? "Ölçüm yok" : change == null ? "Başlangıç ölçümü eksik"
              : <><span>{interval}</span> başlangıca göre</>}
          </span>
          <LoadingBoundary><Sparkline values={history} theme={theme} selected={selected === pollutant} /></LoadingBoundary>
        </button>;
      })}
    </div>}
  </section>;
}

export function FindingsPanel({ data, pending, error, retry }: {
  data?: Findings; pending: boolean; error?: string; retry: () => void;
}) {
  const windows = data?.rolling.m1_window_wins;
  const totalWindows = windows ? Object.values(windows).reduce((total, value) => total + value, 0) : 0;
  const entries = data && windows ? [
    { title: "Meteoroloji katkısı", value: "%" + decimal(data.rolling.weather.median_mae_pct, 3),
      description: `Standart hava bilgileri eklendiğinde ${data.rolling.weather.improved}/${data.rolling.weather.configurations} karşılaştırmada MAE düştü.`,
      metricTitle: "Medyan MAE azalması" },
    { title: "Eğitim geçmişi", value: `${windows.last_5_calendar_years}/${totalWindows}`,
      description: `En düşük MAE’yi en sık 5 yıllık geçmiş verdi. 10 yıl ${windows.last_10_calendar_years}, tüm geçmiş ${windows.all_history} kez öne çıktı.` },
    { title: "Yeni model aileleri", value: `${data.followup.improvement_retained}/${data.followup.new_recipes}`,
      description: "Bağımsız testte hata azalmasının sürdüğü model kurulumları." },
    { title: "Bağımsız test", value: `${data.followup.holm_both_improved}/${data.followup.n}`,
      description: "Hata azalmasının her iki istatistiksel testte de desteklendiği karşılaştırmalar." },
    { title: "Güneş radyasyonu (SSR)", value: "%" + decimal(data.rolling.ssr.median_mae_pct, 3),
      description: `Model doğrulamasında, NO₂’nin 6 saatlik tahmininde ${data.rolling.no2_6h.improved}/${data.rolling.no2_6h.n} karşılaştırmada MAE düştü.`,
      metricTitle: "Tüm SSR karşılaştırmalarında medyan MAE azalması" },
  ] : [];
  return <section id="bilimsel-sonuclar" className="findings panel" aria-labelledby="findings-title" aria-busy={pending}>
    <header className="findings-header"><h2 id="findings-title">Araştırma bulguları</h2></header>
    {error ? <ErrorMessage error={error} retry={retry} /> : data && entries.length ? <><ul className="finding-list">
      {entries.map((entry) => <li className="finding" key={entry.title}>
        <div className="finding-text"><h3>{entry.title}</h3><p>{entry.description}</p>
        </div>
        <span className="finding-value" title={entry.metricTitle}>
          {entry.metricTitle && <span className="sr-only">{entry.metricTitle} </span>}{entry.value}
        </span>
      </li>)}
    </ul><details className="metric-details finding-details"><summary>Değerlendirme ayrıntıları</summary>
      <p>Meteoroloji, M1 eğitim geçmişi ve SSR sonuçları 2019–2022 model doğrulamasına aittir. MAE, ortalama mutlak hatadır.</p>
      <p>2023–2025 bağımsız testinde daha önce seçilen M1 modelleri değerlendirildi. Hata azalması
        {" "}{data.followup.holm_both_improved}/{data.followup.n} karşılaştırmada iki Holm sınamasında da desteklendi.</p>
      <p>SSR ile NO₂’nin 6 saatlik tahmininde görülen {data.rolling.no2_6h.improved} hata azalmasının
        {" "}{data.rolling.no2_6h.holm_both_improved}’u iki Holm sınamasında da desteklendi.</p>
    </details></> : <Loading>Bulgular yükleniyor</Loading>}
  </section>;
}

export function describeCase(item: HistoricalCase) {
  const value = decimal(item.selection.selection_value, 2);
  switch (item.category) {
    case "high_observed": return `Karşılaştırılan saatlerde en yüksek ölçüm ${value} µg/m³.`;
    case "rapid_change": return `Ardışık iki ölçüm arasındaki en büyük değişim ${value} µg/m³.`;
    case "beats_references": return `Modelin mutlak hatası, en iyi referansın hatasından ${value} µg/m³ daha düşük.`;
    case "meteorology_gain": return `Standart meteoroloji eklendiğinde hata ${value} µg/m³ azaldı.`;
    case "model_failure": return `Modelin mutlak hatası, iki referansın da en az ${value} µg/m³ üzerinde.`;
    case "day_ahead_value": return `24 saatlik hedefte modelin mutlak hatası ortak referanstan ${value} µg/m³ daha düşük.`;
  }
}

export function CasePicker({ cases, error, retry, onChoose, close }: {
  cases?: HistoricalCase[]; error?: string; retry: () => void; onChoose: (item: HistoricalCase) => void; close: () => void;
}) {
  const [category, setCategory] = useState<Category | "all">("all");
  const filtered = cases?.filter((item) => category === "all" || item.category === category);
  return <Modal title="Örnek tahminler" close={close} className="case-modal">
    <div className="modal-body">
      <p className="modal-intro">Örnekler ölçümlere ve tahmin hatalarına göre seçildi. Bir örneği grafikte açabilirsiniz.</p>
      <label className="field case-filter"><span className="control-label">Örnek türü</span>
        <select value={category} onChange={(event) => setCategory(event.currentTarget.value as Category | "all")}>
          <option value="all">Tüm örnekler{cases ? " (" + cases.length + ")" : ""}</option>
          {Object.entries(CATEGORIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      {error ? <ErrorMessage error={error} retry={retry} /> : filtered ? <ul className="case-list">
        {filtered.map((item) => <li key={item.id}>
          <div className="case-summary">
            <strong>{POLLUTANTS[item.sample.experiment.pollutant]} · {CATEGORIES[item.category]}</strong>
            <span>{dayLabel(item.sample.point.origin.utc)} · {hourLabel(item.sample.point.origin.utc)} UTC · {item.sample.experiment.horizon_hours} saat</span>
            <p>{describeCase(item)}</p>
          </div>
          <button className="button" type="button" onClick={() => onChoose(item)}
            aria-label={POLLUTANTS[item.sample.experiment.pollutant] + " " + CATEGORIES[item.category] + " vakasını grafikte aç"}>Grafikte aç</button>
        </li>)}
      </ul> : <Loading>Örnekler yükleniyor</Loading>}
    </div>
  </Modal>;
}

function PointSummary({ focus, modelName, unit, advance, allowPrevious, allowNext, showError }: {
  focus: ForecastPoint; modelName: string; unit: string; advance: (delta: number) => void;
  allowPrevious: boolean; allowNext: boolean; showError: boolean;
}) {
  const actual = focus.outcome.actual;
  const prediction = focus.prediction.value;
  const absoluteError = actual === null || prediction === null ? null : Math.abs(actual - prediction);
  const metrics = [
    { label: "Gerçek ölçüm", icon: ChartLine, key: "actual", value: focus.outcome.actual },
    { label: modelName, icon: Target, key: "model", value: prediction },
    { label: "Persistence", icon: Layers3, key: "persistence", value: focus.references.persistence.value },
    { label: "Seasonal Naive-24", icon: CalendarDays, key: "seasonal", value: focus.references.seasonal_24.value },
  ];
  return <div className="point-summary">
    <div className="point-times">
      <div className="point-selection" aria-label="Tahminin başlangıç ve hedef saatleri" aria-live="polite">
        <span><i className="origin-key" />Başlangıç <b data-testid="origin-time">{timeLabel(focus.origin.utc)}</b></span>
        <span><i className="target-key" />Hedef <b data-testid="target-time">{timeLabel(focus.target.utc)}</b></span>
        <span className="point-utc">UTC</span>
      </div>
      <div className="point-arrows">
        <button type="button" className="icon-button" aria-label="Önceki saat" title="Önceki saat"
          onClick={() => advance(-1)} disabled={!allowPrevious}><ChevronLeft /></button>
        <button type="button" className="icon-button" aria-label="Sonraki saat" title="Sonraki saat"
          onClick={() => advance(1)} disabled={!allowNext}><ChevronRight /></button>
      </div>
    </div>
    <dl className="point-values" aria-live="polite">
      {metrics.map((metric) => <div key={metric.key} data-metric={metric.key}>
        <dt><metric.icon aria-hidden="true" />{metric.label}</dt>
        <dd data-testid={"value-" + metric.key}>{decimal(metric.value, 2)}{metric.value === null ? <small> Veri yok</small> : <small> {unit}</small>}</dd>
      </div>)}
    </dl>
    {showError && <p className="point-error">Bu saatin mutlak hatası
      {" "}<strong data-testid="point-absolute-error">{absoluteError === null ? "Hesaplanamıyor" : decimal(absoluteError, 2) + " " + unit}</strong>
    </p>}
    {!focus.common_eligible && <p className="gap-note" role="status">
      {focus.eligibility_reasons.includes("target_outside_evaluation_boundary")
        ? "Hedef saat değerlendirme döneminin dışında."
        : focus.eligibility_reasons.includes("target_observation_missing") ? "Hedef saatte karşılaştırma için ölçüm yok."
          : focus.eligibility_reasons.includes("origin_observation_missing") ? "Başlangıç saatinde gerekli ölçüm yok."
            : "Bu saatte karşılaştırılabilir tahmin yok."}
    </p>}
  </div>;
}

export type Mode = "series" | "single";
export type ChartSelection = {
  pollutant: Pollutant; horizon: Horizon; protocol: Evaluation; day: string; origin: string; mode: Mode; historicalCase: HistoricalCase | null;
};

type ManualControls = {
  variants: Experiment[]; recipe: Recipe; onChange: (key: keyof Recipe, value: string) => void;
  changeHorizon: (horizon: Horizon) => void;
  nearestDate: { origin?: string; pending: boolean; error: boolean; retry: () => void };
  dateValid: boolean; acceptDate: (origin: string) => void;
  selectionPending: boolean; selectionNotice: string; selectionError: string; retrySelection: (() => void) | null;
  posthocAvailable?: boolean;
};

function RecipeFields({ variants, recipe, onChange, selectionPending, advanced }: ManualControls & { advanced?: boolean }) {
  const familyVariants = variants.filter((item) => item.model_family === recipe.family);
  const fields = [
    { key: "family", label: "Model ailesi", entries: Object.entries(MODELS),
      available: new Set(variants.map((item) => item.model_family)) },
    { key: "window", label: "Eğitim penceresi", entries: Object.entries(WINDOWS),
      available: new Set(familyVariants.map((item) => item.training_window)) },
    { key: "features", label: "Özellik seti", entries: ["M0", "M1", "M1+SSR"].map((set) => [set, set]),
      available: new Set(familyVariants.filter((item) => item.training_window === recipe.window).map((item) => item.feature_set)) },
  ] as const;
  return fields.filter(({ key }) => advanced ? key !== "family" : key === "family")
    .map(({ key, label, entries, available }) => {
      const choices = entries.filter(([value]) => available.has(value));
      if (key === "features" && choices.length === 1 && choices[0][0] === "M1") {
        return <div className="field" key={key}><span className="control-label">{label}</span>
          <span className="fixed-field-value" data-testid="fixed-feature-set">M1</span></div>;
      }
      if (!choices.length) return null;
      const value = recipe[key] ?? "";
      return <label className="field" key={key}><span className="control-label">{label}</span>
        <select aria-label={label} disabled={selectionPending} value={value}
          onChange={(event) => onChange(key, event.currentTarget.value)}>
          {!available.has(value) && <option value="" hidden>Seçin</option>}
          {choices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>;
    });
}

function LaboratorySuggestions({ manual, selection, years }: {
  manual: ManualControls; selection: ChartSelection; years: readonly [number, number];
}) {
  const { nearestDate } = manual;
  return <>
    {manual.selectionError && <div className="lab-notice" role="alert">
      <p>{manual.selectionError}</p>
      {manual.retrySelection && <button className="button" type="button" onClick={manual.retrySelection}>Yeniden dene</button>}
    </div>}
    {!manual.selectionError && manual.selectionNotice && <div className="lab-notice" role="status">
      <p>{manual.selectionNotice}</p>
    </div>}
    {!manual.dateValid && <div className="lab-notice" role="status">
      <p><strong>{dayLabel(selection.origin)}</strong> tarihi {yearsLabel(years)} değerlendirme döneminin dışında.
        {nearestDate.pending ? " En yakın uygun tarih aranıyor."
          : nearestDate.origin ? ` Önerilen başlangıç ${dayLabel(nearestDate.origin)}, ${hourLabel(nearestDate.origin)} UTC.`
            : nearestDate.error ? " Tarih önerisi yüklenemedi."
              : manual.selectionPending ? " Uygun tahmin aranıyor."
                : " Bu dönemden bir tarih seçin."}</p>
      {nearestDate.origin && <button className="button" type="button"
        onClick={() => manual.acceptDate(nearestDate.origin!)}>Önerilen tarihi kullan</button>}
      {nearestDate.error && <button className="button" type="button" onClick={nearestDate.retry}>Tarih önerisini yeniden dene</button>}
    </div>}
  </>;
}

function PeriodPerformance({ performance, unit }: { performance: Performance; unit: string }) {
  const percent = (value: number | null) => value === null ? "—" : "%" + decimal(value * 100, 2);
  const metric = (value: number | null, metricUnit = "") => value === null ? "—" : decimal(value, 3) + metricUnit;
  const primary = [
    ["MAE", metric(performance.mae, " " + unit), "Mutlak hataların ortalaması."],
    ["RMSE", metric(performance.rmse, " " + unit), "Büyük hatalara daha fazla ağırlık verir."],
    ["R²", metric(performance.r2), "Modelin uyumunu, sabit ortalama tahminine göre özetler."],
    ["Persistence’a göre MAE kazanımı", percent(performance.skill_persistence), "Pozitif değer, daha düşük ortalama mutlak hata demektir."],
  ];
  const details = [
    ["MSE", metric(performance.mse, " (" + unit + ")²")],
    ["Ortalama hata (bias)", metric(performance.bias, " " + unit)], ["Ortak örneklem", count(performance.n)],
    ["Kapsama", percent(performance.coverage)],
    ["Seasonal Naive-24’e göre MAE kazanımı", percent(performance.skill_seasonal_24)],
  ];
  return <section className="period-performance" aria-labelledby="performance-title">
    <h3 id="performance-title">Dönem performansı</h3>
    <dl className="primary-metrics">{primary.map(([label, value, description]) => <div key={label}>
      <dt>{label}</dt><dd>{value}<small>{description}</small></dd></div>)}</dl>
    <details className="metric-details">
      <summary>Ölçüt ayrıntıları</summary>
      <p>{performance.period.replace("-", "–")} · Ölçütler ortak saatler üzerinden hesaplandı.</p>
      <dl>{details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <a href={endpoint("source", { id: performance.source_id })} target="_blank" rel="noreferrer">Ölçütlerin kaynağı</a>
    </details>
  </section>;
}

export function ForecastPanel({ selection, overview, experiment, focus, points, history, theme, unit, horizons, years, onChange, onPick,
  openCases, caseCount, pending, error, retry, manual, notice, performance, performanceError, retryPerformance }: {
  selection: ChartSelection; overview: boolean; experiment?: Experiment; focus?: ForecastPoint; points?: ForecastPoint[];
  history?: Observation[]; theme: Theme;
  unit: string; horizons: Horizon[]; years: readonly [number, number]; onChange: (patch: Partial<ChartSelection>) => void;
  onPick: (origin: string) => void; openCases: () => void; caseCount?: number; pending: boolean; error?: string;
  retry: () => void;
  manual?: ManualControls;
  notice?: string; performance?: Performance; performanceError?: string; retryPerformance: () => void;
}) {
  const focusIndex = points?.findIndex((point) => point.origin.utc === focus?.origin.utc) ?? -1;
  const bounds = [years[0] + "-01-01", years[1] + "-12-31"] as const;
  const caseItem = selection.historicalCase;
  const activeCase = caseItem && caseItem.sample.point.origin.utc === selection.origin &&
    caseItem.sample.experiment.id === experiment?.id ? caseItem : null;
  const modelName = experiment ? MODELS[experiment.model_family] ?? experiment.model_family : "";
  const canRender = Boolean(focus && experiment && (selection.mode === "single" ? history?.length : points?.length));
  const originTime = Date.parse(selection.origin);
  const advance = (delta: number) => {
    if (selection.mode === "single") onPick(iso(originTime + delta * HOUR));
    else if (points?.[focusIndex + delta]) onPick(points[focusIndex + delta].origin.utc);
  };
  const periodControl = <label className="field period-control"><span className="control-label">Değerlendirme</span>
    <select aria-label="Değerlendirme" value={selection.protocol} disabled={manual?.selectionPending}
      onChange={(event) => onChange({ protocol: event.currentTarget.value as Evaluation })}>
      <option value={FOLLOWUP}>{EVALUATION_LABELS[FOLLOWUP]}</option>
      {manual?.posthocAvailable && <option value={POSTHOC}>{EVALUATION_LABELS[POSTHOC]}</option>}
      <option value={ROLLING}>{EVALUATION_LABELS[ROLLING]}</option>
    </select>
  </label>;
  const casesControl = <button className="text-button case-trigger" type="button" onClick={openCases}>
    Örnek tahminler{caseCount ? " (" + caseCount + ")" : ""}
  </button>;
  return <section id="tahmin-ozeti" className={"forecast panel" + (overview ? " forecast-overview" : "")}
    aria-labelledby="forecast-title" aria-busy={pending}>
    <header className="forecast-header">
      <h2 id="forecast-title">{overview ? "Tahmin özeti" : "Kayıtlı tahminler"}</h2>
      {casesControl}
      <div className={"forecast-controls" + (manual ? " manual-controls" : "")}>
      <label className="field"><span className="control-label">Kirletici</span>
        <select aria-label="Kirletici" value={selection.pollutant} disabled={manual?.selectionPending}
          onChange={(event) => onChange({ pollutant: event.currentTarget.value as Pollutant })}>
          {Object.entries(POLLUTANTS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select>
      </label>
      {overview ? <label className="field"><span className="control-label">Tahmin ufku</span>
        <select aria-label="Tahmin ufku" value={selection.horizon} disabled={manual?.selectionPending}
          onChange={(event) => {
            const horizon = Number(event.currentTarget.value) as Horizon;
            if (manual) manual.changeHorizon(horizon);
            else onChange({ horizon });
          }}>
          {horizons.map((horizon) => <option key={horizon} value={horizon}>{horizon} saat</option>)}
        </select>
      </label> : <fieldset className="horizon-field">
        <legend className="control-label">Tahmin ufku</legend>
        <div className="segmented">
          {horizons.map((horizon) => <button type="button" key={horizon} aria-pressed={horizon === selection.horizon}
            disabled={manual?.selectionPending}
            onClick={() => manual?.changeHorizon(horizon)}>{horizon} saat</button>)}
        </div>
      </fieldset>}
      {!manual && periodControl}
      {manual && <RecipeFields {...manual} />}
      <DateField id="forecast-date" label="Başlangıç tarihi" date={selection.day} bounds={bounds}
        disabled={manual?.selectionPending}
        onChange={(value) => onChange({ day: value })} />
      {manual && <label className="field"><span className="control-label">Başlangıç saati (UTC)</span>
        <select aria-label="Başlangıç saati (UTC)" value={selection.origin.slice(11, 16)} disabled={manual.selectionPending} onChange={(event) =>
          onChange({ origin: archiveHour(selection.day, event.currentTarget.value + ":00") })}>
          {Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0") + ":00").map((time) =>
            <option key={time} value={time}>{time}</option>)}
        </select>
      </label>}
      </div>
    </header>
    {manual?.selectionPending && <Loading>Tahmin yükleniyor</Loading>}
    {manual && <LaboratorySuggestions manual={manual} selection={selection} years={years} />}
    {!overview && caseItem && <div className="case-context">
      <div><strong>{CATEGORIES[caseItem.category]}</strong><p>{describeCase(caseItem)}</p>
        {caseItem.paired_sample && <p>M0 tahmini {decimal(caseItem.paired_sample.point.prediction.value, 2)} {unit}.</p>}
        <small>Örnek başlangıcı {timeLabel(caseItem.sample.point.origin.utc)} UTC</small></div>
      <button type="button" className="icon-button" aria-label="Vakayı kapat" onClick={() => onChange({ historicalCase: null })}><X /></button>
    </div>}
    {manual && <div className="chart-type">
      <div className="mode-options" role="group" aria-label="Tahmin görünümü">
        <button type="button" aria-pressed={selection.mode === "series"} onClick={() => onChange({ mode: "series" })}>Saatlik tahminler</button>
        <button type="button" aria-pressed={selection.mode === "single"} onClick={() => onChange({ mode: "single" })}>Tek tahmin</button>
      </div>
    </div>}
    <div className="chart-area">
      {experiment && <h3 className="chart-title"><span data-testid="experiment-model">{modelName}</span>
        {" — "}{selection.horizon} saatlik {POLLUTANTS[selection.pollutant]} tahmini</h3>}
      {error ? <ErrorMessage error={error} retry={retry} /> : notice ? <p className="chart-notice" role="status">{notice}</p> :
        canRender && focus && experiment ? <LoadingBoundary key={experiment.id + "/" + selection.mode} status="Grafik yükleniyor"><ForecastChart
          points={points} history={history} pollutant={selection.pollutant}
          focus={focus} theme={theme} unit={unit} mode={selection.mode} onPick={onPick} /></LoadingBoundary> :
          <Loading>Grafik yükleniyor</Loading>}
    </div>
    {focus && <PointSummary focus={focus} modelName={modelName} unit={unit} showError={Boolean(manual) || !overview || !activeCase}
      allowPrevious={selection.mode === "single" ? originTime > Date.UTC(years[0], 0, 1) : focusIndex > 0}
      allowNext={selection.mode === "single" ? originTime + HOUR < Date.UTC(years[1] + 1, 0, 1)
        : focusIndex >= 0 && focusIndex < (points?.length ?? 0) - 1} advance={advance} />}
    {overview && activeCase && <p className="summary-case">
      {activeCase.selection.error != null && activeCase.selection.best_reference_error != null ?
        <>Bu vakada model hatası <b>{decimal(activeCase.selection.error, 2)} {unit}</b>.<span className="sep"> </span>
          En yakın referansın hatası <b>{decimal(activeCase.selection.best_reference_error, 2)} {unit}</b>.</>
        : describeCase(activeCase)}
      {activeCase.paired_sample && <span> M0 tahmini {decimal(activeCase.paired_sample.point.prediction.value, 2)} {unit}.</span>}
    </p>}
    {manual && experiment && <div className="forecast-method">
      <strong>Kayıtlı tahmin</strong>
    </div>}
    {manual && <details className="advanced-settings forecast-advanced">
      <summary>Gelişmiş ayarlar</summary>
      <div className="forecast-controls advanced-controls">{periodControl}<RecipeFields {...manual} advanced /></div>
      <p>{EVALUATION_METHODS[selection.protocol]}</p>
    </details>}
    {manual && <details className="performance-details">
      <summary>Dönem performansı</summary>
      {performance ? <PeriodPerformance performance={performance} unit={unit} />
        : performanceError ? <ErrorMessage error={performanceError} retry={retryPerformance} /> : null}
    </details>}
  </section>;
}
