import { useEffect, useRef, useState } from "react";
import { dayLabel, decimal, endpoint, HOUR, hourLabel, iso, MODELS, useArchive,
  type ArchiveForecast, type Experiment, type Observations } from "./archive";
import { ErrorMessage } from "./overview";

type Device = "cpu" | "cuda";
type Availability = { available: boolean; reason?: string; tolerance?: number; execution_device?: Device };
type Inference = {
  prediction: number; unit: string; source_type: "local_model_inference"; model_sha256: string;
  origin_utc: string; target_utc: string; observation_cutoff_utc: string; experiment_id: string;
  model_family: string; feature_set: string; load_ms: number; prepare_ms: number; inference_ms: number; cached: boolean;
  execution_device?: Device;
};
type Outcome = { key: string; result: Inference; archive?: ArchiveForecast; actual: number | null; archiveError: boolean };
const timestamp = (value: string) => `${dayLabel(value)} ${hourLabel(value)} UTC`;

export function ModelInference({ experiment, origin, dateValid }: { experiment?: Experiment; origin: string; dateValid: boolean }) {
  const status = useArchive<Availability>(experiment ? endpoint("inference/status", { experiment_id: experiment.id }) : null);
  const [mode, setMode] = useState<"archive" | "model">("archive");
  const [outcome, setOutcome] = useState<Outcome>();
  const [loading, setLoading] = useState("");
  const [failure, setFailure] = useState<{ key: string; text: string }>();
  const active = useRef<AbortController | null>(null);
  const key = experiment ? experiment.id + "/" + origin : "";
  const result = outcome?.key === key ? outcome : undefined;
  const enabled = status.data?.available === true;
  const running = loading === key && !!key;
  const local = mode === "model" && enabled;

  useEffect(() => {
    setLoading("");
    return () => { active.current?.abort(); };
  }, [key]);

  async function run() {
    if (!experiment || !dateValid || !enabled) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setLoading(key);
    setFailure(undefined);
    setOutcome(undefined);
    const signal = controller.signal;
    try {
      const response = await fetch(endpoint("inference"), { method: "POST", signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ experiment_id: experiment.id, origin }) });
      const value = await response.json();
      if (!response.ok) throw new Error(value.message ?? "Yerel çıkarım tamamlanamadı.");
      const prediction = value as Inference;
      if (prediction.source_type !== "local_model_inference" || prediction.experiment_id !== experiment.id || prediction.origin_utc !== origin)
        throw new Error("Çıkarım sonucu seçilen deney ve saatle eşleşmedi.");
      let archive: ArchiveForecast | undefined;
      let archiveError = false;
      try {
        const archiveResponse = await fetch(endpoint("forecast", { experiment_id: experiment.id, origin }), { signal });
        if (!archiveResponse.ok) throw new Error("Archive unavailable");
        archive = await archiveResponse.json() as ArchiveForecast;
        if (archive.point.origin.utc !== prediction.origin_utc || archive.point.target.utc !== prediction.target_utc)
          throw new Error("Archive timestamp mismatch");
      } catch {
        archive = undefined;
        archiveError = true;
      }
      let actual = archive?.point.outcome.actual ?? null;
      if (actual === null && !signal.aborted) {
        try {
          const observationResponse = await fetch(endpoint("observations", { from: prediction.target_utc,
            to: iso(Date.parse(prediction.target_utc) + HOUR) }), { signal });
          if (observationResponse.ok) {
            const observations: Observations = await observationResponse.json();
            actual = observations.items.find((item) => item.time.utc === prediction.target_utc)?.pollutants[experiment.pollutant] ?? null;
          }
        } catch {
          actual = null;
        }
      }
      if (!signal.aborted) setOutcome({ key, result: prediction, archive, actual, archiveError });
    } catch (error) {
      if (!signal.aborted) setFailure({ key, text: error instanceof Error && !(error instanceof TypeError)
        ? error.message : "Yerel model servisine bağlanılamadı." });
    } finally {
      if (!signal.aborted) setLoading("");
    }
  }

  if (!experiment) return null;
  return <section className="inference-panel" aria-labelledby="inference-title"
    data-inference-ready={!status.pending} data-inference-enabled={enabled}
    data-inference-device={status.data?.execution_device ?? "cpu"}>
    <div className="inference-controls">
      <h3 id="inference-title">Tahmin yöntemi</h3>
      <div className="mode-options" role="group" aria-label="Tahmin yöntemi seçenekleri">
        <button type="button" aria-pressed={!local} onClick={() => setMode("archive")}>Arşiv tahmini</button>
        <button type="button" disabled={!enabled} aria-pressed={local} onClick={() => setMode("model")}>Modeli çalıştır</button>
      </div>
      {local && <button type="button" className="button inference-submit" disabled={!dateValid || running}
        onClick={() => void run()}>{running ? "Model çalışıyor…" : "Tahmin Et"}</button>}
    </div>
    {status.error ? <ErrorMessage error={status.error} retry={status.retry} /> :
      status.data && !enabled && <p className="analysis-note">{status.data.reason}</p>}
    {local && <>
      <p className="analysis-note">Yeni tahmin burada, kayıtlı tahmin grafikte gösterilir.</p>
      {failure?.key === key && <ErrorMessage error={failure.text} retry={() => void run()} />}
      {result ? <InferenceOutcome outcome={result} tolerance={status.data?.tolerance} /> :
        <details className="metric-details"><summary>Hesaplama ayrıntıları</summary>
          <p className="analysis-note">{status.data?.execution_device === "cuda" ? "CUDA" : "CPU"}, arşiv ölçümlerini ve sonradan yayımlanan ERA5 verilerini kullanır.</p>
        </details>}
    </>}
  </section>;
}

function InferenceOutcome({ outcome, tolerance }: { outcome: Outcome; tolerance?: number }) {
  const { result, archive, actual } = outcome;
  const saved = archive?.point.prediction.value ?? null;
  const difference = saved === null ? null : result.prediction - saved;
  const error = actual === null ? null : Math.abs(result.prediction - actual);
  const values = [
    ["Yeni tahmin", result.prediction, 4], ["Arşiv tahmini", saved, 4], ["Gerçekleşen ölçüm", actual, 4],
    ["Mutlak tahmin hatası", error, 4],
  ] as const;
  return <div className="inference-outcome" aria-live="polite">
    <h4>{MODELS[result.model_family] ?? result.model_family} · {result.feature_set}</h4>
    <p className="summary-context">Başlangıç etiketi {timestamp(result.origin_utc)} · Hedef {timestamp(result.target_utc)}</p>
    <dl>{values.map(([label, value, digits], index) => <div key={label}>
      <dt>{label}</dt><dd data-testid={"inference-value-" + index}>{value === null ? "Veri yok" :
        decimal(value, digits) + " " + result.unit}</dd></div>)}</dl>
    {difference !== null && tolerance != null && Math.abs(difference) > tolerance && <p className="inline-error" role="alert">
      Yeni çıkarım bu saatte doğrulama toleransını aştı. Arşiv değeri ayrı gösteriliyor.</p>}
    {outcome.archiveError && <p className="analysis-note">Karşılaştırma için arşiv kaydı okunamadı.</p>}
    <details className="metric-details"><summary>Model, zaman ve süre ayrıntıları</summary>
      <p className="analysis-note">{result.execution_device === "cuda" ? "CUDA" : "CPU"}, arşiv ölçümlerini ve sonradan yayımlanan ERA5 verilerini kullanır.</p>
      <dl>
        <div><dt>Yeni tahmin − arşiv</dt><dd data-testid="inference-value-4">{difference === null ? "Veri yok" : decimal(difference, 8) + " " + result.unit}</dd></div>
        <div><dt>Model çıkarım süresi</dt><dd data-testid="inference-value-5">{decimal(result.inference_ms, 2)} ms</dd></div>
      </dl>
      <p className="analysis-note">Başlangıç etiketi son girdi ölçümünün saatini gösterir. Bu ölçüm aralığı
        {" "}{timestamp(result.observation_cutoff_utc)} itibarıyla tamamlanır.
        Hedef ölçümü sonuç karşılaştırması için arşivden ayrıca okunur.</p>
      <p className="analysis-note">Dosya yükleme {decimal(result.load_ms, 2)} ms · Girdi hazırlama {decimal(result.prepare_ms, 2)} ms
        {result.cached && " · Model önbellekten geldi."}</p>
      <p className="analysis-note">Model SHA-256 <code>{result.model_sha256}</code></p>
    </details>
  </div>;
}
