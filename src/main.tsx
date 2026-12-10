import { installStaticArchive } from "./static-api";
installStaticArchive();
import { lazy, StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  CalendarDays, ChartNoAxesColumn, ChevronDown, Clock3, Feather, FlaskConical,
  Layers3, MapPin, Play, Wind,
} from "lucide-react";
import {
  FOLLOWUP, HOUR, MODELS, OBSERVATIONS, POLLUTANTS, POSTHOC, ROLLING, archiveHour, clampDay, count, decimal, endpoint, forecastRange,
  iso, recipeOf, useArchive, yearsLabel, type ArchiveForecast, type ArchiveSeries, type Cases, type Catalog,
  type Evaluation, type Experiment, type ExperimentList, type Findings, type HistoricalCase, type Horizon,
  type LockedSelections, type Observations, type Performance, type Recipe, type Theme,
} from "./archive";
import { CasePicker, ErrorMessage, FindingsPanel, ForecastPanel, Loading, LoadingBoundary, Modal, ObservationsPanel, type ChartSelection } from "./overview";
import { archivedRecipes, matchingRecipe, nearestValidOrigin, useNearestArchive } from "./laboratory";
import { PresentationPlayer, type PresentationScene } from "./presentation";
import "./style.css";

const ModelComparisons = lazy(() => import("./model-comparisons").then((module) => ({ default: module.ModelComparisons })));
const PerformanceAnalysis = lazy(() => import("./performance-analysis").then((module) => ({ default: module.PerformanceAnalysis })));
const TrainingHistory = lazy(() => import("./training-history").then((module) => ({ default: module.TrainingHistory })));
const FeatureEffects = lazy(() => import("./feature-effects").then((module) => ({ default: module.FeatureEffects })));
const Explainability = lazy(() => import("./explainability").then((module) => ({ default: module.Explainability })));
const IndependentTest = lazy(() => import("./independent-test").then((module) => ({ default: module.IndependentTest })));
const ScientificResults = lazy(() => import("./scientific-results").then((module) => ({ default: module.ScientificResults })));

const periods: Record<Evaluation, readonly [number, number]> = { [FOLLOWUP]: [2023, 2025], [POSTHOC]: [2023, 2025], [ROLLING]: [2019, 2022] };
const recipeEndpoint = ({ protocol, pollutant }: ChartSelection) =>
  endpoint("experiments", { protocol, pollutant, limit: 500 });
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
  const [customDay, setObservationDay] = useState<string | null>(null);
  const [customSelection, setSelection] = useState<ChartSelection | null>(null);
  const [recipeSelection, setRecipeSelection] = useState<Recipe | null>(null);
  const [preferredExperimentId, setPreferredExperimentId] = useState<string>();
  const [resolvedCatalog, setResolvedCatalog] = useState<{ path: string; items: Experiment[] }>();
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
  const optionsPath = selection ? recipeEndpoint(selection) : null;
  const storedOptions = resolvedCatalog?.path === optionsPath ? resolvedCatalog.items : undefined;
  const options = useArchive<ExperimentList>(storedOptions ? null : optionsPath);
  const optionItems = storedOptions ?? options.data?.items;
  const available = archivedRecipes(optionItems);
  const variants = available.filter((item) => item.horizon_hours === selection?.horizon);
  const finalExperiment = recommendation && selection?.protocol === POSTHOC
    ? variants.find((item) => matchingRecipe(item, recipeOf(recommendation)))
    : recommendation;
  const recipe = recipeSelection ?? (finalExperiment ? recipeOf(finalExperiment) : {});
  const matchingRecipes = variants.filter((item) => matchingRecipe(item, recipe));
  const selectedExperiment = matchingRecipes.find((item) => item.id === preferredExperimentId)
    ?? matchingRecipes.find((item) => item.role === "selected") ?? matchingRecipes[0];
  const experiment = recipeSelection ? selectedExperiment : finalExperiment;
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
    if ((scene.id === "scene-2" || scene.id === "scene-3") && initialCase) {
      setSelection({ ...fromCase(initialCase), mode: scene.id === "scene-3" ? "series" : "single" });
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
    if (!selection || selectionPending) return;
    const desired = { ...selection, ...patch, historicalCase: null };
    const requestedRecipe = { ...recipe, ...recipePatch };
    const request = () => resolveSelection(patch, recipePatch);
    selectionAbort.current?.abort();
    const controller = new AbortController();
    selectionAbort.current = controller;
    const generation = ++selectionGeneration.current;
    setSelectionPending(true);
    setSelectionNotice("");
    setSelectionError("");
    setSelectionRetry(() => request);

    void (async () => {
      try {
        const path = recipeEndpoint(desired);
        let items = path === optionsPath ? optionItems : undefined;
        if (!items) {
          const response = await fetch(path, { signal: controller.signal });
          if (!response.ok) throw new Error("Seçenekler yüklenemedi.");
          items = (await response.json() as ExperimentList).items;
        }
        const cohort = archivedRecipes(items).filter((item) => item.horizon_hours === desired.horizon);
        const family = cohort.filter((item) => item.model_family === requestedRecipe.family);
        const candidates = family.length ? family : cohort;
        const preferSelected = !family.length || patch.protocol === FOLLOWUP;
        const score = (item: Experiment) => Number(item.training_window === requestedRecipe.window) * 4
          + Number(item.feature_set === requestedRecipe.features) * 2 + Number(item.role === "selected") * (preferSelected ? 8 : 1);
        const resolvedExperiment = candidates
          .filter((item) => Object.entries(recipePatch).every(([key, value]) => recipeOf(item)[key as keyof Recipe] === value))
          .sort((left, right) => score(right) - score(left) || left.id.localeCompare(right.id))[0];
        if (!resolvedExperiment) throw new Error("Bu seçim için kayıt yok.");
        const point = await nearestValidOrigin(resolvedExperiment, desired.origin, controller.signal);
        if (controller.signal.aborted || generation !== selectionGeneration.current) return;
        if (!point) throw new Error("Bu seçim için kullanılabilir tahmin yok.");

        setResolvedCatalog({ path, items });
        setSelection({ ...desired, origin: point.origin.utc, day: point.origin.utc.slice(0, 10) });
        setRecipeSelection(recipeOf(resolvedExperiment));
        setPreferredExperimentId(resolvedExperiment.id);
        const adjusted = [
          family.length === 0 && (MODELS[resolvedExperiment.model_family] ?? resolvedExperiment.model_family),
          point.origin.utc !== desired.origin && point.origin.utc.slice(0, 16).replace("T", " ") + " UTC",
        ].filter(Boolean);
        setSelectionNotice(adjusted.length ? `Seçim güncellendi (${adjusted.join(", ")}).` : "");
        setSelectionRetry(null);
      } catch (error) {
        if (controller.signal.aborted || generation !== selectionGeneration.current) return;
        setSelectionNotice("");
        setSelectionError(error instanceof Error ? error.message : "Seçim güncellenemedi.");
      } finally {
        if (!controller.signal.aborted && generation === selectionGeneration.current) setSelectionPending(false);
      }
    })();
  }

  function changeRecipe(key: keyof Recipe, value: string) {
    resolveSelection({}, { [key]: value });
  }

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
  const chartNotice = optionItems && !experiment && !model.pending && !manifest.pending
    ? "Bu seçim için kayıt yok." : !dateValid ? "Dönem içinden bir tarih seçin." : undefined;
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
      <LoadingBoundary key={section} status="Sayfa yükleniyor">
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
          manual={{ variants, recipe, onChange: changeRecipe, changeHorizon, posthocAvailable,
            nearestDate, dateValid,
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
            {initial.error ? <ErrorMessage error={initial.error} retry={initial.retry} /> : <Loading>Örnek tahmin yükleniyor</Loading>}</section>}
        <FindingsPanel data={findings.data} pending={findings.pending} error={findings.error} retry={findings.retry} />
      </div>
      {!automaticPresentation && studyScope}
      {observationDay && selection && <ObservationsPanel catalog={catalog.data} rows={observations.data?.items}
        pending={observations.pending} error={observations.error} retry={observations.retry} theme={theme}
        date={observationDay} selected={selection.pollutant} changeDate={setObservationDay}
        selectPollutant={(pollutant) => changeForecast({ pollutant })}
        bounds={[observationYears[0] + "-01-01", observationYears[1] + "-12-31"]} />}
      </>}
      </LoadingBoundary>
    </main>
    {modal === "cases" && <CasePicker cases={cases.data?.items} error={cases.error} retry={cases.retry}
      onChoose={chooseCase} close={() => setModal(null)} />}
    {modal === "sources" && <Modal title="Yöntem ve kaynaklar" close={() => setModal(null)}>
      <div className="modal-body source-content">
        <p>Saatlik ölçümler UTC başlangıcına göre etiketlenir. Hedef ölçümü, hedef aralığı tamamlandıktan sonra gerçekleşen değerdir.</p>
        <p>Persistence başlangıç saatindeki ölçümü, Seasonal Naive-24 hedefin 24 saat öncesindeki ölçümü kullanır. 24 saatlik ufukta iki referans aynıdır.</p>
        {catalog.data && <p>Veri sürümü <code>{catalog.data.data_version}</code></p>}
        <ul className="source-links">
          <li><a href={endpoint("catalog")} target="_blank" rel="noreferrer">Veri kataloğu ve birimler</a></li>
          <li><a href={endpoint("findings")} target="_blank" rel="noreferrer">Bulguların yöntemi ve kaynakları</a></li>
          {focus && <li><a href={endpoint("source", { id: focus.prediction.source_id })} target="_blank" rel="noreferrer">Seçili tahminin kaynağı</a></li>}
        </ul>
      </div>
    </Modal>}
    {automaticPresentation && <PresentationPlayer catalog={catalog.data} findings={findings.data}
      onSceneChange={changePresentationScene} onExit={() => void stopAutomaticPresentation()} />}
  </div>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
