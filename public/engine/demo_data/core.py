"""Common time, serialization, database, and experiment contract."""

import json
import math
import sqlite3
import zlib
from array import array
from datetime import datetime, timedelta, timezone
from pathlib import Path
from sys import byteorder
from zoneinfo import ZoneInfo
from io import BytesIO

HOME = Path(__file__).resolve().parents[1]
DATABASE = HOME / "data" / "demo_v1.sqlite3"
POSTHOC_DATABASE = HOME / "data" / "demo_posthoc_v1.sqlite3"
SCHEMA_VERSION = 1
UTC = timezone.utc
EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
POLLUTANTS = ("no2", "o3", "pm10", "pm25")
HORIZONS = (1, 6, 24)
ROLLING = "rolling-ssr-matrix-12.4"
FOLLOWUP = "locked-m1-followup-8"
POSTHOC = "posthoc-m1-transfer-2023-2025-v1"
LEGACY = "historical-independent-4.7"
OBSERVATIONS = "madrid-casa-de-campo-era5"
ELIGIBLE, FEATURES, IN_PERIOD, HISTORICAL_ELIGIBLE = 1, 2, 4, 8
PROTOCOLS = {
    ROLLING: {"source_version": "Görev 12.4", "years": [2019, 2022], "split": "rolling",
              "target_boundary": "same_utc_year", "retrospective": True},
    FOLLOWUP: {"source_version": "Görev 7–8", "years": [2023, 2025], "split": "followup",
              "target_boundary": "same_evaluation_period", "retrospective": True,
              "fit_end_utc": "2022-12-31T23:00:00Z", "source_feature_set": "M1"},
    POSTHOC: {"source_version": "108 tarifli keşifsel aktarım", "years": [2023, 2025], "split": "posthoc",
              "target_boundary": "same_evaluation_period", "retrospective": True,
              "fit_end_utc": "2022-12-31T23:00:00Z", "source_feature_set": "M1"},
    LEGACY: {"source_version": "Görev 4.7 / task-3.0-v1", "years": [2023, 2025],
             "split": "historical_test", "target_boundary": "same_evaluation_period",
             "retrospective": True},
    OBSERVATIONS: {"source_version": "2004–2025 UTC observation and ERA5 archive",
                   "years": [2004, 2025], "split": "observations", "retrospective": True},
}
AIR_UNIT = "µg/m³"
UNITS = {
    **dict.fromkeys(POLLUTANTS, AIR_UNIT),
    **dict.fromkeys(("mae", "rmse", "bias", "gain_mae", "delta_mae", "attribution"), AIR_UNIT),
    "mse": "(µg/m³)²", "r2": "1", "skill": "1", "p_value": "1", "coverage": "1",
    "relative_mae_gain": "%", "temperature_c": "°C", "dewpoint_c": "°C",
    "relative_humidity_pct": "%", "wind_speed_ms": "m/s", "wind_direction_deg_from": "°",
    "wind_u_ms": "m/s", "wind_v_ms": "m/s", "surface_pressure_hpa": "hPa",
    "total_precipitation_mm": "mm", "ssr_J_m2_hour": "J/m²", "ssr_W_m2_hour_mean": "W/m²",
    "era5_grid_latitude": "°", "era5_grid_longitude": "°",
}
WEATHER = ("temperature_c", "dewpoint_c", "relative_humidity_pct", "wind_speed_ms",
           "wind_direction_deg_from", "wind_u_ms", "wind_v_ms", "surface_pressure_hpa",
           "total_precipitation_mm")


class QueryError(ValueError):
    def __init__(self, code, message, status=400, **details):
        super().__init__(message)
        self.code, self.status, self.details = code, status, details


def require(condition, message):
    if not condition:
        raise ValueError(message)


def json_text(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def to_hour(value):
    require(value.tzinfo is not None and value.utcoffset() is not None, "Timezone required")
    seconds = (value.astimezone(UTC) - EPOCH).total_seconds()
    require(seconds % 3600 == 0, f"Not an exact UTC hour: {value}")
    return int(seconds // 3600)


def archive_hour(value):
    dt = datetime.fromisoformat(value)
    return to_hour(dt if dt.tzinfo else dt.replace(tzinfo=UTC))


def hour_utc(hour):
    return EPOCH + timedelta(hours=hour)


def iso(hour):
    return hour_utc(hour).isoformat().replace("+00:00", "Z")


def year_start(year):
    return to_hour(datetime(year, 1, 1, tzinfo=UTC))


def parse_hour(value, zone, madrid, fold=None):
    if not value:
        raise QueryError("invalid_time", "An origin or range endpoint is required.")
    try:
        dt = datetime.fromisoformat(value)
    except ValueError as exc:
        raise QueryError("invalid_time", "Use an ISO 8601 date and time.") from exc
    if zone not in ("UTC", "Europe/Madrid"):
        raise QueryError("invalid_timezone", "Use UTC or Europe/Madrid.")
    if not 2003 <= dt.year <= 2026:
        raise QueryError("outside_archive", "Available archive years are 2004–2025.", 404)
    if zone == "UTC":
        if fold is not None:
            raise QueryError("invalid_fold", "fold is only for ambiguous Madrid wall times.")
        dt = dt if dt.tzinfo else dt.replace(tzinfo=UTC)
    else:
        if dt.tzinfo is not None:
            raise QueryError("invalid_time", "Madrid wall time must be supplied without an offset.")
        candidates = {}
        for side in (0, 1):
            aware = dt.replace(tzinfo=madrid, fold=side)
            utc = aware.astimezone(UTC)
            if utc.astimezone(madrid).replace(tzinfo=None) == dt:
                candidates[side] = utc
        if not candidates:
            raise QueryError("nonexistent_local_time", "This Madrid hour does not exist.")
        if len(set(candidates.values())) == 2 and fold is None:
            raise QueryError("ambiguous_local_time", "Specify fold=0 (first) or fold=1 (second).")
        if fold is not None and (fold not in candidates or len(set(candidates.values())) != 2):
            raise QueryError("invalid_fold", "Use fold=0 or fold=1 on a repeated Madrid hour.")
        dt = candidates[fold] if fold is not None else next(iter(candidates.values()))
    try:
        return to_hour(dt)
    except (ValueError, OverflowError) as exc:
        raise QueryError("invalid_time", "Time must resolve to an exact UTC hour.") from exc


def load_madrid(transitions):
    # Use the exact TZif bound to the package, even on machines without system tzdata.
    return ZoneInfo.from_file(BytesIO(zlib.decompress(transitions)), key="Europe/Madrid")


def predictions_from_blob(blob):
    values = array("d")
    values.frombytes(zlib.decompress(blob))
    if byteorder != "little":
        values.byteswap()
    return values


def finite(value):
    return value if value is not None and math.isfinite(value) else None


def open_readonly(path=DATABASE):
    connection = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA query_only=ON")
    if connection.execute("PRAGMA user_version").fetchone()[0] != SCHEMA_VERSION:
        connection.close()
        raise RuntimeError("Unsupported demo package schema. Rebuild with the matching code.")
    return connection
