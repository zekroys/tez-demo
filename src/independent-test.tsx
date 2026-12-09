import { useMemo, useState } from "react";
import { count, decimal, endpoint, FOLLOWUP, MODELS, POLLUTANTS, useArchive, useArchiveBatch,
  WINDOWS, type Pollutant, type Source } from "./archive";
import { type MetricsResponse } from "./comparison-data";
import { analysisHorizons, Filter, SourceList } from "./analysis-fields";
import { ErrorMessage, Loading } from "./overview";

type Scenario = {
  pollutant: Pollutant;
  horizon_hours: 1 | 6 | 24;
  selected_family: string;
  selected_window: string;
  historical_family: string;
  historical_window: string | null;
  historical_reference_mae: number;
  selected_mae: number;
  n: number;
  test_delta_mae: number;
  retained: boolean;
};
type Bootstrap = {
  pollutant: Pollutant;
  horizon_hours: number;
  block_hours: 24 | 168;
  replicates: number;
  n: number;
  delta_mae: number;
  ci95_low: number;
  ci95_high: number;
  p_one_sided: number;
  p_holm: number;
  reject_holm: boolean;
};
type Analysis<T> = { items: T[]; source: Source };
type MetricValue = { period: string; role: string; n: number; mae: number; rmse: number; mask_id: string };
type Metrics = MetricsResponse & { items: MetricValue[]; sources?: Record<string, Source> };

const pollutantOrder = Object.keys(POLLUTANTS) as Pollutant[];
const keyOf = (pollutant: Pollutant, horizon: number) => pollutant + ":" + horizon;
const signed = (value: number, digits = 3) => (value > 0 ? "+" : "") + decimal(value, digits);

function metricPath(row: Scenario, role: "selected" | "historical_reference", scope: "pooled" | "year") {
  const historical = role === "historical_reference";
  const family = historical ? row.historical_family : row.selected_family;
  const window = historical ? row.historical_window : row.selected_window;
  return endpoint("metrics", {
    protocol: FOLLOWUP,
    pollutant: row.pollutant,
    horizon_hours: row.horizon_hours,
    model_family: family,
    training_window: window ?? "none",
    feature_set: family === "persistence" ? "none" : "M1",
    role,
    scope,
  });
}

function findMetric(response: Metrics | undefined, period: string) {
  return response?.items.find((item) => item.role === "prediction" && item.period === period);
}

export function IndependentTest({ presentation = false }: { presentation?: boolean }) {
  const [pollutant, setPollutant] = useState<Pollutant>("no2");
  const [horizon, setHorizon] = useState<(typeof analysisHorizons)[number]>(1);
  const followup = useArchive<Analysis<Scenario>>(endpoint("analysis", { protocol: FOLLOWUP, topic: "followup" }));
  const bootstrap = useArchive<Analysis<Bootstrap>>(endpoint("analysis", { protocol: FOLLOWUP, topic: "significance" }));
  const scenarios = useMemo(() => (followup.data?.items ?? []).slice().sort((a, b) =>
    pollutantOrder.indexOf(a.pollutant) - pollutantOrder.indexOf(b.pollutant) ||
    a.horizon_hours - b.horizon_hours), [followup.data]);
  const pooledPaths = scenarios.flatMap((row) =>
    [metricPath(row, "selected", "pooled"), metricPath(row, "historical_reference", "pooled")]);
  const pooledMetrics = useArchiveBatch<Metrics>(pooledPaths.length ? pooledPaths : null);
  const selected = scenarios.find((row) => row.pollutant === pollutant && row.horizon_hours === horizon);
  const detailMetrics = useArchiveBatch<Metrics>(selected ? [
    metricPath(selected, "selected", "pooled"),
    metricPath(selected, "historical_reference", "pooled"),
    metricPath(selected, "selected", "year"),
    metricPath(selected, "historical_reference", "year"),
  ] : null);
  const trials = bootstrap.data?.items.filter((item) => item.pollutant === pollutant && item.horizon_hours === horizon) ?? [];
  const selectedPooled = findMetric(detailMetrics.data?.[0], "2023-2025");
  const historicPooled = findMetric(detailMetrics.data?.[1], "2023-2025");
  const metricSampleMismatch = Boolean(selected && !detailMetrics.pending && detailMetrics.data &&
    (selectedPooled?.n !== selected.n || historicPooled?.n !== selected.n ||
      selectedPooled?.mask_id !== historicPooled?.mask_id));
  const comparisonError = followup.error ?? bootstrap.error ?? pooledMetrics.error;
  const comparisonRetry = followup.error ? followup.retry : bootstrap.error ? bootstrap.retry : pooledMetrics.retry;
  const detailSources = Object.assign({}, ...((detailMetrics.data ?? []).map((item) => item.sources ?? {})));
  const sources = {
    ...(followup.data ? { [followup.data.source.id]: followup.data.source } : {}),
    ...(bootstrap.data ? { [bootstrap.data.source.id]: bootstrap.data.source } : {}),
    ...detailSources,
  };
  const displayRows = scenarios.map((row, index) => {
    const pair = pooledMetrics.data?.slice(index * 2, index * 2 + 2) ?? [];
    return {
      row,
      selected: findMetric(pair[0], "2023-2025"),
      historical: findMetric(pair[1], "2023-2025"),
      tests: bootstrap.data?.items.filter((test) =>
        test.pollutant === row.pollutant && test.horizon_hours === row.horizon_hours) ?? [],
    };
  }).sort((a, b) =>
    pollutantOrder.indexOf(a.row.pollutant) - pollutantOrder.indexOf(b.row.pollutant) ||
    a.row.horizon_hours - b.row.horizon_hours);
  const chosenCandidateHasLowest = selected ? selected.selected_mae < selected.historical_reference_mae : false;
  const identical = selected ? selected.selected_mae === selected.historical_reference_mae : false;

  return <div className="comparisons-page independent-page">
    <header className="research-hero">
      <p className="research-eyebrow">Bulgular</p>
      <h1>Bağımsız test sonuçları</h1>
      <p>Bu takip, model tariflerinin doğrulama sonrasındaki dönemde nasıl davrandığını ölçer.</p>
    </header>

    <details className="metric-details independent-context">
        <summary>Model seçimi ve değerlendirme kapsamı</summary>
        <p>Model ve eğitim penceresi 2019–2022 doğrulama sonuçlarıyla seçilip, takip puanlamasından önce kilitlendi.
          2023–2025 sonuçları bu seçimde, ayarlamada veya eğitimde kullanılmadı. Dönem tarihsel tez çalışmasında
          daha önce incelendiğinden, burada “tamamen daha önce görülmemiş kör test” değil, kilitli dönem dışı takip olarak sunulur.</p>
    </details>

    <section className="panel comparison-section independent-overview" aria-labelledby="independent-overview-title">
      <div className="comparison-heading">
        <h2 id="independent-overview-title">Takip senaryosu</h2>
        <div className="forecast-controls">
          <Filter label="Kirletici" value={pollutant} change={(value) => setPollutant(value as Pollutant)}
            options={pollutantOrder.map((value) => ({ value, name: POLLUTANTS[value] }))} />
          <Filter label="Tahmin ufku" value={horizon} change={(value) => setHorizon(Number(value) as typeof horizon)}
            options={analysisHorizons.map((value) => ({ value, name: value + " saat" }))} />
        </div>
      </div>
      <details className="metric-details" open={presentation || undefined}>
      <summary>12 senaryonun sonuç tablosu</summary>
      <p className="independent-sign-convention">Negatif ΔMAE, kilitli modelde daha düşük gözlenen hata demektir.
        Düşük gözlenen hata tek başına istatistiksel üstünlük değildir.</p>
      {comparisonError ? <ErrorMessage error={comparisonError} retry={comparisonRetry} /> :
        followup.pending || bootstrap.pending ? <Loading>Takip sonuçları yükleniyor</Loading> : <>
          {pooledMetrics.error && <ErrorMessage error={pooledMetrics.error} retry={pooledMetrics.retry} />}
          <p className="scenario-scroll-hint">Tabloyu yatay kaydırarak tüm ölçütleri inceleyin.</p>
          <div className="comparison-table-wrap independent-table-wrap" tabIndex={0} role="region"
            aria-label="On iki bağımsız takip senaryosunun sonuç tablosu">
            <table className="comparison-table independent-table">
              <caption>Ortak örneklem MAE/RMSE (µg/m³) · 2023–2025 · n her iki rolle eşleşir</caption>
              <thead><tr><th>Senaryo</th><th>Kilitli model / tarihsel referans</th>
                <th>MAE · kilitli / referans</th><th>RMSE · kilitli / referans</th>
                <th>Tekil %95 GA · Holm</th><th>Düşük gözlenen MAE · n (iki rol)</th></tr></thead>
              <tbody>{displayRows.map(({ row, selected: candidate, historical, tests }) => {
                const isSelected = row.pollutant === pollutant && row.horizon_hours === horizon;
                const lower = row.selected_mae < row.historical_reference_mae ? row.selected_family
                  : row.selected_mae > row.historical_reference_mae ? row.historical_family : null;
                return <tr key={keyOf(row.pollutant, row.horizon_hours)} data-selected={isSelected}
                  data-testid={"independent-row-" + keyOf(row.pollutant, row.horizon_hours)}>
                  <th scope="row"><button type="button" className="independent-scenario-link" aria-pressed={isSelected}
                    onClick={() => { setPollutant(row.pollutant); setHorizon(row.horizon_hours); }}>
                    {POLLUTANTS[row.pollutant]} · {row.horizon_hours} sa
                  </button></th>
                  <td className="independent-model-cell">
                    <div><strong>Kilitli:</strong><span>{MODELS[row.selected_family] ?? row.selected_family}</span>
                      <small>{WINDOWS[row.selected_window]} · M1</small></div>
                    <div><strong>Referans:</strong><span>{MODELS[row.historical_family] ?? row.historical_family}</span>
                      <small>{row.historical_family === "persistence"
                        ? "Tarihsel yöntem" : `${WINDOWS[row.historical_window ?? ""]} · M1`}</small></div>
                  </td>
                  <td>{decimal(row.selected_mae, 3)} / {decimal(row.historical_reference_mae, 3)}
                    <small><strong data-effect={row.test_delta_mae < 0 ? "gain" : row.test_delta_mae > 0 ? "loss" : "neutral"}>
                      Δ {signed(row.test_delta_mae)} µg/m³</strong> · {signed(100 * row.test_delta_mae / row.historical_reference_mae, 2)}% / tarihsel MAE</small></td>
                  <td>{candidate && historical ? `${decimal(candidate.rmse, 3)} / ${decimal(historical.rmse, 3)}` : "—"}</td>
                  <td>{[24, 168].map((block) => {
                    const test = tests.find((item) => item.block_hours === block);
                    return <small key={block} data-supported={test?.reject_holm ?? false}>{block} sa · {test
                      ? `[${signed(test.ci95_low)}, ${signed(test.ci95_high)}] · Holm ${test.reject_holm ? "destek" : "destek yok"}`
                      : "—"}</small>;
                  })}</td>
                  <td>{lower ? MODELS[lower] ?? lower : "Eşit MAE"}
                    <small>{decimal(Math.min(row.selected_mae, row.historical_reference_mae), 3)} µg/m³ · betimsel</small>
                    <small>n = {count(row.n)}</small></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          <p className="analysis-note">“İki rol arasında düşük MAE”, yalnızca tabloda gösterilen kilitli aday ile onun
            tarihsel karşılaştırıcısını betimler; takip döneminde yeniden model seçimi veya tüm model havuzunun sıralaması değildir.</p>
        </>}
      </details>
    </section>

    {selected && <section className="panel comparison-section independent-detail" aria-labelledby="independent-detail-title">
      <div className="comparison-heading">
        <div><p className="research-eyebrow">Senaryo incelemesi</p>
          <h2 id="independent-detail-title">{POLLUTANTS[pollutant]} · {horizon} saat</h2>
          <p>Kilitli: {MODELS[selected.selected_family]} · {WINDOWS[selected.selected_window]} · M1
            {" "} <span className="sep">/</span> Tarihsel: {MODELS[selected.historical_family] ?? selected.historical_family}
            {selected.historical_window ? ` · ${WINDOWS[selected.historical_window]}` : " · önceden tanımlı yöntem"}</p></div>
      </div>
      <div className="independent-detail-grid">
        <div><span className="independent-detail-label">Kilitli model MAE</span><strong>{decimal(selected.selected_mae, 3)} µg/m³</strong></div>
        <div><span className="independent-detail-label">Tarihsel referans MAE</span><strong>{decimal(selected.historical_reference_mae, 3)} µg/m³</strong></div>
        <div><span className="independent-detail-label">ΔMAE · model − referans</span>
          <strong data-effect={selected.test_delta_mae < 0 ? "gain" : selected.test_delta_mae > 0 ? "loss" : "neutral"}>
            {signed(selected.test_delta_mae)} µg/m³
            <small>{signed(100 * selected.test_delta_mae / selected.historical_reference_mae, 2)}% · tarihsel MAE’ye göre</small>
          </strong>
        </div>
        <div><span className="independent-detail-label">Ortak değerlendirme</span><strong>{count(selected.n)} saat</strong></div>
      </div>
      {selected && !detailMetrics.pending && metricSampleMismatch &&
        <p className="inline-error" role="alert">MAE, RMSE veya ortak maske arşiv kayıtları arasında eşleşmedi; teknik ayrıntı gizlendi.</p>}
      {detailMetrics.error && <ErrorMessage error={detailMetrics.error} retry={detailMetrics.retry} />}
      {!detailMetrics.error && (detailMetrics.pending ? <Loading>Yıllık ve RMSE sonuçları yükleniyor</Loading> :
        !metricSampleMismatch && detailMetrics.data && <>
          <div className="comparison-table-wrap">
            <table className="comparison-table independent-annual-table">
              <caption>Yıllık performans · UTC başlangıç yılı · MAE ve RMSE µg/m³</caption>
              <thead><tr><th>Yıl</th><th>Kilitli MAE / RMSE</th><th>Tarihsel MAE / RMSE</th><th>Ortak n</th></tr></thead>
              <tbody>{["2023", "2024", "2025"].map((year) => {
                const candidate = findMetric(detailMetrics.data?.[2], year);
                const historic = findMetric(detailMetrics.data?.[3], year);
                return <tr key={year}><th scope="row">{year}</th>
                  <td>{candidate ? `${decimal(candidate.mae, 3)} / ${decimal(candidate.rmse, 3)}` : "—"}</td>
                  <td>{historic ? `${decimal(historic.mae, 3)} / ${decimal(historic.rmse, 3)}` : "—"}</td>
                  <td>{candidate && historic && candidate.n === historic.n ? count(candidate.n) : "—"}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          <details className="metric-details independent-statistics">
            <summary>Güven aralıkları, Holm testi ve örneklem ayrıntıları</summary>
            <p>İki kol aynı origin–hedef eşleşmelerinde karşılaştırılır. ΔMAE = kilitli model − tarihsel referans;
              negatif değer gözlenen hata azalmasıdır. Tekil %95 güven aralıkları ve Holm düzeltilmiş p değerleri
              ayrı raporlanır. 24 saat birincil, 168 saatlik blok duyarlılık analizidir.</p>
            <p>{trials.some((test) => test.reject_holm) ? "En az bir Holm ailesinde aday lehine destek var."
              : "Bu senaryoda aday lehine Holm desteği yok."}</p>
            {bootstrap.error ? <ErrorMessage error={bootstrap.error} retry={bootstrap.retry} /> :
              bootstrap.pending ? <Loading>İstatistikler yükleniyor</Loading> :
                <div className="comparison-table-wrap"><table className="comparison-table">
                  <thead><tr><th>UTC blok</th><th>ΔMAE</th><th>Tekil %95 GA</th><th>Ham p</th>
                    <th>Holm p</th><th>Düzeltilmiş karar</th><th>Tekrar / n</th></tr></thead>
                  <tbody>{[24, 168].map((block) => {
                    const test = trials.find((item) => item.block_hours === block);
                    return <tr key={block}><th scope="row">{block} saat</th>{test ? <>
                      <td>{signed(test.delta_mae)}</td>
                      <td>[{signed(test.ci95_low)}, {signed(test.ci95_high)}] µg/m³</td>
                      <td>{decimal(test.p_one_sided, 4)}</td><td>{decimal(test.p_holm, 4)}</td>
                      <td>{test.reject_holm ? "Aday lehine destek" : "Düzeltilmiş eşik aşılmadı"}</td>
                      <td>{count(test.replicates)} / {count(test.n)}</td>
                    </> : <td colSpan={6}>Bu senaryo için bootstrap kaydı yok.</td>}</tr>;
                  })}</tbody>
                </table></div>}
            <p>Tek yönlü bootstrap testi aday lehine iyileşmeyi sınar. Eşiğin aşılmaması eşitliği kanıtlamaz;
              gözlenen artış da bu testte tek başına anlamlı kötüleşme olarak yorumlanmaz.</p>
          </details>
          <details className="metric-details independent-technical">
            <summary>Teknik ölçütler ve kaynak kayıtları</summary>
            <p>Kilitli model RMSE: {selectedPooled ? decimal(selectedPooled.rmse, 3) : "—"} µg/m³ ·
              tarihsel referans RMSE: {historicPooled ? decimal(historicPooled.rmse, 3) : "—"} µg/m³ ·
              ortak maske: {selectedPooled?.mask_id === historicPooled?.mask_id ? "eşleşti" : "eşleşme yok"}.</p>
            <SourceList sources={sources} />
          </details>
        </>)}
      <div className="independent-reading-note" role="note">
        <strong>{identical ? "İki kayıt aynı MAE verdi." : chosenCandidateHasLowest
          ? "Kilitli model bu iki karşılaştırma rolünde daha düşük MAE verdi."
          : "Tarihsel referans bu iki karşılaştırma rolünde daha düşük MAE verdi."}</strong>
        <span>{trials.some((test) => test.reject_holm) ? " En az bir istatistiksel test hata azalmasını destekledi."
          : " İstatistiksel testler aday lehine hata azalmasını desteklemedi."}</span>
      </div>
    </section>}
  </div>;
}
