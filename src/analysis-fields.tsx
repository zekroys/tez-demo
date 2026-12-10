import { count, decimal, endpoint, MODELS, POLLUTANTS, type Pollutant, type Source } from "./archive";
import { metricNames, type Metric } from "./comparison-data";

export const analysisHorizons = [1, 6, 24] as const;
export const featureSets = ["M0", "M1", "M1+SSR"];
export const modelFamilies = Object.entries(MODELS).filter(([key]) => key !== "persistence");
export const metricUnit = (metric: Metric) => metric === "r2" ? "" : "µg/m³";
export const metricValue = (value: number | null | undefined, metric: Metric) => decimal(value, metric === "r2" ? 4 : 3);

export function Filter({ label, value, options, change }: {
  label: string; value: string | number; options: { value: string | number; name: string; disabled?: boolean }[];
  change: (value: string) => void;
}) {
  const available = options.filter((item) => !item.disabled);
  const selected = available.find((item) => item.value === value);
  if (!available.length || (label === "Özellik seti" && available.length === 1 && selected?.value === "M1")) {
    return <div className="field"><span className="control-label">{label}</span>
      <span className="fixed-field-value">{selected?.name ?? options.find((item) => item.value === "")?.name ?? "—"}</span>
    </div>;
  }
  return <label className="field"><span className="control-label">{label}</span>
    <select aria-label={label} value={selected?.value ?? ""} onChange={(event) => change(event.currentTarget.value)}>
      {!selected && <option value="" hidden>Seçin</option>}
      {available.map((item) => <option key={item.value} value={item.value}>{item.name}</option>)}
    </select>
  </label>;
}

export function PollutantFilter({ value, change }: { value: Pollutant; change: (value: Pollutant) => void }) {
  return <Filter label="Kirletici" value={value} change={(next) => change(next as Pollutant)}
    options={Object.entries(POLLUTANTS).map(([value, name]) => ({ value, name }))} />;
}

export function MetricFilter({ value, change }: { value: Metric; change: (value: Metric) => void }) {
  return <Filter label="Performans ölçütü" value={value} change={(next) => change(next as Metric)}
    options={Object.entries(metricNames).map(([value, name]) => ({ value, name }))} />;
}

export type EvaluationRow = { label: string; n: number; mae: number | null; rmse: number | null;
  r2: number | null; bias?: number | null; available_n?: number };

export function MetricsTable({ rows, caption, showAvailable }: {
  rows: EvaluationRow[]; caption: string; showAvailable?: boolean;
}) {
  return <div className="comparison-table-wrap">
    <table className="comparison-table analysis-table">
      <caption>{caption}</caption>
      <thead><tr><th>Grup</th><th>MAE</th><th>RMSE</th><th>R²</th>
        {rows.some((row) => row.bias !== undefined) && <th>Ort. hata</th>}<th>n</th>{showAvailable && <th>Kullanılabilir saat</th>}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.label}>
        <th scope="row">{row.label}</th><td>{metricValue(row.mae, "mae")}</td><td>{metricValue(row.rmse, "rmse")}</td>
        <td>{metricValue(row.r2, "r2")}</td>
        {rows.some((item) => item.bias !== undefined) && <td>{metricValue(row.bias, "mae")}</td>}
        <td>{count(row.n)}{row.n < 30 && <small>{row.n === 0 ? "Veri yok" : "Az örnek"}</small>}</td>
        {showAvailable && <td>{row.available_n === undefined ? "—" : count(row.available_n)}</td>}
      </tr>)}</tbody>
    </table>
  </div>;
}

export function SourceList({ sources }: { sources: Record<string, Source> | undefined }) {
  if (!sources || !Object.keys(sources).length) return null;
  return <ul className="analysis-source-list">{Object.values(sources).map((source) =>
    <li key={source.id}><a href={endpoint("source", { id: source.id })} target="_blank" rel="noreferrer">{source.path}</a></li>)}</ul>;
}
