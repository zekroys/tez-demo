"""Export the exact API responses used by the web demo's opening view."""
import argparse
import gzip
import shutil
import sys
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlencode

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "public" / "archive"
OUTPUT = ROOT / "src" / "startup.json"
sys.path.insert(0, str(ROOT / "public" / "engine"))
import bridge
from demo_data.core import FOLLOWUP, POSTHOC, ROLLING, iso, json_text


def startup_responses():
    responses = {}
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        with gzip.open(ASSETS / "core.sqlite3.gz", "rb") as source, (root / "core.sqlite3").open("wb") as target:
            shutil.copyfileobj(source, target)
        shutil.copyfile(ASSETS / "scenarios.json", root / "scenarios.json")
        with closing(bridge.connect(root)) as db:
            def response(path, **params):
                query = urlencode(sorted(params.items())).replace('~', '%7E').replace('%2A', '*')
                key = "/api/" + path + ("?" + query if query else "")
                for blob in bridge.plan(db, path, params):
                    payload = (ASSETS / "blobs" / f"{blob}.bin").read_bytes()
                    db.execute("INSERT OR IGNORE INTO temp.forecast_blob VALUES (?, ?)", (blob, payload))
                result = bridge.dispatch(db, path, params, root)
                responses[key] = result
                return result

            response("catalog")
            response("findings")
            response("ranking", protocol=ROLLING, pollutant="no2", horizon_hours="6")
            scenarios = response("scenarios", category="beats_references")
            opening = next(item["sample"] for item in scenarios["items"] if item["id"] == "beats_references-no2")
            origin = opening["point"]["origin"]["utc"]
            pollutant = opening["experiment"]["pollutant"]
            horizon = str(opening["experiment"]["horizon_hours"])
            selected, = response("experiments", protocol=FOLLOWUP, pollutant=pollutant,
                                 horizon_hours=horizon, role="selected")["items"]
            variants = response("experiments", protocol=POSTHOC, pollutant=pollutant, limit="500")["items"]
            dimensions = ("pollutant", "horizon_hours", "model_family", "training_window", "feature_set")
            experiment = next(item for item in variants if all(item[key] == selected[key] for key in dimensions))
            response("forecast", experiment_id=experiment["id"], origin=origin)
            response("metrics", experiment_id=experiment["id"], scope="pooled")
            for time in (origin, origin[:10] + "T10:00:00Z"):
                hour = bridge.Service(db).time({"origin": time}, "origin")
                response("observations", **{"from": iso(hour - 23), "to": iso(hour + 1)})
    return responses


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    data = (json_text(startup_responses()) + "\n").encode("utf-8")
    if args.check:
        if not OUTPUT.exists() or OUTPUT.read_bytes().replace(b"\r\n", b"\n") != data:
            sys.exit("Startup archive is out of date. Run python export_startup.py.")
    else:
        OUTPUT.write_bytes(data)
    print(f"Startup archive: {len(data):,} bytes")
