import { count, decimal, endpoint, FOLLOWUP, MODELS, OBSERVATIONS, POLLUTANTS, ROLLING, useArchive,
  useArchiveBatch, WINDOWS, type Catalog, type Findings, type Pollutant, type Source } from "./archive";
import { type RankResponse } from "./comparison-data";
import { SourceList } from "./analysis-fields";
import { ErrorMessage, Loading } from "./overview";

type WinningRecipe = {
  model_family: string;
  pollutant: Pollutant;
  horizon_hours: number;
  training_window: string;
  scenario: string;
  mae: number;
  rmse: number;
  n: number;
};
type WindowCounts = { family: string; all_history: number; last_10_calendar_years: number; last_5_calendar_years: number };
type FollowupRow = {
  pollutant: Pollutant;
  horizon_hours: number;
  selected_family: string;
  historical_family: string;
  selected_mae: number;
  historical_reference_mae: number;
  test_delta_mae: number;
  ci95_low: number;
  ci95_high: number;
  reject_holm: boolean;
};
type Permutation = {
  candidate_id: string;
  scope: string;
  group: string;
  delta_mae_mean: number;
};
type Dataset<T> = { items: T[]; source: Source };
type RankingEvidence = RankResponse & { sources?: Record<string, Source> };

const pollutantOrder = Object.keys(POLLUTANTS) as Pollutant[];

function SourceDetails({ sources }: { sources: Record<string, Source> }) {
  return <details className="metric-details scientific-sources">
    <summary>Deney dönemleri ve kaynak kayıtları</summary>
    <p>2019–2022 Rolling doğrulama · 2023–2025 kilitli M1 takibi.</p>
    <SourceList sources={sources} />
  </details>;
}

function Question({ number, title, children, links }: {
  number: number; title: string; children: React.ReactNode; links: { href: string; label: string }[];
}) {
  return <article className="research-question">
    <span className="research-question-number">{String(number).padStart(2, "0")}</span>
    <div><h3>{title}</h3><div className="research-answer">{children}</div>
      <nav className="research-links" aria-label={`${title} ayrıntıları`}>
        {links.map((link) => <a className="button" href={link.href} key={link.href}>{link.label}</a>)}
      </nav>
    </div>
  </article>;
}

export function ScientificResults() {
  const catalog = useArchive<Catalog>(endpoint("catalog"));
  const findings = useArchive<Findings>(endpoint("findings"));
  const winners = useArchive<Dataset<WinningRecipe>>(endpoint("analysis", { protocol: ROLLING, topic: "winning_recipes" }));
  const windows = useArchive<Dataset<WindowCounts>>(endpoint("analysis", { protocol: ROLLING, topic: "window_counts" }));
  const followup = useArchive<Dataset<FollowupRow>>(endpoint("analysis", { protocol: FOLLOWUP, topic: "followup" }));
  const permutation = useArchive<Dataset<Permutation>>(endpoint("analysis", { protocol: FOLLOWUP, topic: "xai_block_permutation" }));
  const ranking = useArchive<RankingEvidence>(endpoint("ranking", {
    protocol: ROLLING, pollutant: "no2", horizon_hours: 6, scope: "pooled",
  }));
  const findingSourceIds = findings.data ? [...new Set([
    ...findings.data.rolling.sources,
    ...findings.data.followup.sources,
    findings.data.publication.source,
  ])] : [];
  const findingSources = useArchiveBatch<Source>(findingSourceIds.length
    ? findingSourceIds.map((id) => endpoint("source", { id })) : null);
  const archivedFindingSources = Object.fromEntries((findingSources.data ?? [])
    .map((source) => [source.id, source]));
  const sourceMap: Record<string, Source> = {
    ...archivedFindingSources,
    ...(winners.data ? { [winners.data.source.id]: winners.data.source } : {}),
    ...(windows.data ? { [windows.data.source.id]: windows.data.source } : {}),
    ...(followup.data ? { [followup.data.source.id]: followup.data.source } : {}),
    ...(permutation.data ? { [permutation.data.source.id]: permutation.data.source } : {}),
    ...(ranking.data?.sources ?? {}),
  };
  const waiting = catalog.pending || findings.pending || winners.pending || windows.pending ||
    followup.pending || permutation.pending || ranking.pending || findingSources.pending;
  const errorSource = catalog.error ? [catalog, catalog.retry] as const
    : findings.error ? [findings, findings.retry] as const
      : winners.error ? [winners, winners.retry] as const
        : windows.error ? [windows, windows.retry] as const
          : followup.error ? [followup, followup.retry] as const
            : permutation.error ? [permutation, permutation.retry] as const
              : ranking.error ? [ranking, ranking.retry] as const
                : findingSources.error ? [findingSources, findingSources.retry] as const : null;
  const modelFamilies = new Set((ranking.data?.items ?? []).map((item) => item.model_family));
  const featureSets = new Set((ranking.data?.items ?? []).map((item) => item.feature_set).filter(Boolean));
  const windowFields = windows.data?.items[0]
    ? Object.keys(windows.data.items[0]).filter((key) => key !== "family") : [];
  const yearRange = catalog.data?.protocols.find((protocol) => protocol.id === OBSERVATIONS)?.years ?? [2004, 2025];
  const rollingCounts = findings.data?.rolling;
  const followupCounts = findings.data?.followup;
  const commonPermutation = (permutation.data?.items ?? []).filter((item) => item.scope === "common");
  const groupedPermutation = new Map<string, Permutation[]>();
  for (const item of commonPermutation) {
    groupedPermutation.set(item.candidate_id, [...(groupedPermutation.get(item.candidate_id) ?? []), item]);
  }
  const historyMostImportant = [...groupedPermutation.values()].filter((items) =>
    items.slice().sort((a, b) => b.delta_mae_mean - a.delta_mae_mean)[0]?.group === "history").length;
  const supportRows = followup.data?.items ?? [];
  const o3Long = supportRows.find((row) => row.pollutant === "o3" && row.horizon_hours === 24);
  const supportModelCount = groupedPermutation.size;

  return <div className="comparisons-page scientific-page">
    <header className="research-hero scientific-hero">
      <p className="research-eyebrow">Araştırmanın hikâyesi · Madrid Casa de Campo</p>
      <h1>Bilimsel sonuçlar</h1>
      <p>Hava kalitesi tahmininde hangi bilgilerin işe yaradığını, hangi koşullarda ve ne ölçüde değiştiğini
        ortak bir zaman çizelgesi üzerinde inceledik.</p>
    </header>

    {errorSource && <ErrorMessage error={errorSource[0].error ?? "Kaynak verisi yüklenemedi."} retry={errorSource[1]} />}
    {waiting && <Loading>Araştırma kaynakları yükleniyor</Loading>}

    <section className="research-purpose">
      <p className="research-eyebrow">Araştırmanın amacı</p>
      <h2>Bir sonraki saati ve ertesi günü daha iyi tahmin etmek için hangi veriler gerekir?</h2>
      <p>Madrid’deki Casa de Campo istasyonunda NO₂, O₃, PM₁₀ ve PM₂.₅ derişimlerinin 1, 6 ve 24 saatlik tahmini
        incelendi. Odak, kirletici geçmişine standart meteorolojinin ve ayrıca net yüzey güneş radyasyonunun (SSR)
        eklenmesinin ölçülen hata üzerindeki katkısıdır.</p>
    </section>

    <section className="research-scope" aria-labelledby="scope-heading">
      <div className="research-section-title"><div><p className="research-eyebrow">Araştırmanın kapsamı</p>
        <h2 id="scope-heading">Tek bir istasyon, uzun bir saatlik kayıt</h2></div>
        <span>Gözlemsel kaynak dönemi · UTC</span></div>
      <dl className="research-scope-grid">
        <div><dt>Veri dönemi</dt><dd>{yearRange[0]}–{yearRange[1]}</dd><small>Casa de Campo · Madrid</small></div>
        <div><dt>Kirletici</dt><dd>{catalog.data ? count(catalog.data.pollutants.length) : "—"}</dd>
          <small>{catalog.data?.pollutants.map((item) => POLLUTANTS[item]).join(" · ") ?? "Ölçüm hedefi"}</small></div>
        <div><dt>Model ailesi</dt><dd>{ranking.data ? count(modelFamilies.size) : "—"}</dd><small>Ortak karşılaştırma protokolü</small></div>
        <div><dt>Tahmin ufku</dt><dd>{catalog.data ? count(catalog.data.horizon_hours.length) : "—"}</dd>
          <small>{catalog.data?.horizon_hours.join(" · ") ?? "Saat" } saat</small></div>
        <div><dt>Eğitim penceresi</dt><dd>{windows.data ? count(windowFields.length) : "—"}</dd>
          <small>5 yıl · 10 yıl · tüm geçmiş</small></div>
        <div><dt>Özellik seti</dt><dd>{ranking.data ? count(featureSets.size) : "—"}</dd><small>M0 · M1 · M1+SSR</small></div>
        <div><dt>Rolling deney hücresi</dt><dd>{catalog.data ? count(catalog.data.counts.rolling_cells) : "—"}</dd>
          <small>Hücre sayısı, tekil eğitilmiş model sayısı değildir.</small></div>
        <div><dt>Arşiv tahmini</dt><dd>{catalog.data ? decimal(catalog.data.counts.rolling_prediction_rows / 1_000_000, 1) + " milyon" : "—"}</dd>
          <small>{catalog.data ? count(catalog.data.counts.rolling_prediction_rows) : "—"} Rolling tahmin kaydı</small></div>
      </dl>
      <p className="research-caveat">3.888 hücre; aile, kirletici, ufuk, eğitim penceresi, dış kat ve girdi kolu birleşimlerini sayar.
        Bu değer benzersiz model dosyası sayısı olarak yorumlanmamalıdır.</p>
    </section>

    <section className="research-section research-questions" aria-labelledby="questions-heading">
      <div className="research-section-title"><div><p className="research-eyebrow">Temel sorular ve kısa cevaplar</p>
        <h2 id="questions-heading">Sonuçlar tek bir kazanan göstermiyor</h2></div>
        <span>Her bulgu kendi protokolü ve örneklemi içinde okunmalı.</span></div>

      <Question number={1} title="Hangi modeller hangi kirletici ve tahmin ufkunda başarılı?"
        links={[{ href: "#model-karsilastirmalari", label: "Model karşılaştırmalarını aç" }]}>
        <p>Doğrulama matrisindeki en düşük MAE, kirletici ve ufka göre değişti; {winners.data
          ? new Set(winners.data.items.map((row) => row.model_family)).size : "—"} aile en az bir senaryoda birinci oldu.
          Bu sıralama yalnız eşleşen değerlendirme saatlerindeki gözlenen hatayı özetler.</p>
        {winners.error ? <ErrorMessage error={winners.error} retry={winners.retry} /> : winners.pending
          ? <Loading>Rolling kazananları yükleniyor</Loading> : <details className="metric-details research-evidence">
            <summary>12 kirletici–ufuk senaryosunun liderleri</summary>
            <p className="summary-context">2019–2022 Rolling doğrulama · Aynı değerlendirme protokolündeki sonuçlar.</p>
            <div className="comparison-table-wrap"><table className="comparison-table">
              <thead><tr><th>Kirletici</th><th>Ufuk</th><th>Model ailesi</th><th>Pencere / özellik</th>
                <th>MAE</th><th>Ortak n</th></tr></thead>
              <tbody>{[...(winners.data?.items ?? [])].sort((a, b) =>
                pollutantOrder.indexOf(a.pollutant) - pollutantOrder.indexOf(b.pollutant) ||
                a.horizon_hours - b.horizon_hours).map((row) => <tr key={row.pollutant + row.horizon_hours}>
                <th scope="row">{POLLUTANTS[row.pollutant]}</th><td>{row.horizon_hours} sa</td>
                <td>{MODELS[row.model_family] ?? row.model_family}</td>
                <td>{WINDOWS[row.training_window]} · {row.scenario}</td>
                <td>{decimal(row.mae, 3)} µg/m³</td><td>{count(row.n)}</td>
              </tr>)}</tbody>
            </table></div>
          </details>}
      </Question>

      <Question number={2} title="Daha uzun eğitim geçmişi her zaman daha iyi sonuç veriyor mu?"
        links={[{ href: "#egitim-gecmisi", label: "Eğitim geçmişi analizine git" }]}>
        <p>Hayır. M1 içindeki 108 aile–kirletici–ufuk pencere karşılaştırmasında 5 yıl {rollingCounts?.m1_window_wins.last_5_calendar_years ?? "—"},
          {" "}10 yıl {rollingCounts?.m1_window_wins.last_10_calendar_years ?? "—"} ve tüm geçmiş {rollingCounts?.m1_window_wins.all_history ?? "—"} kez en düşük MAE’yi verdi.
          Sonuç, her senaryoda daha uzun pencerenin üstün olduğunu göstermiyor.</p>
      </Question>

      <Question number={3} title="Meteoroloji ve farklı özellik setleri tahmin performansına ne kattı?"
        links={[{ href: "#meteoroloji", label: "Meteoroloji sonuçlarını aç" }]}>
        <p>Kirletici geçmişi ve takvime standart ERA5 meteorolojisi eklenen M0→M1 karşılaştırmasında
          {rollingCounts ? ` ${rollingCounts.weather.improved}/${rollingCounts.weather.configurations}` : " —"} eşleşmede MAE düştü;
          medyan göreli azalma %{rollingCounts ? decimal(rollingCounts.weather.median_mae_pct, 3) : "—"} oldu.
          Sekiz meteoroloji sütunu birlikte değiştiği için bu sonuç tek bir değişkenin etkisini ayırmaz.</p>
      </Question>

      <Question number={4} title="Güneş radyasyonu hangi koşullarda fayda sağlıyor?"
        links={[{ href: "#gunes-radyasyonu", label: "SSR analizini aç" }]}>
        <p>Güneş radyasyonu eklendiğinde genel medyan MAE azalması %{rollingCounts
          ? decimal(rollingCounts.ssr.median_mae_pct, 3) : "—"} oldu. Altı saatlik NO₂ tahmininde hata
          {" "}{rollingCounts?.no2_6h.improved ?? "—"}/{rollingCounts?.no2_6h.n ?? "—"} eşleşmede düştü. Etkinin yönü senaryoya göre değişti.</p>
        <details className="metric-details"><summary>İstatistiksel destek</summary>
          <p>NO₂’nin 6 saatlik tahmininde {rollingCounts?.no2_6h.holm_both_improved ?? "—"} eşleşmede hata azalması iki Holm analizinde de desteklendi.</p>
        </details>
      </Question>

      <Question number={5} title="Doğrulamadaki iyileşmeler bağımsız takipte korundu mu?"
        links={[{ href: "#bagimsiz-test", label: "Bağımsız test sonuçlarına git" }]}>
        <p>Yedi yeni tarifin altısında ortalama mutlak hata azalması takipte de sürdü.
          O₃’ün 24 saatlik tahmininde GRU, tarihsel XGBoost’a göre daha yüksek hata verdi.</p>
        <details className="metric-details"><summary>İstatistiksel destek ve değerlendirme kapsamı</summary>
          <p>12 karşılaştırmanın dördü hem 24 hem 168 saatlik Holm analizinde aday lehine desteklendi.
            {o3Long && ` O₃ için gözlenen fark ${decimal(o3Long.test_delta_mae, 3)} µg/m³. Tekil %95 güven aralığı [${decimal(o3Long.ci95_low, 3)}, ${decimal(o3Long.ci95_high, 3)}] sıfırı kapsadı.`}</p>
          <p>2023–2025 verileri model eğitiminde ve parametre seçiminde kullanılmadı. Bu dönem tez çalışmasının önceki sürümünde de incelenmişti.</p>
        </details>
      </Question>

      <Question number={6} title="Modeller tahmin yaparken hangi bilgilerden yararlanıyor?"
        links={[{ href: "#aciklanabilir-yapay-zeka", label: "Açıklanabilirlik analizini aç" }]}>
        <p>{supportModelCount > 0 ? `${historyMostImportant}/${supportModelCount} kilitli modelde` : "Açıklama arşivinde"}
          {" "}en büyük blok-permütasyon MAE artışı kirletici geçmişi karıştırıldığında görüldü.
          Bu, seçili modellerin girdi duyarlılığıdır; fiziksel nedensellik kanıtı değildir. İlişkili gecikmeler ve
          meteorolojik değişkenler atıfları paylaşabilir.</p>
      </Question>
    </section>

    <section className="research-section research-contributions" aria-labelledby="contributions-heading">
      <div className="research-section-title"><div><p className="research-eyebrow">Araştırmanın özgün katkıları</p>
        <h2 id="contributions-heading">Yeni algoritma iddiası değil, eşleştirilmiş kanıt</h2></div></div>
      <ul className="contribution-list">
        <li><strong>Uzun dönemli, saatlik karşılaştırma.</strong> 2004–2025 Casa de Campo kaydı tek bir zaman sözleşmesi ve korunmuş boşluklarla incelendi.</li>
        <li><strong>Eğitim geçmişini sistematik sınama.</strong> 5 yıl, 10 yıl ve genişleyen geçmiş; dokuz model ailesi ve kirletici–ufuk gruplarıyla karşılaştırıldı.</li>
        <li><strong>Model ve girdi kapsamını eşleştirme.</strong> Dört kirletici, üç ufuk ve M0/M1/M1+SSR kolları ortak değerlendirme saatlerinde ele alındı.</li>
        <li><strong>Marjinal meteoroloji katkısını ayırma.</strong> Standart meteoroloji ile SSR’nin ek katkısı farklı karşıtlıklar olarak raporlandı; olumsuz ve olumlu yönler korundu.</li>
        <li><strong>Kilitli dönem dışı takip.</strong> M1 adaylarının önceki doğrulama kararları, sonraki dönem sonuçları seçimden ayrı tutularak incelendi.</li>
        <li><strong>İstatistik ve açıklanabilirliği birleştirme.</strong> Hata farkları, istatistiksel destek ve modelin hangi girdilerden yararlandığı ayrı ayrı değerlendirildi.</li>
      </ul>
    </section>

    <section className="research-section research-limitations" aria-labelledby="limitations-heading">
      <div className="research-section-title"><div><p className="research-eyebrow">Sınırlılıklar</p>
        <h2 id="limitations-heading">Bulguların geçerli olduğu sınırlar</h2></div></div>
      <p className="research-limitations-intro">Bu demo tarihsel arşiv ve doğrulanmış sonuçları inceler; gerçek zamanlı operasyonel hava kalitesi tahmin sistemi değildir.</p>
      <details className="metric-details"><summary>İstasyon, veri geçmişi ve genellenebilirlik</summary>
        <p>Tek hava kalitesi istasyonu ve tek ERA5 ızgara noktası kullanılmıştır. Ortak uygunluk maskeleri eksik hedef ve girdileri dışarıda bırakır;
          sonuçlar başka istasyon, bölge, yeni yıl veya eksik saatlere otomatik olarak genellenemez.</p>
      </details>
      <details className="metric-details"><summary>Retrospektif ERA5 girdileri ve operasyonel erişim</summary>
        <p>ERA5 yeniden analizinin geçerlilik saati, verinin yayımlandığı veya tahmin anında erişilebilir olduğu saat değildir.
          Gözlem aralığının fiziksel tamamlanması ve yayın gecikmesi de ayrıdır. Operasyonel kullanım için anlık erişilebilir
          meteoroloji ve ölçüm kaynakları ayrıca doğrulanmalıdır.</p>
      </details>
      <details className="metric-details"><summary>Model tarifleri ve seçim dönemi</summary>
        <p>Aileler belgelenmiş tariflerle karşılaştırıldı; tüm aileler için eşit bütçeli kapsamlı hiperparametre taraması yapılmadı.
          2023–2025 seçime ve eğitime girmedi, ancak tarihsel tez çalışmasında daha önce incelendi; yeni ve tamamen kör dönem olarak adlandırılmaz.</p>
      </details>
      <details className="metric-details"><summary>İstatistiksel belirsizlik</summary>
        <p>Blok aralıkları ve Holm kararları kaydedilmiş karşılaştırma aileleri ve sabit tarifler içindir. Küçük gözlenen fark,
          istatistiksel destek veya pratik önemle aynı değildir. Seçilmiş alt gruplar ve yıllık kırılımlar betimsel kalabilir.</p>
      </details>
      <details className="metric-details"><summary>Açıklanabilirliğin sınırı</summary>
        <p>SHAP, Integrated Gradients ve permütasyon sonuçları belirli model, örnek ve referansa bağlıdır.
          İlişkili girdiler atıfları paylaşabilir; yöntemler model davranışını betimler, fiziksel nedenselliği kanıtlamaz.</p>
      </details>
    </section>

    <footer className="research-footer">
      <SourceDetails sources={sourceMap} />
    </footer>
  </div>;
}
