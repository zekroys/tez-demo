"""Descriptive performance computed from archived eligible forecasts."""

import math
from collections import defaultdict

from .core import ELIGIBLE, PROTOCOLS, finite, hour_utc, year_start

SEASONS = ("DJF", "MAM", "JJA", "SON")


def scores(pairs):
    if not pairs:
        return dict(n=0, mae=None, mse=None, rmse=None, r2=None, bias=None)
    n = len(pairs)
    errors = [prediction - actual for actual, prediction in pairs]
    mean = math.fsum(actual for actual, _ in pairs) / n
    total = math.fsum((actual - mean) ** 2 for actual, _ in pairs)
    squared = math.fsum(error ** 2 for error in errors)
    return dict(n=n, mae=math.fsum(map(abs, errors)) / n, mse=squared / n,
                rmse=math.sqrt(squared / n), r2=1 - squared / total if total else None,
                bias=math.fsum(errors) / n)


def eligible_targets(service, experiment):
    first, last = PROTOCOLS[experiment["protocol"]]["years"]
    start, end = year_start(first), year_start(last + 1)
    horizon = experiment["horizon_hours"]
    pollutant = experiment["pollutant"]
    actuals = dict(service.db.execute(f"""
        SELECT hour,{pollutant} FROM observation WHERE hour>=? AND hour<? AND {pollutant} IS NOT NULL
    """, (start, end)))
    pairs, sources = {}, set()
    for segment, flags, predictions in service.segment_rows(experiment["id"], start, end).values():
        sources.add(segment["source_id"])
        for index, flag in enumerate(flags):
            if flag & ELIGIBLE:
                target = segment["start_hour"] + index + horizon
                actual, prediction = actuals.get(target), finite(predictions[index])
                if actual is not None and prediction is not None:
                    pairs[target] = actual, prediction
    sources.add(service.meta("observation_sources")["observation"])
    return pairs, sources


def grouped(service, experiment, scope, timezone):
    pairs, sources = eligible_targets(service, experiment)
    groups = defaultdict(list)
    for target, pair in pairs.items():
        stamp = hour_utc(target - experiment["horizon_hours"])
        if timezone == "madrid":
            stamp = stamp.astimezone(service.madrid)
        period = str(stamp.hour) if scope == "hour" else SEASONS[(stamp.month % 12) // 3]
        groups[period].append(pair)
    periods = map(str, range(24)) if scope == "hour" else SEASONS
    return ([{"period": period, "role": "prediction", **scores(groups[period])} for period in periods], sources)


def matched_horizons(service, experiments):
    series, sources = [], set()
    for experiment in experiments:
        pairs, source_ids = eligible_targets(service, experiment)
        series.append((experiment, pairs))
        sources.update(source_ids)
    shared = set.intersection(*(set(pairs) for _, pairs in series)) if len(series) >= 2 else set()
    targets = sorted(shared)
    return ([{"experiment": item, "period": str(item["horizon_hours"]), "available_n": len(pairs),
              **scores([pairs[target] for target in targets])} for item, pairs in series], len(targets), sources)
