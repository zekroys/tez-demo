import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Captions, ChevronLeft, ChevronRight, EyeOff, Maximize, Minimize, Pause, Play,
  Repeat2, RotateCcw, X,
} from "lucide-react";
import { count, decimal, type Catalog, type Findings } from "./archive";

export type PresentationScene = {
  id: string;
  title: string;
  route: string;
  readySelector: string;
  focusSelector: string;
  duration: number;
};

const scenes: PresentationScene[] = [
  { id: "scene-1", title: "Araştırmanın tanıtımı", route: "genel-bakis",
    readySelector: ".study-scope li", focusSelector: ".study-scope", duration: 10 },
  { id: "scene-2", title: "Tarihsel hava kalitesi tahmini", route: "genel-bakis",
    readySelector: ".forecast-chart", focusSelector: "#tahmin-ozeti", duration: 15 },
  { id: "scene-3", title: "Gerçek model çıkarımı", route: "genel-bakis",
    readySelector: ".inference-panel[data-inference-ready='true']", focusSelector: ".inference-panel", duration: 15 },
  { id: "scene-4", title: "Model karşılaştırmaları", route: "model-karsilastirmalari",
    readySelector: ".model-ranking .ranking-model", focusSelector: ".model-ranking", duration: 13 },
  { id: "scene-5", title: "Eğitim geçmişi", route: "egitim-gecmisi",
    readySelector: ".training-tally", focusSelector: ".training-tallies", duration: 12 },
  { id: "scene-6", title: "Meteoroloji analizi", route: "meteoroloji",
    readySelector: ".effect-headline", focusSelector: ".effect-headline", duration: 13 },
  { id: "scene-7", title: "Güneş radyasyonu", route: "gunes-radyasyonu",
    readySelector: ".effect-headline", focusSelector: ".effect-headline", duration: 12 },
  { id: "scene-8", title: "Açıklanabilir yapay zekâ", route: "aciklanabilir-yapay-zeka",
    readySelector: ".xai-bars li", focusSelector: ".xai-bars", duration: 13 },
  { id: "scene-9", title: "Bağımsız zamansal takip", route: "bagimsiz-test",
    readySelector: ".independent-table tbody tr", focusSelector: ".independent-table-wrap", duration: 10 },
  { id: "scene-10", title: "Bilimsel katkılar", route: "bilimsel-sonuclar",
    readySelector: ".research-contributions li", focusSelector: ".research-contributions", duration: 7 },
];

type Props = {
  catalog?: Catalog;
  findings?: Findings;
  onSceneChange: (scene: PresentationScene) => void;
  onExit: () => void;
};

type PermutationRow = { candidate_id: string; scope: string; group: string; delta_mae_mean: number };
type PermutationResponse = { items: PermutationRow[] };
type InferenceMode = "pending" | "running" | "model" | "archive" | "failed";
type IndependentEvidence = {
  pm10Model: string; pm10Reference: string; o3Model: string; o3Reference: string; o3HigherError: boolean;
};

const visible = (element: Element | null): element is HTMLElement => {
  if (!(element instanceof HTMLElement)) return false;
  const bounds = element.getBoundingClientRect();
  return bounds.width > 0 && bounds.height > 0 && getComputedStyle(element).visibility !== "hidden";
};

function waitFor(check: () => boolean, timeout = 20_000, interval = 100, signal?: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    const started = performance.now();
    const finish = (result: boolean) => {
      window.clearInterval(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(result);
    };
    const onAbort = () => finish(false);
    const timer = window.setInterval(() => {
      if (check()) {
        finish(true);
      } else if (performance.now() - started >= timeout) {
        finish(false);
      }
    }, interval);
    if (signal?.aborted) finish(false);
    else signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function inferHistoryCount(rows: PermutationRow[]) {
  const byModel = new Map<string, PermutationRow[]>();
  for (const row of rows.filter((item) => item.scope === "common")) {
    byModel.set(row.candidate_id, [...(byModel.get(row.candidate_id) ?? []), row]);
  }
  const models = [...byModel.values()];
  return {
    models: models.length,
    history: models.filter((items) => items.slice().sort((a, b) => b.delta_mae_mean - a.delta_mae_mean)[0]?.group === "history").length,
  };
}

function formatTime(seconds: number) {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
}

export function PresentationPlayer({ catalog, findings, onSceneChange, onExit }: Props) {
  const [index, setIndex] = useState(0);
  const [durations, setDurations] = useState(() => scenes.map((scene) => scene.duration));
  const [preparedScene, setPreparedScene] = useState<string>();
  const [preparationError, setPreparationError] = useState("");
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [loop, setLoop] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [completedLoops, setCompletedLoops] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [inferenceMode, setInferenceMode] = useState<InferenceMode>("pending");
  const [inferenceDevice, setInferenceDevice] = useState("cpu");
  const [permutation, setPermutation] = useState<{ models: number; history: number }>();
  const [permutationError, setPermutationError] = useState("");
  const [independentEvidence, setIndependentEvidence] = useState<IndependentEvidence>();
  const timerAnchor = useRef(0);
  const elapsedRef = useRef(0);
  const controlsTimer = useRef<number | undefined>(undefined);
  const shellRef = useRef<HTMLDivElement>(null);
  const sceneChangeRef = useRef(onSceneChange);
  const exitRef = useRef(onExit);
  const scene = scenes[index];
  const ready = preparedScene === scene.id;
  const duration = durations[index];
  const totalDuration = durations.reduce((sum, value) => sum + value, 0);
  const forcedHidden = new URLSearchParams(window.location.search).get("presentation-controls") === "hidden";
  const remaining = Math.max(0, duration - elapsed);

  sceneChangeRef.current = onSceneChange;
  exitRef.current = onExit;

  const setControls = useCallback((show: boolean) => {
    if (forcedHidden) return;
    setControlsVisible(show);
    if (controlsTimer.current) window.clearTimeout(controlsTimer.current);
    if (show && playing) {
      controlsTimer.current = window.setTimeout(() => setControlsVisible(false), 4_000);
    }
  }, [forcedHidden, playing]);

  useEffect(() => {
    setPreparationError("");
    setElapsed(0);
    elapsedRef.current = 0;
    setInferenceMode("pending");
    sceneChangeRef.current(scene);
    const controller = new AbortController();
    let active = true;
    let checking = false;
    const preparation = window.setInterval(async () => {
      if (checking) return;
      const target = document.querySelector(scene.readySelector);
      if (!visible(target)) return;
      checking = true;
      window.clearInterval(preparation);
      document.querySelector(scene.focusSelector)?.scrollIntoView({ block: "start", behavior: "instant" });
      let success = true;
      if (scene.id === "scene-3") {
        const panel = target.closest<HTMLElement>(".inference-panel");
        success = Boolean(panel && await waitFor(() => panel.dataset.inferenceReady === "true", 60_000, 100, controller.signal));
        if (success && panel) {
          setInferenceDevice(panel.dataset.inferenceDevice ?? "cpu");
          const modelButton = [...panel.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Modeli çalıştır");
          if (!modelButton || modelButton.disabled) {
            setInferenceMode("archive");
          } else {
            setInferenceMode("running");
            if (modelButton.getAttribute("aria-pressed") !== "true") modelButton.click();
            const selected = await waitFor(() => {
              const button = [...panel.querySelectorAll("button")].find((item) => item.textContent?.trim() === "Modeli çalıştır");
              return button?.getAttribute("aria-pressed") === "true";
            }, 10_000, 100, controller.signal);
            const submit = panel.querySelector<HTMLButtonElement>(".inference-submit");
            if (!selected || !submit) {
              success = false;
            } else {
              submit.click();
              const finished = await waitFor(() => Boolean(panel.querySelector(".inference-outcome, [role='alert']")),
                60_000, 100, controller.signal);
              if (!finished) {
                success = false;
              } else if (panel.querySelector(".inference-outcome")) {
                setInferenceMode("model");
              } else {
                [...panel.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Arşiv tahmini")?.click();
                setInferenceMode("failed");
              }
            }
          }
        }
      }
      if (scene.id === "scene-4") success = success && document.querySelectorAll(".model-ranking .ranking-model").length === 9;
      if (scene.id === "scene-5") success = success && document.querySelectorAll(".training-tally").length === 3;
      if (scene.id === "scene-9") {
        success = success && document.querySelectorAll(".independent-table tbody tr").length === 12;
        const modelNames = (pollutant: string, horizon: number) => {
          const row = document.querySelector<HTMLElement>(`[data-testid="independent-row-${pollutant}:${horizon}"]`);
          const models = row?.querySelectorAll<HTMLElement>(".independent-model-cell > div span");
          return models?.length === 2 ? [models[0].textContent?.trim() ?? "", models[1].textContent?.trim() ?? ""] : null;
        };
        const pm10 = modelNames("pm10", 1);
        const o3 = modelNames("o3", 24);
        if (pm10 && o3) {
          const o3Row = document.querySelector<HTMLElement>('[data-testid="independent-row-o3:24"]');
          setIndependentEvidence({
            pm10Model: pm10[0], pm10Reference: pm10[1], o3Model: o3[0], o3Reference: o3[1],
            o3HigherError: Boolean(o3Row?.querySelector('[data-effect="loss"]')),
          });
        }
      }
      if (scene.id === "scene-8" && !permutation && !permutationError) {
        try {
          const response = await fetch("/api/analysis?protocol=locked-m1-followup-8&topic=xai_block_permutation");
          if (!response.ok) throw new Error("Açıklanabilirlik kaynak verisi yüklenemedi.");
          const result = await response.json() as PermutationResponse;
          if (active) setPermutation(inferHistoryCount(result.items));
        } catch (error) {
          if (active) setPermutationError(error instanceof Error ? error.message : "Açıklanabilirlik kaynak verisi yüklenemedi.");
        }
      }
      await document.fonts.ready;
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (!active) return;
      if (success) setPreparedScene(scene.id);
      else setPreparationError("Bu sahnenin verileri zamanında yüklenemedi. Yeniden denemek için sahneyi tekrar seçin.");
    }, 100);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(preparation);
    };
  }, [index, scene]);

  useEffect(() => {
    if (!playing || !ready) return;
    timerAnchor.current = performance.now();
    const startedAt = timerAnchor.current;
    const initialElapsed = elapsedRef.current;
    const timer = window.setInterval(() => {
      const current = Math.min(duration, initialElapsed + (performance.now() - startedAt) / 1000);
      elapsedRef.current = current;
      setElapsed(current);
      if (current >= duration) {
        window.clearInterval(timer);
        advance(true);
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [duration, index, loop, playing, ready]);

  useEffect(() => {
    if (!playing || forcedHidden || !controlsVisible) return;
    if (controlsTimer.current) window.clearTimeout(controlsTimer.current);
    controlsTimer.current = window.setTimeout(() => setControlsVisible(false), 4_000);
    return () => {
      if (controlsTimer.current) window.clearTimeout(controlsTimer.current);
    };
  }, [controlsVisible, forcedHidden, playing]);

  useEffect(() => () => {
    if (controlsTimer.current) window.clearTimeout(controlsTimer.current);
  }, []);

  useEffect(() => {
    shellRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onPointerMove = () => setControls(true);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => window.removeEventListener("pointermove", onPointerMove);
  }, [setControls]);

  const advance = useCallback((automatic = false) => {
    if (!ready) return;
    if (index < scenes.length - 1) {
      setIndex((current) => current + 1);
      return;
    }
    if (loop) {
      setCompletedLoops((current) => current + 1);
      setIndex(0);
      return;
    }
    setPlaying(false);
    setStarted(false);
    elapsedRef.current = 0;
    setElapsed(0);
    if (!automatic) setControls(true);
  }, [index, loop, ready, setControls]);

  const previous = useCallback(() => {
    if (index === 0) return;
    setIndex((current) => current - 1);
  }, [index]);

  const restart = useCallback(() => {
    setPlaying(false);
    setStarted(false);
    setCompletedLoops(0);
    if (index === 0) {
      elapsedRef.current = 0;
      setElapsed(0);
    } else {
      setIndex(0);
    }
  }, [index]);

  const togglePlayback = useCallback(() => {
    if (!ready) return;
    if (playing) {
      elapsedRef.current = Math.min(duration, elapsedRef.current + (performance.now() - timerAnchor.current) / 1000);
      setElapsed(elapsedRef.current);
      setPlaying(false);
    } else {
      setStarted(true);
      setPlaying(true);
    }
  }, [duration, playing, ready]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen?.();
    } catch {
      setPreparationError("Tarayıcı tam ekrana izin vermedi; sunum tam ekran olmadan devam edebilir.");
    }
  }, []);

  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (event.key === "Escape") {
        event.preventDefault();
        exitRef.current();
        return;
      }
      if (target?.closest("input, select, textarea, [contenteditable='true']")) return;
      if (target?.closest("[role='tab']") && ["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
      if (event.key === " " && target?.closest("button, a")) return;
      if (event.key === " ") {
        event.preventDefault();
        togglePlayback();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        advance();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        previous();
      } else if (event.key === "Home") {
        event.preventDefault();
        restart();
      } else if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        void toggleFullscreen();
      } else if (event.key.toLowerCase() === "l") {
        event.preventDefault();
        setLoop((value) => !value);
      } else if (event.key.toLowerCase() === "c" && !forcedHidden) {
        event.preventDefault();
        setControls(!controlsVisible);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [advance, forcedHidden, ready, playing, duration, controlsVisible, previous, restart, setControls, toggleFullscreen, togglePlayback]);

  const windows = findings?.rolling.m1_window_wins;
  const windowTotal = windows ? Object.values(windows).reduce((sum, value) => sum + value, 0) : undefined;
  const caption = (() => {
    switch (scene.id) {
      case "scene-1":
        return catalog
          ? `${catalog.station.name} · ${catalog.pollutants.length} kirletici · ${catalog.horizon_hours.length} tahmin ufku · ${count(catalog.counts.rolling_cells)} deney kombinasyonu`
          : "Araştırma kapsamı yerel katalogdan yükleniyor.";
      case "scene-2":
        return "Seçilmiş tarihsel vaka · NO₂ · 6 saat · XGBoost. Model tahmini, gerçekleşen ölçüm ve referanslar birlikte gösterilir.";
      case "scene-3":
        return inferenceMode === "model"
          ? `Gerçek ${inferenceDevice.toUpperCase()} model çıkarımı; gerçekleşen ölçüm ve arşiv tahmini ayrı gösterilir.`
          : inferenceMode === "failed"
            ? "Gerçek model çıkarımı tamamlanamadı; açıkça etiketlenmiş arşiv görünümü gösteriliyor."
            : inferenceMode === "archive"
              ? "Bu sunucuda gerçek çıkarım kullanılamıyor; açıkça etiketlenmiş arşiv tahmini gösteriliyor."
              : "Model durumu doğrulanıyor; sahne sonuç hazır olmadan başlamaz.";
      case "scene-4":
        return "Dokuz model ailesinin ortalama mutlak hatası aynı saatlerde karşılaştırıldı.";
      case "scene-5":
        return windows && windowTotal
          ? `M1 · 5 yıl ${count(windows.last_5_calendar_years)}/${count(windowTotal)} · 10 yıl ${count(windows.last_10_calendar_years)}/${count(windowTotal)} · tüm geçmiş ${count(windows.all_history)}/${count(windowTotal)}. Uzun geçmiş her zaman daha iyi değildir.`
          : "Eğitim penceresi karşılaştırmaları yükleniyor.";
      case "scene-6":
        return findings
          ? `Sekiz meteoroloji girdisi birlikte eklenir: ${count(findings.rolling.weather.improved)}/${count(findings.rolling.weather.configurations)} eşleşmede MAE düştü; medyan azalma %${decimal(findings.rolling.weather.median_mae_pct, 3)}. Bu tekil nedensel etki değildir.`
          : "Meteoroloji bulguları kaynak veriden yükleniyor.";
      case "scene-7":
        return findings
          ? `Güneş radyasyonuyla medyan MAE azalması %${decimal(findings.rolling.ssr.median_mae_pct, 3)}. Altı saatlik NO₂ tahmininde ${count(findings.rolling.no2_6h.improved)}/${count(findings.rolling.no2_6h.n)} eşleşmede hata düştü. ${count(findings.rolling.no2_6h.holm_both_improved)} azalma iki testte de desteklendi.`
          : "Güneş radyasyonu bulguları kaynak veriden yükleniyor.";
      case "scene-8":
        return permutation
          ? `${permutation.history}/${permutation.models} modelde en büyük blok permütasyonu MAE artışı kirletici geçmişinde görüldü. Açıklama, nedensellik değil model duyarlılığıdır.`
          : permutationError || "Gerçek açıklanabilirlik grafiği ve blok permütasyonu yükleniyor.";
      case "scene-9":
        return findings
          ? `${findings.followup.improvement_retained}/${findings.followup.new_recipes} yeni tarifte hata azalması sürdü. ${findings.followup.holm_both_improved} senaryo iki testte de desteklendi.${independentEvidence
            ? ` PM₁₀–1 sa ${independentEvidence.pm10Model} / ${independentEvidence.pm10Reference}; O₃–24 sa ${independentEvidence.o3Model} / ${independentEvidence.o3Reference}${independentEvidence.o3HigherError ? " · GRU MAE daha yüksek" : ""}.`
            : " PM₁₀ ve O₃ senaryo ayrıntıları yükleniyor."}`
          : "Bağımsız takip bulguları kaynak veriden yükleniyor.";
      default:
        return "Uzun dönemli karşılaştırma, eğitim geçmişi, özellik katkıları, bağımsız takip ve açıklanabilirlik tek araştırma protokolünde incelendi.";
    }
  })();

  const changeDuration = (durationIndex: number, value: string) => {
    const seconds = Number(value);
    if (!Number.isFinite(seconds)) return;
    setDurations((current) => current.map((item, position) => position === durationIndex
      ? Math.min(180, Math.max(1, seconds)) : item));
  };

  return <div ref={shellRef} className="presentation-shell" tabIndex={-1} data-scene={scene.id}
    data-controls-visible={controlsVisible && !forcedHidden}
    onFocus={() => setControls(true)}>
    <section className="presentation-caption" aria-live="polite">
      <p className="presentation-eyebrow">{String(index + 1).padStart(2, "0")} / 10 · {scene.title}</p>
      <p>{caption}</p>
    </section>
    {!forcedHidden && controlsVisible && <div className="presentation-controls" role="group" aria-label="Sunum kontrolleri">
      <div className="presentation-progress">
        <span>{scene.title}</span><span>{formatTime(remaining)} kaldı</span>
        <progress value={elapsed} max={duration} aria-label={`Sahne ${index + 1} ilerlemesi`}
          aria-valuetext={`Sahne ${index + 1} / 10, ${formatTime(remaining)} kaldı`} />
      </div>
      <div className="presentation-actions">
        <button type="button" className="button" onClick={togglePlayback} disabled={!ready}
          aria-label={playing ? "Duraklat" : started ? "Devam et" : "Başlat"}>
          {playing ? <Pause /> : <Play />}{playing ? "Duraklat" : started ? "Devam et" : "Başlat"}
        </button>
        <button type="button" className="button" onClick={previous} disabled={index === 0} aria-label="Önceki sahne">
          <ChevronLeft />Önceki
        </button>
        <button type="button" className="button" onClick={() => advance()}
          disabled={!ready || (index === scenes.length - 1 && !loop)}
          aria-label="Sonraki sahne"><ChevronRight />Sonraki
        </button>
        <button type="button" className="button" onClick={restart} aria-label="Baştan başlat"><RotateCcw />Baştan</button>
        <button type="button" className="button" onClick={() => void toggleFullscreen()}
          aria-label={document.fullscreenElement ? "Tam ekrandan çık" : "Tam ekran"}>
          {document.fullscreenElement ? <Minimize /> : <Maximize />}Tam ekran
        </button>
        <button type="button" className="button" aria-pressed={loop} onClick={() => setLoop((value) => !value)}>
          <Repeat2 />Sonsuz döngü{loop ? " açık" : ""}
        </button>
        <button type="button" className="button" onClick={() => setControls(false)} aria-label="Kontrolleri gizle">
          <EyeOff />Gizle
        </button>
        <button type="button" className="button presentation-exit" onClick={() => exitRef.current()} aria-label="Sunumdan çık">
          <X />Çık
        </button>
        <details className="presentation-timing">
          <summary><Captions />Sahne süreleri · {totalDuration} sn</summary>
          <div className="presentation-timing-list">
            {scenes.map((item, durationIndex) => <label key={item.id}>
              <span>{durationIndex + 1}. {item.title}</span>
              <input aria-label={`${durationIndex + 1}. sahne süresi (saniye)`} type="number" min={1} max={180}
                value={durations[durationIndex]} onChange={(event) => changeDuration(durationIndex, event.currentTarget.value)} />
            </label>)}
          </div>
        </details>
      </div>
      <p className="presentation-status">
        {preparationError || (!ready ? "Sahne verileri yükleniyor…" : `Sahne ${index + 1} / 10 hazır`)}
        {completedLoops > 0 && <span> · Tamamlanan döngü: {completedLoops}</span>}
      </p>
      {permutationError && scene.id === "scene-8" && <p className="presentation-status" role="alert">{permutationError}</p>}
    </div>}
    <span className="sr-only" data-testid="presentation-status" aria-live="polite">
      {preparationError || (!ready ? "Sahne verileri yükleniyor…" : `Sahne ${index + 1} / 10 hazır`)}
    </span>
    <span className="sr-only" data-testid="presentation-loop-count">{completedLoops}</span>
    <span className="sr-only" data-testid="presentation-scene">{scene.id}</span>
  </div>;
}
