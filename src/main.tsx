import { installStaticArchive } from "./static-api";
installStaticArchive();
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  CalendarDays, ChartNoAxesColumn, ChevronDown, Clock3, Feather, FlaskConical,
  Layers3, MapPin, Play, Wind,
} from "lucide-react";
import {
  FOLLOWUP, HOUR, MODELS, OBSERVATIONS, POLLUTANTS, POSTHOC, PROTOCOL_LABELS, ROLLING, WINDOWS, archiveHour, clampDay, count, decimal, endpoint, forecastRange,
  iso, recipeOf, useArchive, yearsLabel, type ArchiveForecast, type ArchiveSeries, type Cases, type Catalog,
  type Evaluation, type Experiment, type ExperimentList, type Findings, type HistoricalCase, type Horizon,
  type LockedSelections, type Observations, type Performance, type Recipe, type Theme,
} from "./archive";
import { CasePicker, ErrorMessage, FindingsPanel, ForecastPanel, Loading, Modal, ObservationsPanel, type ChartSelection } from "./overview";
import { archivedRecipes, matchingRecipe, resolveArchiveChoice, useNearestArchive } from "./laboratory";
import { ModelComparisons } from "./model-comparisons";
import { PerformanceAnalysis } from "./performance-analysis";
import { TrainingHistory } from "./training-history";
import { FeatureEffects } from "./feature-effects";
import { Explainability } from "./explainability";
import { ModelInference } from "./model-inference";
import { IndependentTest } from "./independent-test";
import { ScientificResults } from "./scientific-results";
import { PresentationPlayer, type PresentationScene } from "./presentation";
import "./style.css";

const periods: Record<Evaluation, readonly [number, number]> = { [FOLLOWUP]: [2023, 2025], [POSTHOC]: [2023, 2025], [ROLLING]: [2019, 2022] };
const comparisons = ["O₃ gündüz/gece", "SSR örnek olayları"];
type Dropdown = "compare" | "findings";

function normalizeSection(section: string) {
  return section === "tahmin-laboratuvari" || !section ? "genel-bakis" : section;
}

function fromCase(item: HistoricalCase): ChartSelection {
  const experiment = item.sample.experiment;
  const origin = item.sample.point.origin.utc;
  return { pollutant: experiment.pollutant, horizon: experiment.horizon_hours, protocol: experiment.protocol,
    origin, day: origin.slice(0, 10), mode: "single", historicalCase: item };
}

function setting(key: string, fallback: string) {
  try { return localStorage.getItem("yenitez:" + key) ?? fallback; }
  catch { return fallback; }
}

function save(key: string, value: string) {
  try { localStorage.setItem("yenitez:" + key, value); } catch { /* Storage is optional. */ }
}

function App() {
  const [theme, setTheme] = useState<Theme>(() => setting("theme", "light") === "dark" ? "dark" : "light");
  const [presentation, setPresentation] = useState(false);
  const [automaticPresentation, setAutomaticPresentation] = useState(false);
  const [presentationScene, setPresentationScene] = useState<string | null>(null);
  const [presentationExitError, setPresentationExitError] = useState("");
  const nativeFullscreen = useRef(false);
  const presentationSnapshot = useRef<{
    section: string; theme: Theme; customSelection: ChartSelection | null; recipeSelection: Recipe | null;
    preferredExperimentId?: string;
  } | null>(null);
  const selectionAbort = useRef<AbortController | null>(null);
  const selectionGeneration = useRef(0);
  const [section, setSection] = useState(() => normalizeSection(window.location.hash.slice(1)));
  const [dropdown, setDropdown] = useState<Dropdown | null>(null);
  const nav = useRef<HTMLElement>(null);
  const [modal, setModal] = useState<"cases" | "sources" | null>(null);
  const [planned, setPlanned] = useState<string | null>(null);
  const [customDay, setObservationDay] = useState<string | null>(null);
  const [customSelection, setSelection] = useState<ChartSelection | null>(null);
  const [recipeSelection, setRecipeSelection] = useState<Recipe | null>(null);
  const [preferredExperimentId, setPreferredExperimentId] = useState<string>();
  const [selectionPending, setSelectionPending] = useState(false);
  const [selectionNotice, setSelectionNotice] = useState("");
  const [selectionError, setSelectionError] = useState("");
  const [selectionRetry, setSelectionRetry] = useState<(() => void) | null>(null);
  const explaining = section === "aciklanabilir-yapay-zeka";
  const findingsSection = section === "bilimsel-sonuclar" || section === "bagimsiz-test" || explaining;
  const comparing = ["model-karsilastirmalari", "egitim-gecmisi", "performans-analizleri", "meteoroloji", "gunes-radyasyonu"].includes(section);

  const catalog = useArchive<Catalog>(endpoint("catalog"));
  const posthocAvailable = !!catalog.data?.protocols.some((protocol) => protocol.id === POSTHOC && (protocol.experiments ?? 0) > 0);
  const findings = useArchive<Findings>(endpoint("findings"));
  const scope = useArchive<ExperimentList>(endpoint("ranking", { protocol: ROLLING, pollutant: "no2", horizon_hours: 6 }));
  const initial = useArchive<Cases>(endpoint("scenarios", { category: "beats_references" }));
  const cases = useArchive<Cases>(modal === "cases" ? endpoint("scenarios") : null);
  const initialCase = initial.data?.items.find((item) => item.id === "beats_references-no2");
  const openingCase = initialCase && (!catalog.pending || automaticPresentation) ? fromCase(initialCase) : null;
  const selection = customSelection ?? (openingCase && posthocAvailable && !automaticPresentation
    ? { ...openingCase, protocol: POSTHOC, historicalCase: null }
    : openingCase);
  const activeMode = selection?.mode ?? "single";
  const protocolYears = (protocol: Evaluation) =>
    catalog.data?.protocols.find((entry) => entry.id === protocol)?.years ?? periods[protocol];
  const years = protocolYears(selection?.protocol ?? FOLLOWUP);
  const observationYears = catalog.data?.protocols.find((entry) => entry.id === OBSERVATIONS)?.years ?? [2004, 2025];
  const observationDay = customDay ?? selection?.day;
  const evaluationQuery = selection ? {
    protocol: selection.protocol, pollutant: selection.pollutant, horizon_hours: selection.horizon,
  } : null;
  const needsFinal = !recipeSelection;
  const manifest = useArchive<LockedSelections>(needsFinal && selection?.protocol === ROLLING
    ? endpoint("analysis", { protocol: ROLLING, topic: "rolling_selection" }) : null);
  const locked = manifest.data?.items.find((item) =>
    item.pollutant === selection?.pollutant && item.horizon_hours === selection?.horizon);
  const model = useArchive<ExperimentList>(!needsFinal || !evaluationQuery ? null
    : evaluationQuery.protocol !== ROLLING ? endpoint("experiments", { ...evaluationQuery, protocol: FOLLOWUP, role: "selected" })
      : locked ? endpoint("experiments", { ...evaluationQuery, role: "model", model_family: locked.family,
        training_window: locked.training_window, feature_set: locked.feature_set }) : null);
  const recommendation = model.data?.items.length === 1 ? model.data.items[0] : undefined;
  const options = useArchive<ExperimentList>(selection ? endpoint("experiments", {
    protocol: selection.protocol, pollutant: selection.pollutant, limit: 500,
  }) : null);
  const available = archivedRecipes(options.data?.items);
  const variants = available.filter((item) => item.horizon_hours === selection?.horizon);
  const finalExperiment = recommendation && selection?.protocol === POSTHOC
    ? variants.find((item) => matchingRecipe(item, recipeOf(recommendation)))
    : recommendation;
  const recipe = recipeSelection ?? (finalExperiment ? recipeOf(finalExperiment) : {});
  const matchingRecipes = variants.filter((item) => matchingRecipe(item, recipe));
  const selectedExperiment = matchingRecipes.find((item) => item.id === preferredExperimentId)
    ?? matchingRecipes.find((item) => item.role === "selected") ?? matchingRecipes[0];
  const experiment = selectionPending || selectionError ? undefined : recipeSelection ? selectedExperiment : finalExperiment;
  const dateValid = !!selection && selection.day === clampDay(selection.day, years);
  const nearestDate = useNearestArchive(experiment?.id, selection?.origin, years[0], years[1]);
  const series = useArchive<ArchiveSeries>(experiment && selection && activeMode === "series"
    && dateValid ? endpoint("series", { experiment_id: experiment.id, ...forecastRange(selection.day, years, selection.horizon) }) : null);
  const single = useArchive<ArchiveForecast>(experiment && selection && activeMode === "single" && dateValid
    ? endpoint("forecast", { experiment_id: experiment.id, origin: selection.origin }) : null);
  const performance = useArchive<{ items: Performance[] }>(experiment
    ? endpoint("metrics", { experiment_id: experiment.id, scope: "pooled" }) : null);
  const focus = activeMode === "single" ? single.data?.point
    : series.data?.items.find((point) => point.origin.utc === selection?.origin);
  const pivot = selection ? Date.parse(selection.origin) : 0;
  const firstObservation = Date.UTC(observationYears[0], 0, 1);
  const history = useArchive<Observations>(selection && activeMode === "single" && dateValid ? endpoint("observations", {
    from: iso(Math.max(firstObservation, pivot - 23 * HOUR)), to: iso(pivot + HOUR),
  }) : null);
  const observationHour = observationDay ? Date.parse(archiveHour(observationDay)) : 0;
  const observations = useArchive<Observations>(observationDay ? endpoint("observations", {
    from: iso(Math.max(firstObservation, observationHour - 23 * HOUR)), to: iso(observationHour + HOUR),
  }) : null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    save("theme", theme);
  }, [theme]);
  useEffect(() => {
    const sync = () => {
      const active = Boolean(document.fullscreenElement);
      if (active || nativeFullscreen.current) setPresentation(active);
      nativeFullscreen.current = active;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDropdown(null);
        if (!nativeFullscreen.current) setPresentation(false);
      }
    };
    const onHash = () => {
      const requested = window.location.hash.slice(1);
      const target = normalizeSection(requested);
      if (target !== requested) window.history.replaceState(null, "", "#" + target);
      setSection(target);
    };
    const onOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !nav.current?.contains(event.target)) setDropdown(null);
    };
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("pointerdown", onOutside);
    window.addEventListener("keydown", onKey);
    window.addEventListener("hashchange", onHash);
    onHash();
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("pointerdown", onOutside);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("hashchange", onHash);
      selectionAbort.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (section === "bilimsel-sonuclar" || section === "gecmis-olcumler") {
      document.getElementById(section)?.scrollIntoView({ block: "start" });
    } else {
      window.scrollTo(0, 0);
    }
  }, [section]);

  function startAutomaticPresentation() {
    selectionAbort.current?.abort();
    selectionGeneration.current++;
    setSelectionPending(false);
    setSelectionError("");
    setSelectionNotice("");
    setSelectionRetry(null);
    presentationSnapshot.current = { section, theme, customSelection, recipeSelection, preferredExperimentId };
    setPresentationExitError("");
    setTheme("light");
    setSelection(null);
    setRecipeSelection(null);
    setPreferredExperimentId(undefined);
    setDropdown(null);
    setModal(null);
    setPresentationScene("scene-1");
    setAutomaticPresentation(true);
  }

  function changePresentationScene(scene: PresentationScene) {
    setPresentationScene(scene.id);
    setDropdown(null);
    setModal(null);
    if (scene.id === "scene-3" && initialCase) {
      setSelection(fromCase(initialCase));
      setRecipeSelection(recipeOf(initialCase.sample.experiment));
      setPreferredExperimentId(initialCase.sample.experiment.id);
    }
    if (window.location.hash !== "#" + scene.route) window.history.replaceState(null, "", "#" + scene.route);
    setSection(scene.route);
    requestAnimationFrame(() => requestAnimationFrame(() =>
      document.querySelector(scene.focusSelector)?.scrollIntoView({ block: "start", behavior: "instant" })));
  }

  async function stopAutomaticPresentation() {
    setAutomaticPresentation(false);
    setPresentationScene(null);
    const snapshot = presentationSnapshot.current;
    presentationSnapshot.current = null;
    if (snapshot) {
      setTheme(snapshot.theme);
      setSelection(snapshot.customSelection);
      setRecipeSelection(snapshot.recipeSelection);
      setPreferredExperimentId(snapshot.preferredExperimentId);
      setSection(snapshot.section);
      if (window.location.hash !== "#" + snapshot.section) window.history.replaceState(null, "", "#" + snapshot.section);
    }
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        setPresentationExitError("Tam ekrandan otomatik çıkılamadı; tarayıcı Esc tuşunu kullanın.");
      }
    }
  }

  function visit(id: string) {
    const target = normalizeSection(id);
    setDropdown(null);
    setSection(target);
    if (target === "bilimsel-sonuclar" || target === "gecmis-olcumler") {
      document.getElementById(target)?.scrollIntoView({ block: "start" });
    } else window.scrollTo(0, 0);
  }

  function openModal(type: "cases" | "sources") {
    setDropdown(null);
    setModal(type);
  }

  function change(patch: Partial<ChartSelection>) {
    const changesRecipeContext = patch.pollutant !== undefined || patch.horizon !== undefined || patch.protocol !== undefined;
    if (recipeSelection && changesRecipeContext) setRecipeSelection(recipe);
    setSelection((stored) => {
      const previous = stored ?? selection;
      if (!previous) return stored;
      const day = patch.day ?? previous.day;
      const filtering = patch.pollutant !== undefined || patch.horizon !== undefined ||
        patch.protocol !== undefined || patch.day !== undefined;
      return { ...previous, ...patch, day,
        origin: patch.origin ?? (day === previous.day ? previous.origin : archiveHour(day, previous.origin.slice(11, 19))),
        historicalCase: filtering || patch.origin ? null
          : patch.historicalCase === undefined ? previous.historicalCase : patch.historicalCase };
    });
  }

  function chooseCase(item: HistoricalCase) {
    selectionAbort.current?.abort();
    selectionGeneration.current++;
    setSelectionPending(false);
    setSelectionError("");
    setSelectionNotice("");
    setSelectionRetry(null);
    setSelection(fromCase(item));
    setRecipeSelection(recipeOf(item.sample.experiment));
    setPreferredExperimentId(item.sample.experiment.id);
    setModal(null);
  }

  function resolveSelection(patch: Partial<ChartSelection>, recipePatch: Recipe = {}) {
    const before = selection;
    if (!before) return;
    const family = recipePatch.family ?? recipe.family ?? finalExperiment?.model_family ?? initialCase?.sample.experiment.model_family;
    if (!family) {
      change(patch);
      return;
    }

    const desired = { ...before, ...patch, historicalCase: null };
    const desiredRecipe = { ...recipe, ...recipePatch, family };
    const request = () => resolveSelection(patch, recipePatch);
    selectionAbort.current?.abort();
    const controller = new AbortController();
    selectionAbort.current = controller;
    const generation = ++selectionGeneration.current;
    setSelectionPending(true);
    setSelectionNotice(`${MODELS[family] ?? family} için uygun arşiv tahmini aranıyor.`);
    setSelectionError("");
    setSelectionRetry(() => request);
    setSelection(desired);
    setRecipeSelection(desiredRecipe);
    setPreferredExperimentId(undefined);

    void (async () => {
      try {
        let requestedFamily = family;
        if (patch.protocol === FOLLOWUP && before.protocol === POSTHOC) {
          const response = await fetch(endpoint("experiments", { protocol: FOLLOWUP, pollutant: desired.pollutant,
            horizon_hours: desired.horizon, role: "selected" }), { signal: controller.signal });
          if (!response.ok) throw new Error("Kilitli model seçimi okunamadı.");
          const lockedResult = await response.json() as ExperimentList;
          requestedFamily = lockedResult.items[0]?.model_family ?? family;
        }
        const result = await resolveArchiveChoice({
          protocol: desired.protocol, pollutant: desired.pollutant, horizon: desired.horizon,
          origin: desired.origin, family: requestedFamily, window: desiredRecipe.window, features: desiredRecipe.features,
          posthocAvailable,
        }, controller.signal);
        if (controller.signal.aborted || generation !== selectionGeneration.current) return;
        if (!result) throw new Error(`Seçilen ${MODELS[family] ?? family} ailesi için uygun arşiv tahmini bulunamadı.`);

        const { experiment: resolvedExperiment, point } = result;
        const resolvedRecipe = recipeOf(resolvedExperiment);
        const resolvedSelection: ChartSelection = {
          ...desired, protocol: resolvedExperiment.protocol, pollutant: resolvedExperiment.pollutant,
          horizon: resolvedExperiment.horizon_hours, origin: point.origin.utc,
          day: point.origin.utc.slice(0, 10), historicalCase: null,
        };
        const adjustments: string[] = [];
        if (resolvedSelection.pollutant !== desired.pollutant) adjustments.push(`kirletici ${POLLUTANTS[resolvedSelection.pollutant]}`);
        if (resolvedSelection.horizon !== desired.horizon) adjustments.push(`${resolvedSelection.horizon} saatlik ufuk`);
        if (resolvedSelection.protocol !== desired.protocol) adjustments.push(PROTOCOL_LABELS[resolvedSelection.protocol]);
        if (desiredRecipe.window && resolvedRecipe.window !== desiredRecipe.window)
          adjustments.push(`${WINDOWS[resolvedRecipe.window ?? ""] ?? resolvedRecipe.window} eğitim penceresi`);
        if (desiredRecipe.features && resolvedRecipe.features !== desiredRecipe.features)
          adjustments.push(`${resolvedRecipe.features} özellik seti`);
        if (resolvedSelection.origin !== desired.origin)
          adjustments.push(`başlangıç ${resolvedSelection.origin.slice(0, 16).replace("T", " ")} UTC`);
        setSelection(resolvedSelection);
        setRecipeSelection(resolvedRecipe);
        setPreferredExperimentId(resolvedExperiment.id);
        const modelLabel = MODELS[requestedFamily] ?? requestedFamily;
        setSelectionNotice([
          requestedFamily !== family && `Kilitli model ${modelLabel} seçildi.`,
          adjustments.length > 0 && `Arşiv kaydı için seçim güncellendi (${adjustments.join(", ")}).`,
        ].filter(Boolean).join(" "));
        setSelectionError("");
        setSelectionRetry(null);
      } catch (error) {
        if (controller.signal.aborted || generation !== selectionGeneration.current) return;
        setSelectionNotice("");
        setSelectionError(error instanceof Error ? error.message : "Arşiv seçimi tamamlanamadı.");
      } finally {
        if (!controller.signal.aborted && generation === selectionGeneration.current) setSelectionPending(false);
      }
    })();
  }

  function changeRecipe(key: keyof Recipe, value: string) {
    resolveSelection({}, { [key]: value });
  }

  const horizonOptions = new Set<Horizon>([1, 6, 24]);
  function changeHorizon(horizon: Horizon) {
    resolveSelection({ horizon });
  }

  function changeForecast(patch: Partial<ChartSelection>) {
    if (patch.pollutant !== undefined || patch.horizon !== undefined || patch.protocol !== undefined)
      resolveSelection(patch);
    else change(patch);
  }

  const familyCount = scope.data && new Set(scope.data.items.map((item) => item.model_family)).size;
  const windowCount = scope.data && new Set(scope.data.items.map((item) => item.training_window).filter(Boolean)).size;
  const scopeItems = catalog.data ? [
    { id: "station", icon: MapPin, title: catalog.data.station.name + ", Madrid" },
    { id: "years", icon: CalendarDays, title: yearsLabel(observationYears) },
    { id: "pollutants", icon: Wind, title: `${catalog.data.pollutants.length} kirletici`, detail: "NO₂, O₃, PM₁₀, PM₂.₅" },
    { id: "models", icon: Layers3, title: familyCount == null ? "—" : `${familyCount} model ailesi` },
    { id: "horizons", icon: Clock3, title: catalog.data.horizon_hours.join(" / ") + " saat", detail: "tahmin ufku" },
    { id: "windows", icon: ChartNoAxesColumn, title: windowCount == null ? "—" : `${windowCount} eğitim penceresi` },
    { id: "experiments", icon: FlaskConical, title: count(catalog.data.counts.rolling_cells), detail: "deney kombinasyonu" },
  ] : [];
  const studyScope = !!scopeItems.length && <ul className="study-scope" aria-label="Araştırma kapsamı">
    {scopeItems.map(({ id, icon: Icon, title, detail }) =>
      <li key={id}><Icon size={25} strokeWidth={1.65} aria-hidden="true" /><div>
        <strong>{title}</strong>{detail && <small>{detail}</small>}
      </div></li>)}
  </ul>;
  const chartError = manifest.error ?? model.error ?? options.error ??
    (activeMode === "series" ? series.error : single.error ?? history.error);
  const chartNotice = selectionPending ? "Seçilen model ailesi için geçerli arşiv kaydı aranıyor."
    : selectionError ? "Arşiv seçimi tamamlanamadı; mesajı ve yeniden deneme seçeneğini inceleyin."
    : options.data && !experiment && !model.pending && !manifest.pending
      ? "Bu seçim için arşivde eşleşen deney yok. Kullanılabilir model, eğitim penceresi ve özellik setini seçin."
      : !dateValid ? `Bu tarih ${yearsLabel(years)} deney döneminin dışında. Tarihi veya dönemi seçin.`
        : !experiment && (model.data || (manifest.data && !locked))
          ? "Bu seçim için önceden belirlenmiş bir deney bulunamadı." : undefined;
  const chartRetry = manifest.error ? manifest.retry : model.error ? model.retry : options.error ? options.retry
    : activeMode === "series" ? series.retry : single.error ? single.retry : history.retry;

  return <div id="genel-bakis" className="app" data-presentation={presentation}
    data-auto-presentation={automaticPresentation} data-presentation-scene={presentationScene ?? undefined}>
    <a className="skip-link" href="#ana-icerik">Ana içeriğe geç</a>
    <header className="topbar">
      <div className="topbar-inner frame">
        <a className="identity" href="#genel-bakis" onClick={() => visit("genel-bakis")}>
          <Feather size={30} strokeWidth={1.45} aria-hidden="true" />
          <span>Hava Kalitesi Tahmin Sistemi</span><small>Tez Çalışması</small>
        </a>
        <nav className="top-navigation" ref={nav} aria-label="Araştırma bölümleri">
          <a href="#genel-bakis" className={!comparing && !findingsSection ? "nav-selected" : undefined}
            aria-current={section === "genel-bakis" ? "page" : undefined}
            onClick={() => visit("genel-bakis")}>Genel Bakış</a>
          <div className={"nav-category" + (dropdown === "compare" || comparing ? " nav-selected" : "")}>
            <button className="nav-main-button" type="button" aria-expanded={dropdown === "compare"}
              onClick={() => setDropdown(dropdown === "compare" ? null : "compare")}>Karşılaştırmalar<ChevronDown size={13} /></button>
            {dropdown === "compare" && <div className="nav-popover">
              <a href="#model-karsilastirmalari" aria-current={section === "model-karsilastirmalari" ? "page" : undefined}
                onClick={() => visit("model-karsilastirmalari")}>Model karşılaştırmaları</a>
              <a href="#egitim-gecmisi" aria-current={section === "egitim-gecmisi" ? "page" : undefined}
                onClick={() => visit("egitim-gecmisi")}>Eğitim geçmişi</a>
              <a href="#performans-analizleri" aria-current={section === "performans-analizleri" ? "page" : undefined}
                onClick={() => visit("performans-analizleri")}>Performans analizleri</a>
              <a href="#meteoroloji" aria-current={section === "meteoroloji" ? "page" : undefined}
                onClick={() => visit("meteoroloji")}>Meteoroloji</a>
              <a href="#gunes-radyasyonu" aria-current={section === "gunes-radyasyonu" ? "page" : undefined}
                onClick={() => visit("gunes-radyasyonu")}>Güneş radyasyonu</a>
              <details className="nav-planned">
                <summary>Planlanan analizler</summary>
                {comparisons.map((title) => <button key={title} type="button" onClick={() => { setDropdown(null); setPlanned(title); }}>{title}</button>)}
              </details>
            </div>}
          </div>
          <div className={"nav-category" + (findingsSection ? " nav-selected" : "")}>
            <a href="#bilimsel-sonuclar" aria-current={section === "bilimsel-sonuclar" ? "location" : undefined}
              onClick={() => visit("bilimsel-sonuclar")}>Bulgular</a>
            <button className="nav-caret" type="button" aria-label="Bulgu ve kaynak seçenekleri" aria-expanded={dropdown === "findings"}
              onClick={() => setDropdown(dropdown === "findings" ? null : "findings")}><ChevronDown size={13} /></button>
            {dropdown === "findings" && <div className="nav-popover">
              <a href="#bilimsel-sonuclar" onClick={() => visit("bilimsel-sonuclar")}>Bilimsel sonuçlar</a>
              <a href="#bagimsiz-test" aria-current={section === "bagimsiz-test" ? "page" : undefined}
                onClick={() => visit("bagimsiz-test")}>Bağımsız test sonuçları</a>
              <a href="#aciklanabilir-yapay-zeka" aria-current={explaining ? "page" : undefined}
                onClick={() => visit("aciklanabilir-yapay-zeka")}>Açıklanabilir yapay zekâ</a>
              <button type="button" onClick={() => openModal("sources")}>Yöntem ve kaynaklar</button>
            </div>}
          </div>
        </nav>
        <div className="topbar-actions">
          <button type="button" className="button presentation-entry" aria-label="Sunum modu"
            onClick={startAutomaticPresentation}><Play size={15} /><span>Sunum modu</span></button>
        </div>
      </div>
    </header>
    {presentationExitError && <p className="inline-error presentation-exit-error" role="alert">{presentationExitError}</p>}
    <main className="frame main" id="ana-icerik">
      {section === "bilimsel-sonuclar" ? <ScientificResults /> :
        section === "bagimsiz-test" ? <IndependentTest presentation={automaticPresentation} /> :
        section === "egitim-gecmisi" ? <TrainingHistory theme={theme} /> :
        explaining ? <Explainability theme={theme} /> :
        section === "performans-analizleri" ? <PerformanceAnalysis theme={theme} /> :
        section === "meteoroloji" ? <FeatureEffects key={section} mode="weather" /> :
        section === "gunes-radyasyonu" ? <FeatureEffects key={section} mode="ssr" /> :
          comparing ? <ModelComparisons theme={theme} posthocAvailable={catalog.data ? posthocAvailable : undefined} /> : <>
      {automaticPresentation && studyScope}
      {catalog.error && <ErrorMessage error={catalog.error} retry={catalog.retry} />}
      {scope.error && <ErrorMessage error={scope.error} retry={scope.retry} />}
      <div className="lower-grid">
        {selection ? <ForecastPanel selection={{ ...selection, mode: activeMode }} overview years={years}
          horizons={catalog.data?.horizon_hours ?? [1, 6, 24]} experiment={experiment} focus={focus}
          points={series.data?.items} history={history.data?.items} theme={theme}
          methodControls={<ModelInference experiment={experiment} origin={selection.origin} dateValid={dateValid} />}
          prioritizeInference={automaticPresentation && presentationScene === "scene-3"}
          manual={{ variants, recipe, onChange: changeRecipe, horizonOptions, changeHorizon, posthocAvailable,
            nearestDate, dateValid, optionsPending: options.pending,
            selectionPending, selectionNotice, selectionError, retrySelection: selectionRetry,
            acceptDate: (origin) => change({ day: origin.slice(0, 10), origin }),
          }}
          performance={performance.data?.items.find((row) => row.role === "prediction")}
          performanceError={performance.error} retryPerformance={performance.retry} notice={chartNotice}
          unit={catalog.data?.units[selection.pollutant] ?? "µg/m³"} error={chartError}
          pending={selectionPending || model.pending || (activeMode === "series" ? series.pending : single.pending || history.pending)}
          retry={chartRetry} caseCount={cases.data?.total} openCases={() => openModal("cases")} onChange={changeForecast}
          onPick={(origin) => setSelection((previous) =>
            ({ ...(previous ?? selection), origin, day: origin.slice(0, 10) }))} />
          : <section className="panel forecast pending-forecast"><h2>Tahmin özeti</h2>
            {initial.error ? <ErrorMessage error={initial.error} retry={initial.retry} /> : <Loading>Arşiv vakası yükleniyor</Loading>}</section>}
        <FindingsPanel data={findings.data} pending={findings.pending} error={findings.error} retry={findings.retry} />
      </div>
      {!automaticPresentation && studyScope}
      {observationDay && selection && <ObservationsPanel catalog={catalog.data} rows={observations.data?.items}
        pending={observations.pending} error={observations.error} retry={observations.retry} theme={theme}
        date={observationDay} selected={selection.pollutant} changeDate={setObservationDay}
        selectPollutant={(pollutant) => changeForecast({ pollutant })}
        bounds={[observationYears[0] + "-01-01", observationYears[1] + "-12-31"]} />}
      </>}
    </main>
    {modal === "cases" && <CasePicker cases={cases.data?.items} error={cases.error} retry={cases.retry}
      onChoose={chooseCase} close={() => setModal(null)} />}
    {modal === "sources" && <Modal title="Yöntem ve kaynaklar" close={() => setModal(null)}>
      <div className="modal-body source-content">
        <p>Saatlik ölçümler UTC başlangıcına göre etiketlenir. Hedef ölçümü, hedef aralığı tamamlandıktan sonra gerçekleşen değerdir.</p>
        <p>Persistence başlangıç saatindeki ölçümü, Seasonal Naive-24 hedefin 24 saat öncesindeki ölçümü kullanır. 24 saatlik ufukta iki referans aynıdır.</p>
        {catalog.data && <p>Veri sürümü <code>{catalog.data.data_version}</code></p>}
        <ul className="source-links">
          <li><a href={endpoint("catalog")} target="_blank" rel="noreferrer">Yerel veri kataloğu ve birimler</a></li>
          <li><a href={endpoint("findings")} target="_blank" rel="noreferrer">Bulguların protokolü ve kaynak kayıtları</a></li>
          {focus && <li><a href={endpoint("source", { id: focus.prediction.source_id })} target="_blank" rel="noreferrer">Seçili arşiv tahmininin kaynağı</a></li>}
        </ul>
      </div>
    </Modal>}
    {planned && <Modal title={planned} close={() => setPlanned(null)}>
      <div className="modal-body planned-content">
        <p>Bu başlığın ayrı analiz ekranı henüz hazırlanmadı.</p>
        <a className="button" href="#bilimsel-sonuclar" onClick={() => { setPlanned(null); visit("bilimsel-sonuclar"); }}>Araştırma bulgularına git</a>
      </div>
    </Modal>}
    {automaticPresentation && <PresentationPlayer catalog={catalog.data} findings={findings.data}
      onSceneChange={changePresentationScene} onExit={() => void stopAutomaticPresentation()} />}
  </div>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
