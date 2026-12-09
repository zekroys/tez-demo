import { useEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { init, use, type EChartsType } from "echarts/core";
import { BarChart, LineChart, ScatterChart } from "echarts/charts";
import { GridComponent, TooltipComponent, DataZoomComponent, MarkLineComponent, MarkAreaComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { dayLabel, decimal, HOUR, hourLabel, shortDate, timeLabel, type ForecastPoint,
  type Observation, type Pollutant, type Theme } from "./archive";

use([BarChart, LineChart, ScatterChart, GridComponent, TooltipComponent, DataZoomComponent, MarkLineComponent, MarkAreaComponent, CanvasRenderer]);

type TraceKey = "actual" | "model" | "persistence" | "seasonal";
type ChartMode = "series" | "single";
const labels: Record<TraceKey, string> = {
  actual: "Gerçek ölçüm", model: "Model tahmini", persistence: "Persistence", seasonal: "Seasonal Naive-24",
};
export const colors = {
  light: { actual: "#153c73", model: "#16794b", persistence: "#69778e", seasonal: "#8796a8",
    grid: "#e0e6ed", text: "#445268", marker: "#6a89b1", spark: "#547592", surface: "#ffffff" },
  dark: { actual: "#b2cdfa", model: "#82d5a3", persistence: "#a5b2c5", seasonal: "#c1b29c",
    grid: "#2b3b49", text: "#b8c7d6", marker: "#7498bd", spark: "#a0b8d2", surface: "#172430" },
};

export const comparisonColors = {
  light: ["#217354", "#805586", "#a15a2a"],
  dark: ["#88d7b0", "#d6a8e3", "#e7a982"],
};

export type AnalysisPoint = { label: string; value: number | null; n: number };

export function AnalysisChart({ points, kind, metric, unit, theme }: {
  points: AnalysisPoint[]; kind: "bar" | "line" | "horizontal"; metric: string; unit: string; theme: Theme;
}) {
  const element = useRef<HTMLDivElement>(null);
  const instance = useRef<EChartsType | null>(null);
  useEffect(() => {
    if (!element.current) return;
    const node = element.current;
    const chart = init(node, undefined, { renderer: "canvas", devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2) });
    instance.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(node);
    return () => { observer.disconnect(); chart.dispose(); instance.current = null; };
  }, []);
  useEffect(() => {
    const palette = colors[theme];
    const horizontal = kind === "horizontal";
    const trim = points.length > 12;
    const precision = unit ? 3 : 4;
    const categoryAxis = { type: "category", data: points.map((point) => point.label), inverse: horizontal,
      axisLabel: { color: palette.text, interval: trim ? 2 : 0, showMaxLabel: true, fontSize: 12 },
      axisLine: { lineStyle: { color: palette.grid } }, axisTick: { show: false } };
    const valueAxis = { type: "value", splitNumber: 4, axisLabel: { color: palette.text },
      splitLine: { lineStyle: { color: palette.grid } } };
    instance.current?.setOption({
      animation: false, grid: { left: horizontal ? 92 : 52, right: horizontal ? 55 : 21, top: 26, bottom: 35 },
      xAxis: horizontal ? valueAxis : categoryAxis, yAxis: horizontal ? categoryAxis : valueAxis,
      tooltip: { trigger: "axis", confine: true, formatter: (input: unknown) => {
        const [{ dataIndex }] = input as { dataIndex: number }[];
        const point = points[dataIndex];
        return point ? `${point.label}<br>${metric} ${decimal(point.value, precision)} ${unit}<br>n = ${point.n.toLocaleString("tr-TR")}` : "";
      } },
      series: [{
        type: kind === "line" ? "line" : "bar", data: points.map((point) => point.value), connectNulls: false,
        barMaxWidth: horizontal ? 26 : 44, symbolSize: trim ? 5 : 8,
        itemStyle: { color: palette.model }, lineStyle: { color: palette.model, width: 2.5 },
        label: { show: !trim, color: palette.text, position: horizontal ? "right" : "top",
          formatter: ({ value }: { value: number | null }) => value == null ? "" : decimal(value, precision) },
      }],
    }, { notMerge: true });
  }, [points, kind, metric, unit, theme]);
  return <div ref={element} className={`analysis-chart ${kind === "horizontal" ? "analysis-horizontal" : ""}`}
    role="img" aria-label={`${metric} ${unit} grafiği`} />;
}

export function ComparisonPlot({ history, origin, target, entries, theme, unit }: {
  history: { time: number; value: number | null }[]; origin: number; target: number;
  entries: { name: string; value: number | null; color: string; symbol: string; size: number }[]; theme: Theme; unit: string;
}) {
  const element = useRef<HTMLDivElement>(null);
  const instance = useRef<EChartsType | null>(null);
  useEffect(() => {
    if (!element.current) return;
    const node = element.current;
    const chart = init(node, undefined, { renderer: "canvas", devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2) });
    instance.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(node);
    return () => { observer.disconnect(); chart.dispose(); instance.current = null; };
  }, []);
  useEffect(() => {
    const palette = colors[theme];
    instance.current?.setOption({
      animation: false, useUTC: true, grid: { left: 52, right: 22, top: 32, bottom: 33 },
      xAxis: { type: "time", min: origin - 23 * HOUR, max: target + 2 * HOUR, splitNumber: 5,
        axisLabel: { formatter: (value: number) => timeLabel(value), hideOverlap: true, color: palette.text } },
      yAxis: { type: "value", name: unit, nameTextStyle: { color: palette.text }, axisLabel: { color: palette.text },
        splitLine: { lineStyle: { color: palette.grid } } },
      tooltip: { trigger: "item", confine: true, formatter: (raw: unknown) => {
        const { seriesName, value } = raw as { seriesName: string; value: [number, number] };
        return `${seriesName}<br>${timeLabel(value[0])} UTC<br>${decimal(value[1], 2)} ${unit}`;
      } },
      series: [{
        name: "Gerçek ölçüm", type: "line", showSymbol: false, connectNulls: false,
        data: history.map(({ time, value }) => [time, value]), lineStyle: { color: palette.actual, width: 2.5 },
        markArea: { silent: true, itemStyle: { color: theme === "light" ? "rgba(39,117,82,.08)" : "rgba(136,215,176,.12)" },
          data: [[{ xAxis: origin }, { xAxis: target }]] },
      }, ...entries.map(({ name, value, color, symbol, size }, index) => ({
        name, type: "scatter", symbol, symbolSize: size, data: [[target, value]],
        itemStyle: { color, opacity: 1, borderColor: palette.surface, borderWidth: 1.3 }, z: 5 + index,
      }))],
    }, { notMerge: true });
  }, [history, origin, target, entries, theme, unit]);
  return <div ref={element} className="comparison-plot" role="img"
    aria-label={`Ortak hedef ${timeLabel(target)} UTC. Gerçek ölçümler ve seçilen modellerin arşiv tahminleri.`} />;
}

export function Sparkline({ values, theme, selected }: {
  values: (number | null)[]; theme: Theme; selected: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const target = element;
    const draw = () => {
      const width = target.clientWidth;
      const height = target.clientHeight;
      if (width === 0 || height === 0) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      target.width = width * scale;
      target.height = height * scale;
      const context = target.getContext("2d");
      if (!context) return;
      const valid = values.filter((value): value is number => value !== null);
      if (!valid.length) return;
      const minimum = Math.min(...valid);
      const maximum = Math.max(...valid);
      context.scale(scale, scale);
      context.strokeStyle = selected ? colors[theme].model : colors[theme].spark;
      context.fillStyle = context.strokeStyle;
      context.lineWidth = 1.65;
      context.lineCap = "round";
      context.lineJoin = "round";
      context.beginPath();
      let previous = false;
      let end: [number, number] | undefined;
      values.forEach((value, index) => {
        if (value === null) { previous = false; return; }
        const x = 3 + index * (width - 6) / Math.max(1, values.length - 1);
        const y = height - 4 - (maximum === minimum ? 0.5 : (value - minimum) / (maximum - minimum)) * (height - 8);
        if (previous) context.lineTo(x, y); else context.moveTo(x, y);
        previous = true;
        end = [x, y];
      });
      context.stroke();
      if (end) {
        context.beginPath();
        context.arc(...end, 2.5, 0, Math.PI * 2);
        context.fill();
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(target);
    return () => observer.disconnect();
  }, [values, theme, selected]);
  return <canvas ref={canvas} className="sparkline" aria-hidden="true" />;
}

function chartValues(point: ForecastPoint): Record<TraceKey, number | null> {
  return {
    actual: point.outcome.actual, model: point.prediction.value,
    persistence: point.references.persistence.value, seasonal: point.references.seasonal_24.value,
  };
}

interface Sample {
  time: number;
  origin: string;
  forecast: boolean;
  values: Record<TraceKey, number | null>;
}

function tooltip(row: Sample, displayed: TraceKey[], unit: string, merged: boolean) {
  const visible = row.forecast ? displayed : displayed.filter((key) => key === "actual");
  return `<div class="chart-tooltip"><strong>${dayLabel(row.time)} · ${hourLabel(row.time)} UTC</strong>
    ${row.forecast ? `<span>Başlangıç ${timeLabel(row.origin)} UTC</span>` : ""}
    ${visible.map((key) => `<div><i data-trace="${key}"></i>${key === "persistence" && merged
      ? "İki referans" : labels[key]}<b>${decimal(row.values[key], 2)}${row.values[key] === null ? "" : " " + unit}</b></div>`).join("")}
  </div>`;
}

export function ForecastChart({ points, history, pollutant, focus, mode, theme, unit, onPick }: {
  points?: ForecastPoint[]; history?: Observation[]; pollutant: Pollutant; focus: ForecastPoint; mode: ChartMode; theme: Theme; unit: string;
  onPick: (origin: string) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const instance = useRef<EChartsType | null>(null);
  const [width, setWidth] = useState(0);
  const [hidden, setHidden] = useState<TraceKey[]>(["persistence", "seasonal"]);
  const [zoom, setZoom] = useState(100);
  const samples = useMemo<Sample[]>(() => mode === "single"
    ? [...(history ?? []).map((row) => ({ time: Date.parse(row.time.utc), origin: row.time.utc, forecast: false,
      values: { actual: row.pollutants[pollutant], model: null, persistence: null, seasonal: null } })),
      { time: Date.parse(focus.target.utc), origin: focus.origin.utc, forecast: true, values: chartValues(focus) }]
    : (points ?? []).map((row) => ({ time: Date.parse(row.target.utc), origin: row.origin.utc,
      forecast: true, values: chartValues(row) })), [mode, history, pollutant, focus, points]);
  const current = useRef({ samples, onPick });
  const originTime = Date.parse(focus.origin.utc);
  const targetTime = Date.parse(focus.target.utc);
  const minimum = samples[0]?.time ?? originTime;
  const maximum = mode === "single" ? targetTime + 2 * HOUR : samples.at(-1)?.time ?? targetTime;
  const merged = focus.horizon_hours === 24;
  const keys: TraceKey[] = merged ? ["actual", "model", "persistence"] : ["actual", "model", "persistence", "seasonal"];
  const displayed = keys.filter((key) => !hidden.includes(key));
  current.current = { samples, onPick };

  useEffect(() => {
    if (!element.current) return;
    const node = element.current;
    const chart = init(node, undefined, { renderer: "canvas", devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2) });
    instance.current = chart;
    let previousWidth = node.clientWidth;
    setWidth(previousWidth);
    const observer = new ResizeObserver(() => {
      if (node.clientWidth !== previousWidth) {
        previousWidth = node.clientWidth;
        setWidth(previousWidth);
        chart.resize();
      }
    });
    observer.observe(node);
    chart.getZr().on("click", (event) => {
      const pixel = [event.offsetX, event.offsetY];
      if (!chart.containPixel("grid", pixel)) return;
      const [time] = chart.convertFromPixel({ gridIndex: 0 }, pixel);
      const available = current.current.samples;
      const first = available[0];
      if (!first || !Number.isFinite(time)) return;
      if (time > available.at(-1)!.time + HOUR / 2) return;
      const nearest = available.reduce((best, row) =>
        Math.abs(row.time - time) < Math.abs(best.time - time) ? row : best, first);
      if (Math.abs(nearest.time - time) <= HOUR / 2) current.current.onPick(nearest.origin);
    });
    chart.on("datazoom", (event) => {
      const range = event as unknown as { start?: number; end?: number; batch?: { start: number; end: number }[] };
      const value = range.batch?.[0] ?? range;
      if (value.start != null && value.end != null) setZoom(Math.round(value.end - value.start));
    });
    return () => { observer.disconnect(); chart.dispose(); instance.current = null; };
  }, []);

  useEffect(() => {
    const chart = instance.current;
    if (!chart || !samples.length) return;
    const palette = colors[theme];
    const sampleMap = new Map(samples.map((row) => [row.time, row]));
    const originMeasurement = sampleMap.get(originTime)?.values.actual;
    const measurementMarkers = mode === "single" && displayed.includes("actual") ? [{
      name: "Başlangıçtaki ölçüm", type: "scatter", symbol: "circle", symbolSize: 8, z: 6,
      data: [[originTime, originMeasurement ?? null]],
      itemStyle: { color: palette.actual, borderColor: palette.surface, borderWidth: 1.25, opacity: 1 },
    }, {
      name: "Hedefteki ölçüm", type: "scatter", symbol: "circle", symbolSize: 17, z: 7,
      data: [[targetTime, focus.outcome.actual]],
      itemStyle: { color: palette.surface, borderColor: palette.actual, borderWidth: 2.75, opacity: 1 },
    }] : [];
    const options = chart.getOption() as { dataZoom?: { start?: number; end?: number }[] } | undefined;
    const previous = options?.dataZoom?.[0];
    chart.setOption({
      animation: false, useUTC: true,
      textStyle: { fontFamily: '"Inter Variable", Arial, sans-serif' },
      grid: { left: 50, right: 16, top: 32, bottom: 31 },
      xAxis: { type: "time", splitNumber: width > 650 ? 6 : 4, min: minimum, max: maximum,
        axisLabel: { formatter: (value: number) => timeLabel(value), color: palette.text, fontSize: width >= 580 ? 13 : 12, margin: 12, hideOverlap: true },
        axisLine: { lineStyle: { color: palette.grid } }, axisTick: { show: false }, splitLine: { show: false } },
      yAxis: { type: "value", min: (value: { min: number }) => Math.min(0, value.min), minInterval: 1,
        splitNumber: 6, name: unit, nameTextStyle: { color: palette.text, align: "left", fontSize: 13 },
        nameGap: 14, axisLabel: { color: palette.text, fontSize: width >= 580 ? 13 : 12, formatter: (v: number) => decimal(v, 1, 0) },
        splitLine: { lineStyle: { color: palette.grid } } },
      tooltip: { trigger: "axis", confine: true, transitionDuration: 0, backgroundColor: "transparent",
        padding: 0, borderWidth: 0, extraCssText: "box-shadow:none;",
        axisPointer: { type: "line", snap: true, lineStyle: { color: palette.marker, type: "dotted" } },
        formatter: (entry: unknown) => {
          const items = entry as { axisValue: number; value?: [number, number | null] }[];
          const item = items[0];
          const row = sampleMap.get(Number(item?.axisValue)) ?? sampleMap.get(Number(item?.value?.[0]));
          return row ? tooltip(row, displayed, unit, merged) : "";
        } },
      dataZoom: [{ type: "inside", xAxisIndex: 0, filterMode: "none", zoomOnMouseWheel: false,
        moveOnMouseWheel: false, minSpan: 12, start: previous?.start ?? 0, end: previous?.end ?? 100 }],
      series: [...displayed.map((key, index) => ({
        name: key, type: mode === "single" && key !== "actual" ? "scatter" : "line", smooth: false, connectNulls: false,
        data: mode === "single" && key !== "actual" ? [[targetTime, chartValues(focus)[key]]]
          : samples.map((row) => [row.time, mode === "single" && row.forecast ? null : row.values[key]]),
        showSymbol: false, symbolSize: key === "model" ? 13 : 8,
        symbol: key === "model" ? "diamond" : key === "seasonal" ? "rect" : "circle",
        itemStyle: { color: palette[key] },
        lineStyle: { color: palette[key], width: key === "actual" ? 2.55 : key === "model" ? 2.25 : 1.25,
          type: key === "actual" ? "solid" : key === "seasonal" ? "dotted" : "dashed" },
        z: key === "actual" ? 5 : key === "model" ? 8 : 2,
        markArea: index === 0 && mode === "single" ? { silent: true, label: { show: false },
          itemStyle: { color: theme === "light" ? "rgba(49,126,82,0.09)" : "rgba(132,219,166,0.12)" },
          data: [[{ xAxis: originTime }, { xAxis: targetTime }]] } : undefined,
        markLine: index === 0 ? { symbol: "none", silent: true, label: { show: false },
          lineStyle: { type: "dashed", color: palette.marker, width: 1 },
          data: [{ xAxis: originTime }, { xAxis: targetTime, lineStyle: { color: palette.model, width: 1.25 } }] } : undefined,
      })), ...measurementMarkers],
    }, { notMerge: true });
  }, [samples, focus, mode, theme, unit, hidden, width, minimum, maximum, originTime, targetTime, merged]);

  function adjustZoom(delta: number | null) {
    if (!instance.current) return;
    const span = delta === null ? 100 : Math.min(100, Math.max(12, zoom + delta));
    const fraction = 100 * (targetTime - minimum) / Math.max(1, maximum - minimum);
    const start = Math.max(0, Math.min(100 - span, fraction - span / 2));
    instance.current.dispatchAction({ type: "dataZoom", start, end: start + span });
    setZoom(span);
  }

  return <>
    <div className="chart-stage">
      <div ref={element} className="forecast-chart" role="img"
        aria-label={mode === "single"
          ? `Hedef UTC grafiği, başlangıç saatinde biten 24 saatlik ölçümler ve ${timeLabel(targetTime)} saatindeki tek arşiv tahmini.`
          : `Hedef UTC saatlerine göre gözlem, arşiv tahmini ve referans grafiği. ${shortDate(minimum)} – ${shortDate(maximum)}.`} />
      {mode === "single" && zoom === 100 && width >= 580 && ([["Başlangıç", originTime], ["Hedef", targetTime]] as const)
        .map(([label, time], index) => {
          const left = 50 + (width - 66) * (time - minimum) / (maximum - minimum);
          const stagger = (width - 66) * (targetTime - originTime) / (maximum - minimum) < 108;
          return <div key={label} className={"chart-callout " + (index ? "target-callout" : "origin-callout")}
            style={{ left: Math.max(112, left - 3), top: index && stagger ? 89 : 42 }} aria-hidden="true">
            <b>{label}</b><span>{timeLabel(time)} UTC</span>
          </div>;
        })}
    </div>
    <div className="chart-tools">
      <div className="legend" aria-label="Grafik serileri">
        {keys.map((key) => <button key={key} className="legend-item" type="button" aria-pressed={!hidden.includes(key)}
          onClick={() => setHidden((currentHidden) => currentHidden.includes(key)
            ? currentHidden.filter((item) => item !== key) : displayed.length > 1 ? [...currentHidden, key] : currentHidden)}>
          <i data-trace={key} aria-hidden="true" />{key === "persistence" && merged ? "İki referans (aynı)" : labels[key]}
        </button>)}
      </div>
      <div className="zoom-controls" role="group" aria-label="Grafik yakınlaştırma">
        <button type="button" className="icon-button" aria-label="Yakınlaştır" title="Yakınlaştır" onClick={() => adjustZoom(-24)} disabled={zoom <= 12}><Plus /></button>
        <button type="button" className="icon-button" aria-label="Uzaklaştır" title="Uzaklaştır" onClick={() => adjustZoom(24)} disabled={zoom >= 100}><Minus /></button>
        <button type="button" className="icon-button" aria-label="Yakınlaştırmayı sıfırla" title="Yakınlaştırmayı sıfırla" onClick={() => adjustZoom(null)} disabled={zoom >= 100}><RotateCcw /></button>
      </div>
    </div>
  </>;
}
