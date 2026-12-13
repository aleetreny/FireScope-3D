"""Expand the frozen pilot to the entire strict crosswalk. Resume at record boundaries."""

from __future__ import annotations

import argparse
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor

import duckdb

from . import optical
from .overlap import CACHE, crosswalk, sha

ROOT = CACHE.parent / "evidence-v3"
DESIGN = ROOT / "strict.json"
PIN = "992e4600762b2c4669403c8270b2e49e9a95b56c490a9a0ba3c4e3127c8371ae"
PILOT_REPORT = "d5e98ae9f9cc4106d84c7e2fa7d131954484e558239074460f8d0fe72871349a"
COLLECTION = ROOT / "landsat"


def frame():
    with duckdb.connect() as db:
        rows = [
            {"source": r[0], "record": r[1], "year": r[2], "event": r[3], "iou": r[6]}
            for r in crosswalk(db)
            if r[7]
        ]
    raw = (json.dumps(rows, indent=2) + "\n").encode()
    if hashlib.sha256(raw).hexdigest() != PIN:
        raise ValueError("Unexpected strict crosswalk")
    ROOT.mkdir(exist_ok=True, parents=True)
    DESIGN.write_bytes(raw)
    if (
        sha(CACHE / "design.json") != optical.SAMPLE_SHA
        or sha(CACHE / "optical.json") != PILOT_REPORT
    ):
        raise ValueError("Pilot changed")
    pilot = {
        r["record"]
        for r in json.loads((CACHE / "design.json").read_text())
        if r["group"] == "strict"
    }
    assert len(pilot) == 100 and pilot <= {r["record"] for r in rows}
    return rows, pilot


def platforms(year):
    # Use the same spectral family on both sides. Preserve the pilot's 2014+ selection.
    if year <= 2012:
        return ("LT05_", "LE07_")
    if year == 2013:
        return ("LE07_",)
    return ("LC08_", "LC09_")


def key_for(record):
    return hashlib.sha256(record.encode()).hexdigest()[:20]


def run(offline=False, retry=False):
    roster, prior = frame()
    work = {r[0]: r for r in optical.load_geometries(DESIGN)}
    if len(work) != len(roster):
        raise ValueError("Strict geometry join mismatch")
    pilot = json.loads((CACHE / "optical.json").read_text())
    optical.INTERVAL = 0.16
    folder = ROOT / "results"
    folder.mkdir(exist_ok=True)

    def process(r):
        key = r["record"]
        if key in prior:
            return key, pilot[key]
        path = folder / (key_for(key) + ".json")
        if not offline and path.exists():
            result = json.loads(path.read_text())
            if not retry or result["status"] != "request_failed":
                return key, result
        try:
            result = optical.evaluate(
                work[key], offline, root=COLLECTION, platforms=platforms(r["year"])
            )
        except FileNotFoundError:
            raise
        except OSError as exc:
            result = {"status": "request_failed", "failures": [str(exc)]}
        payload = json.dumps(result, sort_keys=True, allow_nan=False)
        if offline:
            if not path.exists() or payload != path.read_text():
                raise ValueError(f"Different offline result for {key}")
        else:
            tmp = path.with_suffix(".tmp")
            tmp.write_text(payload)
            tmp.replace(path)
        return key, result

    # Spread the work by region, date and shared global events throughout the run.
    order = sorted(roster, key=lambda r: key_for(r["record"]))
    out = {}
    # Replay serially to check the parallel rasterisation against an isolated GDAL context.
    with ThreadPoolExecutor(1 if offline else 6) as pool:
        for i, (k, v) in enumerate(pool.map(process, order), 1):
            out[k] = v
            print(i, k, v["status"], flush=True)
    report = json.dumps(out, sort_keys=True, indent=2, allow_nan=False) + "\n"
    if offline:
        if report != (ROOT / "optical.json").read_text():
            raise ValueError("Different offline report")
    else:
        (ROOT / "optical.json").write_text(report)
    print(sha(ROOT / "optical.json"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--retry", action="store_true")
    args = parser.parse_args()
    run(args.offline, args.retry)
