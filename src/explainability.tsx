import { useState } from "react";
import { count, dayLabel, decimal, endpoint, FOLLOWUP, HOUR, hourLabel, MODELS, POLLUTANTS, useArchive, WINDOWS,
  type Horizon, type Pollutant, type Theme } from "./archive";
import { analysisHorizons, Filter, SourceList } from "./analysis-fields";
import { AnalysisChart } from "./charts";
import { ErrorMessage, Loading } from "./overview";
import { featureName, groupNames, lagLabel, originOf, sequenceProfile, xaiPath,
  type Diagnostics, type GlobalFeature, type GroupImpact, type LocalRecord, type LocalSample, type SequencePeriod, type XaiTable } from "./xai-data";

const tabs = { global: "Değişken önemi", groups: "Özellik grupları", sequence: "Zamansal katkı", horizons: "Tahmin ufukları" } as const;
type Tab = keyof typeof tabs;
const pollutants = Object.keys(POLLUTANTS) as Pollutant[];
const unit = "µg/m³";
const sign = (value: number, digits = 3) => (value > 0 ? "+" : "") + decimal(value, digits);
const localDate = (value: string) => dayLabel(value) + " " + hourLabel(value) + " UTC";
const recipeFilter = (candidate: string) => ({ "f.candidate_id": candidate });
const methods: Record<string, string> = {
  "Exact interventional TreeSHAP": "TreeSHAP, ağaç yapraklarının tahmine katkısını eğitim referanslarına göre hesaplar.",
  "CatBoost Independent TreeSHAP": "CatBoost Independent TreeSHAP, eğitim referanslarıyla ağaç modelinin katkılarını ayrıştırır.",
  "Integrated Gradients": "Integrated Gradients, referanstan gerçek girdiye doğru model eğimlerini birleştirir. Dizi ve tablo girdileri ayrı kaydedilir.",
  "Permutation SHAP": "Permutation SHAP, özgün girdilerin eklenme sırasını değiştirerek katkıyı sınırlı bir örnekleme bütçesiyle tahmin eder.",
};

export function Explainability({ theme }: { theme: Theme }) {
  const [pollutant, setPollutant] = useState<Pollutant>("no2");
  const [horizon, setHorizon] = useState<Horizon>(6);
  const [model, setModel] = useState("");
  const [tab, setTab] = useState<Tab>("global");
  const catalog = useArchive<XaiTable<Diagnostics>>(xaiPath("xai_diagnostics"));
  const models = catalog.data?.items ?? [];
  const choices = models.filter((item) => item.pollutant === pollutant && item.horizon_hours === horizon);
  const selected = choices.find((item) => item.candidate_id === model) ?? choices[0];
  const features = useArchive<XaiTable<GlobalFeature>>(selected ?
    xaiPath("xai_global", { ...recipeFilter(selected.candidate_id), limit: 500 }) : null);
  const groups = useArchive<XaiTable<GroupImpact>>(tab === "groups" || tab === "horizons" ? xaiPath("xai_block_permutation") : null);
  const periods = useArchive<XaiTable<SequencePeriod>>(tab === "sequence" && selected?.method === "Integrated Gradients"
    ? xaiPath("xai_sequence_periods") : null);
  const globalRows = (features.data?.items ?? []).filter((row) => row.method === selected?.method && row.candidate_id === selected.candidate_id);
  return <div className="comparisons-page analysis-page xai-page">
    <header className="lab-intro"><h1>Açıklanabilir yapay zekâ</h1>
      <p>Model tahmin yaparken hangi bilgilerden yararlanıyor?</p></header>
    <section className="panel comparison-section" aria-labelledby="xai-title">
      <div className="comparison-heading"><h2 id="xai-title">Kilitli M1 modellerinin açıklamaları</h2>
        <div className="forecast-controls">
          <Filter label="Kirletici" value={pollutant} change={(value) => setPollutant(value as Pollutant)}
            options={pollutants.map((value) => ({ value, name: POLLUTANTS[value],
              disabled: !!catalog.data && !models.some((item) => item.pollutant === value && item.horizon_hours === horizon) }))} />
          <Filter label="Tahmin ufku" value={horizon} change={(value) => setHorizon(Number(value) as Horizon)}
            options={analysisHorizons.map((value) => ({ value, name: value + " saat",
              disabled: !!catalog.data && !models.some((item) => item.pollutant === pollutant && item.horizon_hours === value) }))} />
          <Filter label="Kullanılabilir model" value={selected?.candidate_id ?? ""} change={setModel}
            options={selected ? choices.map((item) => ({ value: item.candidate_id, name: MODELS[item.family] }))
              : [{ value: "", name: catalog.pending ? "Yükleniyor" : "Açıklama kaydı yok", disabled: true }]} />
        </div></div>
      <div className="mode-options analysis-tabs xai-tabs" role="tablist" aria-label="Açıklanabilirlik görünümü">
        {(Object.entries(tabs) as [Tab, string][]).map(([key, label]) => <button type="button" role="tab" key={key} id={"xai-tab-" + key}
          aria-selected={tab === key} aria-controls="xai-panel" tabIndex={tab === key ? 0 : -1}
          onKeyDown={(event) => {
            const order = Object.keys(tabs) as Tab[];
            const i = order.indexOf(key);
            const next = event.key === "ArrowRight" ? (i + 1) % order.length : event.key === "ArrowLeft" ? (i + order.length - 1) % order.length
              : event.key === "Home" ? 0 : event.key === "End" ? order.length - 1 : -1;
            if (next < 0) return;
            event.preventDefault();
            setTab(order[next]);
            document.getElementById("xai-tab-" + order[next])?.focus();
          }}
          onClick={() => setTab(key)}>{label}</button>)}
      </div>
      <div role="tabpanel" id="xai-panel" tabIndex={0} aria-labelledby={"xai-tab-" + tab}>
        {catalog.error ? <ErrorMessage error={catalog.error} retry={catalog.retry} /> : catalog.pending ? <Loading>Açıklanmış tarifler yükleniyor</Loading>
          : !selected ? <p className="chart-notice" role="status">Bu kirletici ve ufuk için açıklanabilirlik arşiv kaydı yok.</p> : <>
            {tab === "global" && <>
              <p className="analysis-context"><strong>{selected.method}</strong> · {count(selected.n)} açıklama saati</p>
              {features.error ? <ErrorMessage error={features.error} retry={features.retry} /> : features.pending
                ? <Loading>Özellik atıfları yükleniyor</Loading> : globalRows.length ? <GlobalImportance rows={globalRows} />
                  : <p className="chart-notice" role="status">Bu tarif için eşleşen genel açıklama bulunamadı.</p>}
            </>}
            {(tab === "groups" || tab === "horizons") && (groups.error ? <ErrorMessage error={groups.error} retry={groups.retry} />
              : groups.pending ? <Loading>Blok permütasyonu yükleniyor</Loading> : tab === "groups" ?
                <GroupPanel all={groups.data?.items ?? []} selected={selected} countOfModels={models.length} />
                : <HorizonPanel all={groups.data?.items ?? []} selected={pollutant} />)}
            {tab === "sequence" && (features.error || periods.error ?
              <ErrorMessage error={(features.error ?? periods.error)!} retry={features.error ? features.retry : periods.retry} />
              : features.pending || periods.pending ? <Loading>Sekans katkıları yükleniyor</Loading>
                : <SequencePanel rows={globalRows} periods={periods.data?.items ?? []} selected={selected} theme={theme} />)}
            <details className="metric-details xai-details">
              <summary>Yöntem, örneklem ve sınırlılıklar</summary>
              <p><strong>{MODELS[selected.family]} · {WINDOWS[selected.training_window]} · M1.</strong> {selected.method} için
                {" "}{count(selected.n)} başlangıç saati 2023–2025 arşivinden yıl, mevsim ve gözlenen derişim aralığına göre örneklendi.
                Karşılaştırma tabanı, eğitimden seçilen {selected.background_n} referans girdidir.</p>
              {methods[selected.method] && <p>{methods[selected.method]}</p>}
              <p>Ortalama mutlak atıf, seçili modelin tahmininin referansına göre hangi girdilerle daha çok değiştiğini özetler.
                Aynı bilgiyi taşıyan gecikmeler ve kayan ortalamalar katkıyı paylaşabilir. Sonuçlar örnekleme ve yönteme bağlı model duyarlılığıdır.
                Farklı yöntemlerin ham atıf büyüklükleri ayrı değerlendirilir.</p>
              <SourceList sources={Object.fromEntries([catalog.data?.source, features.data?.source, periods.data?.source, groups.data?.source]
                .filter((source) => !!source).map((source) => [source!.id, source!]))} />
            </details>
          </>}
      </div>
    </section>
    {selected && <LocalExplanation key={selected.candidate_id} selected={selected} />}
  </div>;
}

type Bar = { key: string; label: string; value: number; note?: string };

function XaiBars({ bars, caption, suffix }: { bars: Bar[]; caption: string; suffix: string }) {
  const low = Math.min(0, ...bars.map(({ value }) => value));
  const high = Math.max(0, ...bars.map(({ value }) => value));
  const span = high - low || 1;
  const zero = -100 * low / span;
  return <figure className="xai-bars">
    <figcaption>{caption}</figcaption>
    <ol>{bars.map(({ key, label, value, note }) => {
      const width = Math.abs(100 * value / span);
      return <li key={key}>
        <span className="xai-bar-label">{label}{note && <small>{note}</small>}</span>
        <span className="ranking-track" style={{ "--zero": zero + "%" } as React.CSSProperties} aria-hidden="true">
          <i style={{ left: (value < 0 ? zero - width : zero) + "%", width: width + "%" }}
            data-effect={value < 0 ? "loss" : undefined} />
        </span>
        <strong>{decimal(value, 3)}{suffix}</strong>
      </li>;
    })}</ol>
  </figure>;
}

function GlobalImportance({ rows }: { rows: GlobalFeature[] }) {
  const chart = rows.slice().sort((a, b) => b.mean_abs_attribution - a.mean_abs_attribution).slice(0, 10).map((row) => ({
    key: [row.stream, row.feature, row.lag].join("/"),
    label: featureName(row.feature) + (row.lag === null ? "" : " · " + lagLabel(row.lag)),
    value: row.mean_abs_attribution,
    note: row.stream === "sequence" ? "Geçmiş dizi girdisi" : groupNames[row.group],
  }));
  return <XaiBars bars={chart} caption="Seçili modelde en yüksek 10 ortalama mutlak atıf (µg/m³)" suffix="" />;
}

function groupTable(rows: GroupImpact[]) {
  return <div className="comparison-table-wrap"><table className="comparison-table">
    <thead><tr><th>Özellik grubu</th><th>MAE değişimi (µg/m³)</th><th>Göreli değişim</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.group}><th scope="row">{groupNames[row.group] ?? row.group}</th>
      <td>{sign(row.delta_mae_mean)}</td><td>{sign(row.relative_mae_increase_pct, 2)}%</td></tr>)}</tbody>
  </table></div>;
}

function GroupPanel({ all, selected, countOfModels }: { all: GroupImpact[]; selected: Diagnostics; countOfModels: number }) {
  const common = all.filter((row) => row.scope === "common" && row.n === selected.permutation_n);
  const recipes = [...new Set(common.map((row) => row.candidate_id))];
  const biggest = recipes.filter((id) => common.filter((row) => row.candidate_id === id)
    .sort((a, b) => b.delta_mae_mean - a.delta_mae_mean)[0]?.group === "history").length;
  const items = common.filter((row) => row.candidate_id === selected.candidate_id);
  const fine = all.filter((row) => row.candidate_id === selected.candidate_id && row.scope === "svr_fine");
  if (items.length !== 3) return <p className="chart-notice" role="status">Bu tarifte üç ortak grubun permütasyon kaydı eşleşmedi.</p>;
  return <>
    <p className="analysis-context">{count(items[0].n)} ortak UTC başlangıç saati · {items[0].repeats} tekrar</p>
    {recipes.length === countOfModels && <p className="analysis-note"><strong>{biggest}/{recipes.length}</strong> modelde en büyük MAE artışı,
      kirletici geçmişi bloğu karıştırıldığında görüldü.</p>}
    <XaiBars caption="Grup karıştırıldıktan sonra MAE değişimi (µg/m³)" suffix=""
      bars={items.slice().sort((a, b) => b.delta_mae_mean - a.delta_mae_mean).map((row) =>
        ({ key: row.group, label: groupNames[row.group], value: row.delta_mae_mean, note: sign(row.relative_mae_increase_pct, 2) + "%" }))} />
    <p className="analysis-note">Başlangıç MAE’si {decimal(items[0].base_mae, 3)} {unit}. Her grup 24 saatlik bloklar halinde ayrı karıştırılır.
      Yüzde değişimin paydası karıştırma öncesindeki MAE’dir. Grupların değişimleri birbirine eklenemez.</p>
    {!!fine.length && <details className="metric-details"><summary>SVR için ayrıntılı özellik grupları</summary>{groupTable(fine)}</details>}
  </>;
}

function SequencePanel({ rows, periods, selected, theme }: {
  rows: GlobalFeature[]; periods: SequencePeriod[]; selected: Diagnostics; theme: Theme;
}) {
  if (selected.method !== "Integrated Gradients") return <p className="chart-notice" role="status">
    Bu tarifte sekans Integrated Gradients kaydı yok. Zamansal katkı LSTM ve GRU tariflerinde bulunur.</p>;
  const active = periods.filter((item) => item.candidate_id === selected.candidate_id);
  const profile = sequenceProfile(rows, active);
  const recent = active.find((item) => item.from_lag === -5 && item.to_lag === 0);
  const range = periods.filter((item) => item.from_lag === -5 && item.to_lag === 0).map((item) => item.sequential_share_pct);
  if (!recent || !profile.length) return <p className="chart-notice" role="status">Bu tarifin gerçek dizi adımları ve dönem özeti eşleşmedi.</p>;
  return <>
    <p className="analysis-context">Integrated Gradients · {profile.length} kayıtlı saat adımı · {count(selected.n)} açıklama saati</p>
    <p className="summary-context">Saat adımının mutlak dizi atfındaki payı (%)</p>
    <AnalysisChart points={profile.map((row) => ({ ...row, n: selected.n }))} kind="line" metric="Mutlak IG payı" unit="%" theme={theme} />
    <p className="analysis-note">Başlangıç saati t ile biter. Son 6 saat bu tarifin dizi atfının <strong>%{decimal(recent.sequential_share_pct, 1)}</strong>’ini
      oluşturdu. Dört LSTM/GRU tarifinde bu pay %{decimal(Math.min(...range), 1)}–{decimal(Math.max(...range), 1)} aralığındaydı.</p>
    <details className="metric-details"><summary>Altı saatlik dönemlerin ayrıntısı</summary>
      <p className="analysis-note">Pay, sekans kanal ve zaman koordinatlarındaki ortalama mutlak IG toplamından hesaplanır.
        Tablo bağlamındaki katkılar ayrı tutulur.</p>
      <table className="comparison-table"><thead><tr><th>Geçmiş adımlar</th><th>Mutlak IG toplamı ({unit})</th><th>Dizi içi pay</th></tr></thead>
        <tbody>{active.map((row) => <tr key={row.from_lag}><th scope="row">{lagLabel(row.from_lag)}–{lagLabel(row.to_lag)}</th>
          <td>{decimal(row.sum_mean_abs, 3)}</td><td>%{decimal(row.sequential_share_pct, 2)}</td></tr>)}</tbody></table>
    </details>
  </>;
}

function HorizonPanel({ all, selected }: { all: GroupImpact[]; selected: Pollutant }) {
  const common = all.filter((row) => row.scope === "common");
  const value = (pollutant: Pollutant, horizon: number, group: string) =>
    common.find((item) => item.pollutant === pollutant && item.horizon_hours === horizon && item.group === group)?.relative_mae_increase_pct;
  const delta = (pollutant: Pollutant) => {
    const early = value(pollutant, 1, "weather");
    const late = value(pollutant, 24, "weather");
    return early == null || late == null ? undefined : late - early;
  };
  const sameScope = !!common.length && common.every((item) => item.n === common[0].n && item.repeats === common[0].repeats);
  if (!sameScope) return <p className="chart-notice" role="status">Ufuklar için eşleşen blok permütasyonu özetleri bulunamadı.</p>;
  return <>
    <p className="analysis-context">Meteoroloji bloğu · {count(common[0].n)} ortak UTC saati</p>
    <div className="comparison-table-wrap"><table className="comparison-table xai-horizons">
      <caption>Karıştırma sonrası göreli MAE artışı (%)</caption>
      <thead><tr><th>Kirletici</th>{analysisHorizons.map((hour) => <th key={hour}>{hour} saat</th>)}<th>24 − 1 sa</th></tr></thead>
      <tbody>{pollutants.map((pollutant) => { const change = delta(pollutant); return <tr key={pollutant}>
        <th scope="row">{POLLUTANTS[pollutant]}</th>{analysisHorizons.map((hour) => <td key={hour}>{decimal(value(pollutant, hour, "weather"), 2)}</td>)}
        <td>{change === undefined ? "—" : sign(change, 2)}</td>
      </tr>; })}</tbody>
    </table></div>
    {(delta("pm25") ?? 0) > 0 && (delta("pm10") ?? 0) > 0 && (delta("no2") ?? 0) < 0 && (delta("o3") ?? 0) < 0 &&
      <p className="analysis-note">1 saatten 24 saate meteoroloji bloğunun göreli etkisi PM₂.₅ ve PM₁₀’da arttı, NO₂ ve O₃’te azaldı.
        Son sütun yüzde puan farkıdır. Ufukların model ailesi ve eğitim penceresi farklı olabilir.</p>}
    <details className="metric-details"><summary>{POLLUTANTS[selected]} için üç özellik grubunun ufuklara göre değişimi</summary>
      <table className="comparison-table"><caption>Göreli MAE artışı (%)</caption><thead><tr><th>Grup</th>
        {analysisHorizons.map((hour) => <th key={hour}>{hour} saat</th>)}</tr></thead>
        <tbody>{["history", "weather", "calendar"].map((group) => <tr key={group}><th scope="row">{groupNames[group]}</th>
          {analysisHorizons.map((hour) => <td key={hour}>{decimal(value(selected, hour, group), 2)}</td>)}</tr>)}</tbody></table>
    </details>
  </>;
}

function LocalExplanation({ selected }: { selected: Diagnostics }) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState("");
  const list = useArchive<XaiTable<LocalSample>>(open ?
    xaiPath("xai_local", { ...recipeFilter(selected.candidate_id), "f.rank": 1 }) : null);
  const examples = list.data?.items ?? [];
  const current = examples.find((example) => originOf(example) === chosen) ?? examples[0];
  const origin = current ? originOf(current) : "";
  const point = useArchive<LocalRecord>(origin ? endpoint("explanations", {
    protocol: FOLLOWUP, recipe: selected.candidate_id, origin, detail: "true",
  }) : null);
  const values = useArchive<XaiTable<LocalSample>>(current ?
    xaiPath("xai_local", { ...recipeFilter(selected.candidate_id), "f.datetime_utc": current.datetime_utc, limit: 500 }) : null);
  const record = point.data?.items.find((item) => item.recipe === selected.candidate_id && item.origin_utc === origin)?.attribution;
  const match = record && current && record.origin_utc === origin && record.method === selected.method &&
    Date.parse(record.target_utc) === Date.parse(origin) + selected.horizon_hours * HOUR &&
    Math.abs(record.prediction - current.prediction) < 1e-8 && record.actual === current.actual &&
    Math.abs(record.base - current.reference_prediction) < 1e-8;
  const rows = match ? values.data?.items.filter((row) => originOf(row) === origin && row.method === record.method)
    .sort((a, b) => a.rank - b.rank).slice(0, 8) : undefined;
  const error = list.error ?? point.error ?? values.error;
  return <section className="panel comparison-section">
    <details className="xai-local" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Arşivdeki yerel tahmin açıklamaları</summary>
      <p className="analysis-note">Yerel atıf, seçili UTC başlangıcındaki tahminin kendi referansına göre değişimini gösterir.</p>
      {examples.length > 0 && <Filter label="Arşiv açıklama saati" value={origin} change={setChosen}
        options={examples.map((row) => ({ value: originOf(row), name: localDate(originOf(row)) + " · " + row.band }))} />}
      {error ? <ErrorMessage error={error} retry={list.error ? list.retry : point.error ? point.retry : values.retry} /> :
        list.pending || point.pending || values.pending ? <Loading>Yerel açıklama yükleniyor</Loading> :
          rows?.length && record ? <>
            <p className="analysis-context">{localDate(origin)} → {localDate(record.target_utc)}
              {" · "}Tahmin {decimal(record.prediction, 2)} · Referans {decimal(record.base, 2)} · Ölçüm {decimal(record.actual, 2)} {unit}</p>
            <div className="comparison-table-wrap"><table className="comparison-table"><caption>En büyük işaretli katkılar (µg/m³)</caption>
              <thead><tr><th>Girdi</th><th>Katkı</th></tr></thead>
              <tbody>{rows.map((row) => <tr key={row.rank}><th scope="row">{featureName(row.input)}</th><td>{sign(row.attribution)}</td></tr>)}</tbody>
            </table></div>
            <SourceList sources={point.data?.sources} />
          </> : open && <p className="chart-notice" role="status">Bu seçim için eşleşen yerel açıklama kaydı bulunamadı.</p>}
    </details>
  </section>;
}
