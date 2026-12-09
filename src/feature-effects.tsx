import { useState } from "react";
import { count, decimal, endpoint, MODELS, POLLUTANTS, ROLLING, useArchive, WINDOWS,
  type Horizon, type Pollutant, type Source } from "./archive";
import { analysisHorizons, Filter, modelFamilies, SourceList } from "./analysis-fields";
import { type RankResponse, type RankedExperiment } from "./comparison-data";
import { ErrorMessage, Loading } from "./overview";

type Effect = "weather" | "ssr";
type StudyTable<T> = { items: T[]; total: number; source: Source };
type Group = {
  dimension: string; level: string; configurations: number; improved: number; worsened: number; tied: number;
  median_gain_mae: number; median_mae_pct: number;
  holm_24_improved: number; holm_24_worsened: number; holm_168_improved: number; holm_168_worsened: number;
  holm_both_improved: number; holm_both_worsened: number;
};
type Pooled = {
  pollutant: Pollutant; horizon_hours: Horizon; model_family: string; training_window: string; n: number;
  m0_mae: number; m1_mae: number; m1_ssr_mae: number;
  m0_m1_gain_mae: number; m0_m1_mae_pct: number; m1_m1_ssr_gain_mae: number; m1_m1_ssr_mae_pct: number;
};
type Trial = {
  contrast: string; reference: string; extended: string; n: number; block_hours: number;
  replicates: number; alpha: number; gain_mae: number; ci95_low: number; ci95_high: number;
  p_raw: number; p_holm: number; reject_holm: boolean;
};

const modes = {
  weather: { title: "Meteoroloji", question: "Standart hava bilgileri eklenince tahmin hatası nasıl değişiyor?",
    contrast: "m0_m1", reference: "M0", extended: "M1" },
  ssr: { title: "Güneş radyasyonu", question: "Net yüzey güneş radyasyonu standart meteorolojiye ne katıyor?",
    contrast: "m1_m1_ssr", reference: "M1", extended: "M1+SSR" },
} as const;
const pollutants = Object.keys(POLLUTANTS) as Pollutant[];
const sample = { protocol: ROLLING };
const close = (first: number, second: number) => Math.abs(first - second) < 1e-8;
const signed = (value: number, digits = 3) => (value > 0 ? "+" : "") + decimal(value, digits);
const tone = (value: number) => value > 0 ? "gain" : value < 0 ? "loss" : "neutral";

function SummaryStatistics({ row, no2 }: { row: Group; no2?: Group }) {
  return <details className="metric-details effect-significance">
    <summary>İstatistiksel test özeti</summary>
    <p>Holm düzeltmesi sonrası desteklenen değişimler.</p>
    {no2 && <p>NO₂, 6 saat için {no2.holm_both_improved}/{no2.configurations} azalma her iki Holm analizinde desteklendi.</p>}
    <dl>
      <div><dt>24 saatlik blok</dt><dd>{row.holm_24_improved} azalma · {row.holm_24_worsened} artış</dd></div>
      <div><dt>168 saatlik blok</dt><dd>{row.holm_168_improved} azalma · {row.holm_168_worsened} artış</dd></div>
      <div><dt>Her iki blokta</dt><dd>{row.holm_both_improved} azalma · {row.holm_both_worsened} artış</dd></div>
    </dl>
  </details>;
}

function FeatureDefinitions({ mode, sources }: { mode: Effect; sources: Record<string, Source> }) {
  return <details className="metric-details effect-definitions">
    <summary>Özellik setleri ve deney kapsamı</summary>
    <dl>
      <div><dt>M0 · 22 tablo sütunu</dt><dd>Kirleticinin geçmiş ölçümleri, 3, 6 ve 24 saatlik ortalamalar ve UTC takvimi.
        Gecikmeler 1 saatten 168 saate uzanır.</dd></div>
      <div><dt>M1 · 30 tablo sütunu</dt><dd>M0’a ERA5 sıcaklığı, bağıl nemi, rüzgâr hızı ve yönü, yüzey basıncı ve toplam yağış eklenir.
        Rüzgâr yönü ayrıca sinüs ve kosinüs olarak kodlanır.</dd></div>
      {mode === "ssr" && <div><dt>M1+SSR · 39 tablo sütunu</dt><dd>M1’e saatin SSR değeri, 1, 3, 6, 12 ve 24 saatlik gecikmeler
        ve 3, 6 ve 24 saatlik ortalamalar eklenir. Saat etiketi birikim aralığının bitişidir.
        Önceki bir saatin enerji birikimi J/m² cinsindedir ve 3.600’e bölünerek saatlik ortalama W/m² girdisine dönüştürülür.</dd></div>}
    </dl>
    <p>Tablo sütunlarına ek olarak LSTM ve GRU zaman dizisi girdileri kullanır. Karşılaştırmalar, aynı model ailesi,
      eğitim penceresi, kirletici ve ufukta ortak değerlendirme saatlerine dayanır.</p>
    <p>{mode === "weather"
      ? "Önceki altı aileli 216 karşılaştırma ayrı bir deneydir. Buradaki sonuçlar güncel dokuz aileli matrise aittir."
      : "Önceki 12 seçili tarifli SSR çalışması ayrı bir deneydir. Buradaki sonuçlar 2019–2022 Rolling matrisine aittir."}</p>
    <SourceList sources={sources} />
  </details>;
}

function ScenarioEffects({ items, select }: { items: Group[]; select: (pollutant: Pollutant, horizon: Horizon) => void }) {
  const scenarios = pollutants.flatMap((pollutant) => analysisHorizons.map((horizon) =>
    ({ pollutant, horizon, row: items.find((item) => item.dimension === "pollutant_horizon" && item.level === `${pollutant} / ${horizon}`) })));
  const scale = Math.max(1e-8, ...scenarios.map(({ row }) => Math.abs(row?.median_mae_pct ?? 0)));
  return <section className="panel comparison-section" aria-labelledby="effect-scenarios">
    <div className="comparison-heading"><h2 id="effect-scenarios">Kirletici ve ufka göre MAE değişimi</h2></div>
    <p className="summary-context">Medyan göreli MAE kazancı · Pozitif değer hata azalmasıdır. Bir senaryoyu seçerek aynı koşulun ayrıntısına geçin.</p>
    <figure className="effect-scenarios" aria-label="12 senaryonun sıfır merkezli medyan MAE kazancı grafiği">
      <figcaption><span>Senaryo</span><span className="effect-axis"><span>−{decimal(scale, 2)}%</span><span>0</span>
        <span>+{decimal(scale, 2)}%</span></span><span>Medyan</span><span>Azaldı / Arttı</span></figcaption>
      {scenarios.map(({ pollutant, horizon, row }) => {
        const value = row?.median_mae_pct ?? 0;
        const width = 50 * Math.abs(value) / scale;
        return <div className="effect-scenario" key={pollutant + horizon}>
          <button className="text-button" type="button" onClick={() => select(pollutant, horizon)}>{POLLUTANTS[pollutant]} · {horizon} sa</button>
          <span className="effect-track" aria-hidden="true">{row && <i data-effect={tone(value)}
            style={{ left: (value < 0 ? 50 - width : 50) + "%", width: value === 0 ? "2px" : width + "%" }} />}</span>
          <strong data-effect={row ? tone(value) : "neutral"}>{row ? signed(value) + "%" : "—"}</strong>
          <span className="effect-count">{row ? `${row.improved} / ${row.worsened}` : "—"}
            {row?.tied ? <small>{row.tied} eşit</small> : null}</span>
        </div>;
      })}
    </figure>
    <p className="summary-context">Yeşil azalma, turuncu artış, gri nötr sonuç. Çubuklar gözlenen değişimi gösterir.
      İstatistiksel kararlar Holm tablolarında yer alır.</p>
  </section>;
}

function ComparisonMetrics({ reference, extended, gain, percent }: {
  reference: RankedExperiment; extended: RankedExperiment; gain: number; percent: number;
}) {
  const metrics = [["mae", "MAE (µg/m³)"], ["rmse", "RMSE (µg/m³)"], ["mse", "MSE ((µg/m³)²)"], ["r2", "R² (boyutsuz)"]] as const;
  return <>
    <div className="comparison-table-wrap"><table className="comparison-table effect-metrics">
      <caption>{count(reference.n)} ortak değerlendirme saati</caption>
      <thead><tr><th>Ölçüt</th><th>{reference.feature_set}</th><th>{extended.feature_set}</th></tr></thead>
      <tbody>{metrics.map(([key, label]) => <tr key={key}><th scope="row">{label}</th>
        <td>{decimal(reference[key], key === "r2" ? 4 : 3)}</td><td>{decimal(extended[key], key === "r2" ? 4 : 3)}</td>
      </tr>)}</tbody>
    </table></div>
    <p className="analysis-note"><strong data-effect={tone(gain)}>MAE kazancı {signed(gain, 5)} µg/m³ · {signed(percent)}%</strong>
      {" "}{gain > 0 ? "Genişletilmiş sette hata azaldı." : gain < 0 ? "Genişletilmiş sette hata arttı." : "MAE değişmedi."}</p>
  </>;
}

function TrialDetails({ trials, source, error, pending, retry }: {
  trials: Trial[]; source?: Source; error?: string; pending: boolean; retry: () => void;
}) {
  return <details className="metric-details effect-trials">
    <summary>Bootstrap, güven aralığı ve Holm sonuçları</summary>
    <p>Yayımlanmış testler, eşleştirilmiş mutlak hata farklarını yıl içinde UTC bloklarıyla yeniden örnekler.
      Güven aralıkları tekil %95 aralıklardır. Holm düzeltmesi her blok genişliğinde çoklu karşılaştırmaları hesaba katar.
      Düzeltilmiş eşik altındaki sonuç istatistiksel destek gösterir. Bu karar etkinin büyüklüğünü veya nedenini belirlemez.</p>
    {error ? <ErrorMessage error={error} retry={retry} /> : pending ? <Loading>Bootstrap sonuçları yükleniyor</Loading> :
      <div className="comparison-table-wrap" tabIndex={0} role="region" aria-label="Bootstrap istatistik tablosu">
        <table className="comparison-table effect-bootstrap">
          <thead><tr><th>Blok</th><th>Tekil %95 GA (µg/m³)</th><th>Ham p</th><th>Holm p</th><th>Holm kararı</th></tr></thead>
          <tbody>{[24, 168].map((hours) => {
            const test = trials.find((item) => item.block_hours === hours);
            return <tr key={hours}><th scope="row">{hours} saat</th>{test ? <>
              <td>{signed(test.ci95_low, 5)} ile {signed(test.ci95_high, 5)}</td>
              <td>{decimal(test.p_raw, 6)}</td><td>{decimal(test.p_holm, 6)}</td>
              <td>{test.reject_holm ? (test.gain_mae > 0 ? "Azalma destekleniyor" : test.gain_mae < 0
                ? "Artış destekleniyor" : "Anlamlı fark") : "Eşiği geçmedi"}<small>α = {decimal(test.alpha, 2)}</small></td>
            </> : <td colSpan={4}>Eşleşen yayımlanmış test bulunamadı.</td>}</tr>;
          })}</tbody>
        </table>
      </div>}
    {!!trials.length && <p>Her blok uzunluğunda {count(trials[0].replicates)} tekrar kullanıldı.
      {" "}{trials.length === 2 && trials.every((item) => item.reject_holm)
        ? "Her iki blok genişliğinde de Holm eşiği geçildi." : ""}</p>}
    {source && <SourceList sources={{ [source.id]: source }} />}
  </details>;
}

export function FeatureEffects({ mode }: { mode: Effect }) {
  const study = modes[mode];
  const [pollutant, setPollutant] = useState<Pollutant>("no2");
  const [horizon, setHorizon] = useState<Horizon>(6);
  const [family, setFamily] = useState("xgboost");
  const [window, setWindow] = useState("last_10_calendar_years");
  const groups = useArchive<StudyTable<Group>>(endpoint("analysis", { ...sample, topic: "contrast_groups", "f.contrast": study.contrast }));
  const performance = useArchive<StudyTable<Pooled>>(endpoint("analysis", { ...sample, topic: "meteorology_and_ssr", limit: 400 }));
  const all = groups.data?.items.find((row) => row.dimension === "all" && row.level === "all");
  const no2 = groups.data?.items.find((row) => row.dimension === "pollutant_horizon" && row.level === "no2 / 6");
  const available = performance.data?.items ?? [];
  const matching = available.find((row) => row.pollutant === pollutant && row.horizon_hours === horizon &&
    row.model_family === family && row.training_window === window);
  const query = { ...sample, pollutant, horizon_hours: horizon, model_family: family, training_window: window };
  const rank = useArchive<RankResponse & { sources: Record<string, Source> }>(matching ? endpoint("ranking", query) : null);
  const reference = rank.data?.items.find((row) => row.feature_set === study.reference);
  const extended = rank.data?.items.find((row) => row.feature_set === study.extended);
  const gain = matching ? mode === "weather" ? matching.m0_m1_gain_mae : matching.m1_m1_ssr_gain_mae : undefined;
  const percent = matching ? mode === "weather" ? matching.m0_m1_mae_pct : matching.m1_m1_ssr_mae_pct : undefined;
  const valid = !!(matching && reference && extended && reference.n > 0 &&
    reference.mask_id && reference.mask_id === extended.mask_id && reference.n === extended.n && reference.n === matching.n &&
    reference.mae !== null && extended.mae !== null &&
    close(reference.mae - extended.mae, gain!) && close(100 * (reference.mae - extended.mae) / reference.mae, percent!));
  const stats = useArchive<StudyTable<Trial>>(valid ? endpoint("analysis", { ...sample, topic: "significance",
    "f.contrast": study.contrast, "f.pollutant": pollutant, "f.horizon_hours": horizon,
    "f.model_family": family, "f.training_window": window }) : null);
  const trials = (stats.data?.items ?? []).filter((trial) => trial.contrast === study.contrast &&
    trial.n === matching?.n && trial.reference === study.reference && trial.extended === study.extended && close(trial.gain_mae, gain!));
  const retry = rank.error ? rank.retry : performance.retry;

  return <div className="comparisons-page analysis-page">
    <header className="lab-intro"><h1>{study.title}</h1><p>{study.question}</p></header>
    <section className="panel comparison-section" aria-labelledby="effect-overview">
      <div className="comparison-heading"><h2 id="effect-overview">{study.reference} → {study.extended}</h2></div>
      <p className="summary-context">Dokuz model ailesi</p>
      <p className="analysis-note">{mode === "weather" ?
        "M0 kirleticinin geçmişini ve takvimi kullanır. M1 buna standart ERA5 hava bilgilerini birlikte ekler. Fark, bu girdi grubuyla eğitilmiş modellerin tahmin farkıdır."
        : "SSR, yüzeye gelen ve yüzeyden yansıyan kısa dalga güneş enerjisi arasındaki farktır. Tez, saatlik net radyasyonun (W/m²) standart meteorolojiye ek bilgi sağlayıp sağlamadığını inceler."}</p>
      {groups.error ? <ErrorMessage error={groups.error} retry={groups.retry} /> : groups.pending ? <Loading>Eşleştirilmiş sonuçlar yükleniyor</Loading> :
        all ? <>
          <dl className="effect-headline">
            <div><dt>Eşleştirilmiş karşılaştırma</dt><dd>{count(all.configurations)}</dd></div>
            <div><dt>MAE azaldı</dt><dd>{all.improved}/{all.configurations}</dd></div>
            <div><dt>İyileşme oranı</dt><dd>%{decimal(100 * all.improved / all.configurations, 1)}</dd></div>
            <div><dt>Medyan MAE azalması</dt><dd>%{decimal(all.median_mae_pct, 3)}</dd></div>
          </dl>
          <p className="analysis-note">Medyan MAE kazancı {signed(all.median_gain_mae, 5)} µg/m³. {all.worsened} karşılaştırmada hata arttı.
            {all.tied > 0 && ` ${all.tied} karşılaştırmada hata değişmedi.`}</p>
          {mode === "ssr" && no2 && <p className="analysis-note"><strong>NO₂, 6 saat</strong> için MAE {no2.improved}/{no2.configurations} karşılaştırmada azaldı.
            {" "}Diğer senaryolarda sonuçların yönü değişti.</p>}
          <SummaryStatistics row={all} no2={mode === "ssr" ? no2 : undefined} />
        </> : <p className="chart-notice">Bu karşıtlık için genel arşiv özeti bulunamadı.</p>}
      <FeatureDefinitions mode={mode} sources={Object.fromEntries([groups.data?.source, performance.data?.source]
        .filter((source): source is Source => !!source).map((source) => [source.id, source]))} />
    </section>
    <section className="panel comparison-section" id="effect-detail" aria-labelledby="effect-detail-title">
      <div className="comparison-heading"><h2 id="effect-detail-title">Eşleştirilmiş deney ayrıntısı</h2>
        <div className="forecast-controls">
          <Filter label="Kirletici" value={pollutant} change={(value) => setPollutant(value as Pollutant)}
            options={pollutants.map((value) => ({ value, name: POLLUTANTS[value],
              disabled: !!performance.data && !available.some((row) => row.pollutant === value && row.horizon_hours === horizon &&
                row.model_family === family && row.training_window === window) }))} />
          <Filter label="Tahmin ufku" value={horizon} change={(value) => setHorizon(Number(value) as Horizon)}
            options={analysisHorizons.map((value) => ({ value, name: value + " saat",
              disabled: !!performance.data && !available.some((row) => row.pollutant === pollutant && row.horizon_hours === value &&
                row.model_family === family && row.training_window === window) }))} />
          <Filter label="Model ailesi" value={family} change={setFamily} options={modelFamilies.map(([value, name]) => ({ value, name,
            disabled: !!performance.data && !available.some((row) => row.pollutant === pollutant && row.horizon_hours === horizon &&
              row.model_family === value && row.training_window === window) }))} />
        </div></div>
      <details className="advanced-settings comparison-advanced"><summary>Gelişmiş ayarlar</summary>
        <div className="forecast-controls"><Filter label="Eğitim penceresi" value={window} change={setWindow}
          options={Object.entries(WINDOWS).map(([value, name]) => ({ value, name,
            disabled: !!performance.data && !available.some((row) => row.pollutant === pollutant && row.horizon_hours === horizon &&
              row.model_family === family && row.training_window === value) }))} /></div>
        <p>MAE kazancı, referans setin MAE değerinden genişletilmiş setin MAE değerinin çıkarılmasıdır.
          Yüzde, bu farkın referans setin MAE değerine oranıdır.</p>
      </details>
      {rank.error || performance.error ? <ErrorMessage error={(rank.error ?? performance.error)!} retry={retry} /> :
        rank.pending || performance.pending ? <Loading>Ortak örneklem denetleniyor</Loading> :
          valid && reference && extended && gain !== undefined && percent !== undefined ? <>
            <p className="summary-context">{POLLUTANTS[pollutant]} · {horizon} saat · {MODELS[family]} · {WINDOWS[window]}</p>
            <ComparisonMetrics reference={reference} extended={extended} gain={gain} percent={percent} />
            <TrialDetails trials={trials} source={stats.data?.source} pending={stats.pending} error={stats.error} retry={stats.retry} />
          </> : <p className="chart-notice" role="status">Bu seçim için ortak maske ve arşiv metrikleri eşleşmedi.</p>}
    </section>
    {groups.data && <ScenarioEffects items={groups.data.items} select={(next, hours) => {
      setPollutant(next); setHorizon(hours);
      document.getElementById("effect-detail")?.scrollIntoView({ block: "start" });
    }} />}
  </div>;
}
