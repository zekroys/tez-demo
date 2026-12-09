"""Read-only data services shared by the HTTP API and tests."""

import json
import math
import zlib
from .performance import grouped, matched_horizons
from dataclasses import dataclass
from typing import Protocol

from .core import (
    AIR_UNIT, ELIGIBLE, FEATURES, FOLLOWUP, IN_PERIOD, HISTORICAL_ELIGIBLE, HORIZONS, OBSERVATIONS,
    POLLUTANTS, POSTHOC, PROTOCOLS, ROLLING, SCHEMA_VERSION, UNITS,
    WEATHER, QueryError, finite, hour_utc, iso, load_madrid, parse_hour, predictions_from_blob, year_start,
)

MAX_HOURS = 31 * 24
DIMENSIONS = ("pollutant", "horizon_hours", "model_family", "training_window", "feature_set", "role")
REFERENCES = ("persistence", "seasonal_24", "seasonal_168")
PROTOCOL_LIST = PROTOCOLS | {
    "historical-rolling-4.2": {"years": [2019, 2022], "source_version": "Görev 4.2", "retrospective": True},
    "historical-ssr-4.11": {"years": [2019, 2022], "source_version": "Görev 4.11", "retrospective": True},
    "historical-weather-gorev-9": {"years": [2019, 2022], "source_version": "Model genişletme Görev 9",
                                  "retrospective": True},
    "publication-evidence": {"source_version": "Makale_Yazimi", "retrospective": True},
}


def integer(params, field, default=None, lower=None, upper=None):
    try:
        value = int(params[field]) if field in params else default
    except (TypeError, ValueError) as exc:
        raise QueryError("invalid_parameter", f"{field} must be an integer.") from exc
    if value is not None and (lower is not None and value < lower or upper is not None and value > upper):
        raise QueryError("invalid_parameter", f"{field} must be between {lower} and {upper}.")
    return value


def pagination(params):
    return integer(params, "limit", 100, 1, 500), integer(params, "offset", 0, 0, 1_000_000)


def protocol_of(params):
    value = params.get("protocol")
    if value not in PROTOCOL_LIST:
        raise QueryError("unknown_protocol", "Select a protocol from /api/catalog.", 404)
    return value


def dimensions(params):
    result = {k: params[k] for k in DIMENSIONS if k in params}
    if "horizon_hours" in result:
        result["horizon_hours"] = integer(params, "horizon_hours")
        if result["horizon_hours"] not in HORIZONS:
            raise QueryError("invalid_horizon", "Supported nominal horizons are 1, 6, and 24 hours.")
    if "pollutant" in result and result["pollutant"] not in POLLUTANTS:
        raise QueryError("invalid_pollutant", "Select no2, o3, pm10 or pm25.")
    for label in ("training_window", "feature_set"):
        if result.get(label) == "none":
            result[label] = None
    return result


@dataclass(frozen=True)
class InferenceRequest:
    experiment_id: str
    origin_utc: str
    target_utc: str
    horizon_hours: int
    pollutant: str
    model_family: str
    training_window: str | None
    feature_set: str | None
    observation_cutoff_utc: str


@dataclass(frozen=True)
class InferenceResult:
    prediction: float
    model_sha256: str
    load_ms: float = 0.0
    prepare_ms: float = 0.0
    inference_ms: float = 0.0
    cached: bool = False
    execution_device: str = "cpu"


class InferenceProvider(Protocol):
    def availability(self, experiment_id: str) -> dict: ...

    def predict(self, request: InferenceRequest) -> InferenceResult: ...


class Service:
    def __init__(self, database, inference_provider=None):
        self.db = database
        self.inference_provider = inference_provider
        self.madrid = load_madrid(database.execute("SELECT tzif FROM zone WHERE name='Europe/Madrid'").fetchone()[0])

    def meta(self, key):
        return json.loads(self.db.execute("SELECT value FROM metadata WHERE key=?", (key,)).fetchone()[0])

    def source(self, source_id):
        row = self.db.execute("SELECT id,path,sha256,bytes FROM source WHERE id=?", (source_id,)).fetchone()
        if row is None:
            raise QueryError("unknown_source", "Source was not found.", 404)
        return dict(row)

    def catalog(self):
        rows = self.db.execute("""
            SELECT protocol,count(*) AS experiments FROM experiment GROUP BY protocol
        """)
        counts = {row["protocol"]: row["experiments"] for row in rows}
        build_counts = self.meta("build_counts")
        if POSTHOC in counts:
            build_counts[POSTHOC] = self.meta("posthoc_counts")
        package = {"posthoc_data_version": self.meta("posthoc_data_version")} if POSTHOC in counts else {}
        return {"schema_version": SCHEMA_VERSION, "data_version": self.meta("data_version"),
                **package,
                "protocols": [{"id": k, "experiments": counts.get(k, 0), **v} for k, v in PROTOCOL_LIST.items()
                              if k != POSTHOC or k in counts],
                "pollutants": POLLUTANTS, "horizon_hours": HORIZONS, "units": UNITS,
                "datasets": [{**dict(r), "fields": json.loads(r["fields"])} for r in self.db.execute(
                    "SELECT * FROM dataset ORDER BY protocol,name")],
                "max_window_hours": MAX_HOURS, "station": {"name": "Casa de Campo", "code": "28079024",
                "era5_grid_latitude": 40.5, "era5_grid_longitude": -3.75},
                "capabilities": self.capabilities(), "counts": build_counts}

    def capabilities(self):
        return {"archive": True, "local_model_inference": self.inference_provider is not None,
                "input_timezones": ["UTC", "Europe/Madrid"], "external_network_required": False}

    def inference_status(self, params):
        experiment = self.resolve(params)
        if self.inference_provider is None:
            return {"available": False, "reason": "Yerel model sağlayıcısı bu sunucuda etkin değil. Arşiv tahmini kullanılabilir."}
        return self.inference_provider.availability(experiment["id"])

    def experiments(self, params):
        protocol = protocol_of(params)
        filters = dimensions(params)
        where = " AND ".join(["e.protocol=?", *(f"e.{key} IS ?" for key in filters)])
        values = [protocol, *filters.values()]
        limit, offset = pagination(params)
        origin = self.time(params, "origin") if "origin" in params else None
        selection = f"""
            SELECT e.*, (SELECT count(*) FROM segment WHERE experiment_id=e.id) AS year_segments
            FROM experiment e WHERE {where}
            ORDER BY e.pollutant,e.horizon_hours,e.model_family,e.training_window,e.feature_set,e.role
        """
        if origin is None:
            total = self.db.execute(f"SELECT count(*) FROM experiment e WHERE {where}", values).fetchone()[0]
            rows = self.db.execute(selection + " LIMIT ? OFFSET ?", (*values, limit, offset))
        else:
            year = hour_utc(origin).year
            masks = {}
            for mask in self.db.execute("""
                SELECT DISTINCT m.id,m.start_hour,m.flags FROM segment s
                JOIN experiment e ON e.id=s.experiment_id JOIN mask m ON m.id=s.mask_id
                WHERE e.protocol=? AND s.year=?
            """, (protocol, year)):
                masks[mask["id"]] = bool(zlib.decompress(mask["flags"])[origin - mask["start_hour"]] & ELIGIBLE)
            eligible = {r["experiment_id"] for r in self.db.execute("""
                SELECT s.experiment_id,s.mask_id FROM segment s JOIN experiment e ON e.id=s.experiment_id
                WHERE e.protocol=? AND s.year=?
            """, (protocol, year)) if masks[r["mask_id"]]}
            matches = [r for r in self.db.execute(selection, values) if r["id"] in eligible]
            total, rows = len(matches), matches[offset:offset + limit]
        return {"protocol": protocol, "total": total, "limit": limit, "offset": offset,
                "origin_utc": iso(origin) if origin is not None else None, "items": [dict(row) for row in rows]}

    def resolve(self, params):
        identifier = params.get("experiment_id")
        if identifier:
            row = self.db.execute("SELECT * FROM experiment WHERE id=?", (identifier,)).fetchone()
            if row is None:
                raise QueryError("unavailable_combination", "This experiment is not part of the archive.", 404)
            if "protocol" in params and protocol_of(params) != row["protocol"]:
                raise QueryError("unavailable_combination", "Experiment and protocol do not match.", 404)
            if any(row[key] != value for key, value in dimensions(params).items()):
                raise QueryError("unavailable_combination", "Experiment and supplied dimensions do not match.", 404)
            return dict(row)
        filters = dimensions(params)
        if not {"pollutant", "horizon_hours"}.issubset(filters):
            raise QueryError("combination_required", "Supply an experiment_id or a protocol, pollutant and horizon.")
        selector = {key: value for key, value in params.items() if key in DIMENSIONS or key == "protocol"}
        result = self.experiments(selector | {"offset": "0", "limit": "12"})
        if result["total"] == 0:
            raise QueryError("unavailable_combination", "No archived experiment matches these filters.", 404)
        if result["total"] != 1:
            raise QueryError("ambiguous_combination", "Select a single experiment_id from /api/experiments.",
                             409, total=result["total"], matches=result["items"])
        return {k: v for k, v in result["items"][0].items() if k != "year_segments"}

    def time(self, params, field):
        fold_field = "fold" if field == "origin" else field + "_fold"
        return parse_hour(params.get(field), params.get("timezone", "UTC"), self.madrid,
                          integer(params, fold_field, lower=0, upper=1))

    def point_time(self, hour):
        local = hour_utc(hour).astimezone(self.madrid)
        return {"utc": iso(hour), "madrid": local.isoformat(), "madrid_fold": local.fold}

    def time_range(self, params):
        start, end = self.time(params, "from"), self.time(params, "to")
        if not 0 < end - start <= MAX_HOURS:
            raise QueryError("invalid_range", f"Use a half-open range of 1–{MAX_HOURS} hours.")
        if start < year_start(2004) or end > year_start(2026):
            raise QueryError("outside_archive", "Available archive years are 2004–2025.", 404)
        return start, end

    def observations(self, params):
        start, end = self.time_range(params)
        observations = {row["hour"]: dict(row) for row in self.db.execute(
            "SELECT * FROM observation WHERE hour>=? AND hour<?", (start, end))}
        radiation = {row["hour"]: (row["energy"], row["flux"]) for row in self.db.execute(
            "SELECT * FROM radiation WHERE hour>=? AND hour<?", (start, end))}
        sids = self.meta("observation_sources")
        data = []
        for hour in range(start, end):
            raw = observations.get(hour)
            ssr = radiation.get(hour, (None, None))
            data.append({"time": self.point_time(hour),
                         "pollution_observation_present": raw is not None,
                         "original_local_hour_ending": raw["local_hour_ending"] if raw else None,
                         "original_split": raw["original_split"] if raw else None,
                         "pm_negative_flags": {name: bool(raw[f"{name}_negative_flag"]) if raw else None
                                               for name in ("pm25", "pm10")},
                         "pollutants": {p: raw[p] if raw else None for p in POLLUTANTS},
                         "meteorology": {name: raw[name] if raw else None for name in WEATHER},
                         "radiation": {"ssr_J_m2_hour": ssr[0], "ssr_W_m2_hour_mean": ssr[1]}})
        return {"protocol": OBSERVATIONS, "units": UNITS, "pollutant_interval": "[t,t+1h)",
                "solar_interval": "[t-1h,t]", "sources": {k: self.source(v) for k, v in sids.items()},
                "items": data}

    def segment_rows(self, identifier, start, end):
        rows = self.db.execute("""
            SELECT year,mask_id,flags,start_hour,payload,source_id,cell_id
            FROM segment s JOIN mask m ON m.id=s.mask_id JOIN forecast_blob b ON b.id=s.blob_id
            WHERE experiment_id=? AND year BETWEEN ? AND ?
        """, (identifier, hour_utc(start).year, hour_utc(end - 1).year))
        return {row["year"]: (dict(row), zlib.decompress(row["flags"]), predictions_from_blob(row["payload"]))
                for row in rows}

    def forecast_rows(self, experiment, start, end):
        h, pollutant = experiment["horizon_hours"], experiment["pollutant"]
        segments = self.segment_rows(experiment["id"], start, end)
        t0, t1 = PROTOCOLS[experiment["protocol"]]["years"]
        if not segments or start < year_start(t0) or end > year_start(t1 + 1):
            raise QueryError("outside_evaluation_period", "Origin falls outside this experiment's evaluation period.",
                             404, years=[t0, t1])
        # The target is read only in the historical outcome adapter, after prediction lookup.
        values = dict(self.db.execute(
            f"SELECT hour,{pollutant} FROM observation WHERE hour>=? AND hour<?",
            (start + h - 168, end + h),
        ).fetchall())
        rows = []
        for hour in range(start, end):
            year = hour_utc(hour).year
            segment, flags, predictions = segments[year]
            k = hour - segment["start_hour"]
            eligible = bool(flags[k] & ELIGIBLE)
            inside = bool(flags[k] & IN_PERIOD)
            target = hour + h
            actual = values.get(target)
            prediction = finite(predictions[k])
            times = (hour, target - 24, target - 168)
            reasons = []
            if not inside:
                reasons.append("target_outside_evaluation_boundary")
            if values.get(hour) is None:
                reasons.append("origin_observation_missing")
            if actual is None:
                reasons.append("target_observation_missing")
            if not eligible and not reasons:
                reasons.append("excluded_by_common_mask")
            reference = {role: {"value": values.get(t) if eligible else None, "observation_start_utc": iso(t),
                                "sensitivity_only": role == "seasonal_168"}
                         for role, t in zip(REFERENCES, times)}
            features = None if experiment["protocol"] == ROLLING else bool(flags[k] & FEATURES)
            historical = None if experiment["protocol"] == ROLLING else bool(flags[k] & HISTORICAL_ELIGIBLE)
            rows.append({
                "origin": self.point_time(hour), "target": self.point_time(target), "horizon_hours": h,
                "last_observation_earliest_completion_utc": iso(hour + 1),
                "common_eligible": eligible, "target_in_period": inside, "features_complete": features,
                "historical_archive_eligible": historical, "mask_id": segment["mask_id"],
                "eligibility_reasons": reasons, "cell_id": segment["cell_id"],
                "prediction": {"value": prediction, "source_type": "archive", "source_id": segment["source_id"]},
                "references": reference,
                "outcome": {"actual": actual, "available_at_origin": False,
                            "measurement_start_utc": iso(target), "earliest_completion_utc": iso(target + 1)},
            })
        return rows

    def forecast(self, params, series=False):
        experiment = self.resolve(params)
        if series:
            start, end = self.time_range(params)
        else:
            start = self.time(params, "origin")
            if not year_start(2004) <= start < year_start(2026):
                raise QueryError("outside_archive", "Available archive years are 2004–2025.", 404)
            end = start + 1
        rows = self.forecast_rows(experiment, start, end)
        pooled, annual = ([], []) if series else (
            self.metric_rows(experiment["id"], "pooled"),
            self.metric_rows(experiment["id"], "year", str(hour_utc(start).year)),
        )
        context = {"experiment": experiment, "unit": AIR_UNIT, "prediction_source": "archive",
                   "sources": {source: self.source(source) for source in sorted({
                       row["prediction"]["source_id"] for row in rows} |
                       {row["source_id"] for row in pooled + annual} |
                       {self.meta("observation_sources")["observation"]})}}
        if series:
            return context | {"items": rows}
        return context | {"point": rows[0], "metrics": pooled, "year_metrics": annual}

    def metric_rows(self, experiment_id, scope, period=None):
        values = (experiment_id, scope, period, period)
        where = "m.experiment_id=? AND m.scope=? AND (? IS NULL OR m.period=?)"
        return [dict(row) for row in self.db.execute(f"""
            SELECT m.* FROM metric m WHERE {where}
            UNION ALL
            SELECT m.experiment_id,m.scope,m.period,r.* FROM metric m
            JOIN reference_metric r ON r.mask_id=m.mask_id WHERE {where}
            ORDER BY period,role
        """, values + values)]

    def metrics(self, params):
        experiment = self.resolve(params)
        scope = params.get("scope", "pooled")
        timezone = params.get("group_timezone", "utc")
        if timezone not in ("utc", "madrid") or (timezone == "madrid" and scope != "hour"):
            raise QueryError("invalid_group_timezone", "Madrid grouping is supported for hourly metrics.")
        if scope == "horizon":
            filters = ("protocol", "pollutant", "model_family", "training_window", "feature_set", "role")
            recipes = [dict(row) for row in self.db.execute("""
                SELECT e.* FROM experiment e WHERE protocol=? AND pollutant=? AND model_family=?
                AND training_window IS ? AND feature_set IS ? AND role=?
                AND EXISTS (SELECT 1 FROM segment s WHERE s.experiment_id=e.id) ORDER BY horizon_hours
            """, tuple(experiment[field] for field in filters))]
            if experiment["protocol"] not in PROTOCOLS or experiment["model_family"] == "persistence":
                raise QueryError("unsupported_horizon_scope", "Select a model with an archived evaluation protocol.", 404)
            rows, common_n, sources = matched_horizons(self, recipes)
            return {"experiment": experiment, "scope": scope, "group_time_basis": "UTC_target",
                    "common_n": common_n, "units": UNITS, "items": rows, "derivation": "archive",
                    "sources": {i: self.source(i) for i in sources}}
        if scope not in ("pooled", "year", "season", "hour"):
            raise QueryError("invalid_scope", "Use pooled, year, season, hour or horizon.")
        rows = self.metric_rows(experiment["id"], scope, params.get("period"))
        if scope in ("season", "hour") and (timezone == "madrid" or not rows) and experiment["protocol"] in (ROLLING, FOLLOWUP, POSTHOC):
            items, sources = grouped(self, experiment, scope, timezone)
            if "period" in params:
                items = [item for item in items if item["period"] == params["period"]]
            return {"experiment": experiment, "scope": scope,
                    "group_time_basis": "Madrid_origin" if timezone == "madrid" else "UTC_origin",
                    "units": UNITS, "items": items, "derivation": "archive",
                    "sources": {i: self.source(i) for i in sources}}
        return {"experiment": experiment, "scope": scope, "group_time_basis": "UTC_origin",
                "units": UNITS, "items": rows, "sources": {i: self.source(i) for i in {r["source_id"] for r in rows}}}

    def ranking(self, params):
        protocol = params.get("protocol")
        if protocol not in (ROLLING, POSTHOC):
            raise QueryError("unsupported_ranking_protocol", "Ranking requires rolling or the extended post-hoc protocol.", 404)
        filters = dimensions(params)
        if not {"pollutant", "horizon_hours"} <= filters.keys():
            raise QueryError("cohort_required", "Ranking requires pollutant and horizon_hours to match the cohort.")
        scope, metric = params.get("scope", "pooled"), params.get("metric", "mae")
        if scope not in ("pooled", "year") or metric not in ("mae", "mse", "rmse", "r2"):
            raise QueryError("invalid_ranking", "Use a pooled or year scope and mae, mse, rmse or r2.")
        first, last = PROTOCOLS[protocol]["years"]
        period = f"{first}-{last}" if scope == "pooled" else params.get("period")
        if scope == "year" and period not in {str(y) for y in range(first, last + 1)}:
            raise QueryError("invalid_period", f"Select a year from {first} through {last}.")
        clauses = " AND ".join(f"e.{key} IS ?" for key in filters)
        direction = "DESC" if metric == "r2" else "ASC"
        rows = [dict(r) for r in self.db.execute(f"""
            SELECT e.*,m.mae,m.mse,m.rmse,m.r2,m.n,m.mask_id,m.source_id
            FROM experiment e JOIN metric m ON m.experiment_id=e.id
            WHERE e.protocol=? AND m.scope=? AND m.period=? AND m.role='prediction'
            AND {clauses} ORDER BY m.{metric} IS NULL,m.{metric} {direction},e.id
        """, (protocol, scope, period, *filters.values()))]
        masks = {r["mask_id"] for r in rows}
        if len(masks) > 1 or len({r["n"] for r in rows}) > 1:
            raise RuntimeError("Incompatible ranking cohort in demo package.")
        previous = None
        rank = 0
        for index, row in enumerate(rows, 1):
            value = row[metric]
            if index == 1 or value != previous:
                rank = index
            row["rank"] = rank if value is not None else None
            previous = value
        return {"protocol": protocol, "scope": scope, "period": period, "metric": metric,
                "unit": UNITS[metric], "mask_id": next(iter(masks), None), "items": rows,
                "ranking_type": "descriptive_on_common_sample", "sources": {r["source_id"]: self.source(r["source_id"])
                                                                             for r in rows[:1]}}

    def analysis(self, params):
        protocol = protocol_of(params)
        name = f"{protocol}/{params.get('topic')}"
        dataset = self.db.execute("SELECT * FROM dataset WHERE name=?", (name,)).fetchone()
        if dataset is None:
            raise QueryError("unknown_analysis", "No analysis topic with this protocol is registered.", 404)
        fields = json.loads(dataset["fields"])
        filters = {k[2:]: v for k, v in params.items() if k.startswith("f.")}
        if not filters.keys() <= set(fields):
            raise QueryError("invalid_analysis_filter", "Use fields listed for this dataset.")
        clauses = ["dataset=?"]
        values = [name]
        for field, value in filters.items():
            path = '$."' + field + '"'
            if value == "null":
                clauses.append("json_extract(data,?) IS NULL")
                values.append(path)
            else:
                clauses.append("CAST(json_extract(data,?) AS TEXT)=?")
                values.extend((path, {"true": "1", "false": "0"}.get(value, value)))
        where = " AND ".join(clauses)
        limit, offset = pagination(params)
        total = self.db.execute(f"SELECT count(*) FROM dataset_row WHERE {where}", values).fetchone()[0]
        rows = self.db.execute(f"SELECT data FROM dataset_row WHERE {where} ORDER BY ordinal LIMIT ? OFFSET ?",
                               (*values, limit, offset))
        return {"dataset": dict(dataset) | {"fields": fields}, "source": self.source(dataset["source_id"]),
                "total": total, "limit": limit, "offset": offset, "items": [json.loads(r["data"]) for r in rows]}

    def explanations(self, params):
        protocol = protocol_of(params)
        filters = dimensions(params)
        clauses = ["protocol=?"]
        bind = [protocol]
        for key in ("pollutant", "horizon_hours", "recipe"):
            value = params.get(key) if key == "recipe" else filters.get(key)
            if value is not None:
                clauses.append(f"{key}=?")
                bind.append(value)
        if "origin" in params:
            clauses.append("hour=?")
            bind.append(self.time(params, "origin"))
        where = " AND ".join(clauses)
        limit, offset = pagination(params)
        if params.get("detail") == "true":
            limit = min(limit, 16)
        total = self.db.execute(f"SELECT count(*) FROM explanation WHERE {where}", bind).fetchone()[0]
        cols = "recipe,hour,pollutant,horizon_hours,source_id"
        if params.get("detail") == "true":
            cols += ",data"
        rows = self.db.execute(f"SELECT {cols} FROM explanation WHERE {where} ORDER BY recipe,hour LIMIT ? OFFSET ?",
                               (*bind, limit, offset))
        items = []
        for row in rows:
            item = dict(row)
            item["origin_utc"] = iso(item.pop("hour"))
            if "data" in item:
                item["attribution"] = json.loads(zlib.decompress(item.pop("data")))
            items.append(item)
        ids = {r["source_id"] for r in items} | {r["attribution"]["metadata_source_id"]
                                                for r in items if "attribution" in r}
        return {"protocol": protocol, "total": total, "limit": limit, "offset": offset, "unit": AIR_UNIT,
                "items": items, "sources": {i: self.source(i) for i in ids}}

    def scenarios(self, params):
        rows = self.db.execute("SELECT * FROM demo_case WHERE (? IS NULL OR category=?) ORDER BY category,id",
                               (params.get("category"), params.get("category"))).fetchall()
        items = []
        for row in rows:
            details = json.loads(row["data"])
            sample = self.forecast({"experiment_id": row["experiment_id"], "origin": iso(row["hour"])})
            item = {"id": row["id"], "category": row["category"], "selection": details, "sample": sample}
            if "compared_experiment" in details:
                item["paired_sample"] = self.forecast(
                    {"experiment_id": details["compared_experiment"], "origin": iso(row["hour"])})
            items.append(item)
        return {"total": len(items), "items": items}

    def inference(self, params):
        if self.inference_provider is None:
            raise QueryError("inference_unavailable", "Yerel model sağlayıcısı bu sunucuda etkin değil.", 501)
        experiment = self.resolve(params)
        origin = self.time(params, "origin")
        h = experiment["horizon_hours"]
        start, end = PROTOCOLS[experiment["protocol"]]["years"]
        target = origin + h
        if not year_start(start) <= origin < target < year_start(end + 1):
            raise QueryError("outside_evaluation_period", "Başlangıç veya hedef saati seçilen deney döneminin dışında.", 404)
        if experiment["protocol"] == ROLLING and hour_utc(origin).year != hour_utc(target).year:
            raise QueryError("outside_evaluation_period", "Rolling doğrulamada başlangıç ve hedef aynı UTC yılına ait olmalı.", 404)
        request = InferenceRequest(experiment["id"], iso(origin), iso(target), h,
                                   experiment["pollutant"], experiment["model_family"], experiment["training_window"],
                                   experiment["feature_set"], iso(origin + 1))
        result = self.inference_provider.predict(request)
        if not math.isfinite(result.prediction) or len(result.model_sha256) != 64:
            raise RuntimeError("Local model returned an invalid output or artifact identifier.")
        return {"prediction": result.prediction, "unit": AIR_UNIT, "source_type": "local_model_inference",
                "model_sha256": result.model_sha256, "origin_utc": request.origin_utc,
                "target_utc": request.target_utc, "retrospective_inputs": True, "experiment_id": experiment["id"],
                "model_family": experiment["model_family"], "feature_set": experiment["feature_set"],
                "observation_cutoff_utc": request.observation_cutoff_utc, "load_ms": result.load_ms,
                "prepare_ms": result.prepare_ms, "inference_ms": result.inference_ms, "cached": result.cached,
                "execution_device": result.execution_device}
