"""Score locked files and build the small, static v2 panel asset."""

import json
import math
import os
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from pipeline.contracts_v2 import ATLAS_VERSION, ForecastScore

from .issue import LATE, OUT, digest, validate
from .models import CELL_M, NAMES, W, unpack

SITE = OUT.parent / "dist/atlas/v2/lab"
BENCHMARK = "0c8a25e7cac5ac683f7d736b038de497bdfd5b00e318e44f0d0de4deaa72b093"


def load(label, frozen):
    path = OUT / f"issued/{label}.npy"
    if digest(path) != frozen["predictions"][str(label)]:
        raise ValueError(f"Changed forecasts for {label}")
    p = np.load(path, mmap_mode="r")
    data = OUT / f"{label}.npz"
    history = unpack(data.read_bytes())
    if not np.array_equal(history[:, 1], p[:, 0]) or not np.array_equal(
        history[:, 0], p[:, len(NAMES)]
    ):
        raise ValueError("Misaligned input")
    return history, p


def minimum(history, p):
    growth = history[:, 2] > history[:, 1]
    # Keep probabilities in their stored precision; no floating point subtraction at ties.
    return np.stack(
        [np.where(growth, p[:, i], 1.0).min((1, 2)) for i in range(len(NAMES))], 1
    )


def calibrate(values):
    rank = math.ceil(0.8 * (len(values) + 1))
    if rank > len(values):
        return rank, None
    return rank, np.sort(values, axis=0)[-rank]


def status(threshold, coverage):
    if threshold is None:
        return "insufficient"
    if threshold == 0:
        return "whole"
    if coverage < 0.8:
        return "below"
    return "historical"


def measure(history, p, thresholds):
    target = history[:, 2]
    fresh = history[:, 1] == 0
    count = fresh.sum((1, 2))
    additions = (target > history[:, 1]).any((1, 2))
    updated = (history[:, 1] > history[:, 0]).any((1, 2))
    totals = {
        "updated": int(updated.sum()),
        "episodes": len(p),
        "growthEpisodes": int((count > 0).sum()),
        "withAdditions": int(additions.sum()),
        "scores": {},
        "late": {},
    }
    for i, k in enumerate(NAMES + LATE):
        loss = (p[:, i].astype(float) - target) ** 2
        brier = float(loss.mean((1, 2)).sum())
        if i >= len(NAMES):
            totals["late"][k] = brier
            continue
        threshold = thresholds[i]
        region = p[:, i] >= threshold
        hit = (region | (target == 0)).all((1, 2))
        totals["scores"][k] = {
            "brier": brier,
            "growth": float(((loss * fresh).sum((1, 2)) / np.maximum(count, 1)).sum()),
            "covered": int(hit.sum()),
            "additionCovered": int(hit[additions].sum()),
            "updateCovered": int(hit[updated].sum()),
            "updateCells": int((region[updated] & fresh[updated]).sum()),
            "cells": int((region & fresh).sum()),
            "full": int(region.all((1, 2)).sum()),
        }
    return totals


def aggregate(rows, thresholds):
    n = sum(r["episodes"] for r in rows)
    ng = sum(r["growthEpisodes"] for r in rows)
    additions = sum(r["withAdditions"] for r in rows)
    updated = sum(r["updated"] for r in rows)
    scores = {}
    for i, k in enumerate(NAMES):
        totals = {
            key: sum(r["scores"][k][key] for r in rows) for key in rows[0]["scores"][k]
        }
        coverage = totals["covered"] / n
        scores[k] = {
            "brier": totals["brier"] / n,
            "growth": totals["growth"] / ng if ng else None,
            "threshold": float(thresholds[i]),
            "covered": totals["covered"],
            "coverage": coverage,
            "additionCovered": totals["additionCovered"],
            "additionCoverage": totals["additionCovered"] / additions if additions else None,
            "addedKm2": totals["cells"] / n * (CELL_M / 1000) ** 2,
            "fractionAdded": totals["cells"] / n / (W * W),
            "wholeWindows": totals["full"],
            "status": status(thresholds[i], coverage),
            # Exploratory audit, without changing the calibrated threshold.
            "strata": [
                {
                    "episodes": size,
                    "covered": hits,
                    "coverage": hits / size if size else None,
                    "addedKm2": cells / size * (CELL_M / 1000) ** 2 if size else None,
                }
                for size, hits, cells in [
                    (
                        n - updated,
                        totals["covered"] - totals["updateCovered"],
                        totals["cells"] - totals["updateCells"],
                    ),
                    (updated, totals["updateCovered"], totals["updateCells"]),
                ]
            ],
        }
    late = {k: sum(r["late"][k] for r in rows) / n for k in LATE}
    return {
        "episodes": n,
        "growthEpisodes": ng,
        "withAdditions": sum(r["withAdditions"] for r in rows),
        "scores": scores,
        "late": late,
        "contrast": late["cnn"] - scores["persistence"]["brier"],
    }


def examples(label, history, p, thresholds, gofer):
    meta = np.load(OUT / f"{label}.npz")
    ids = meta["ids"]
    # Two illustrative prefixes per year in the Iberian sector. Earliest ID
    # with >=5 additional cells on day 2, and earliest with no change.
    # Every eligible GOFER record is inspectable.
    if label == "gofer":
        chosen = range(len(ids))
    else:
        keys = meta["keys"]
        lat = (keys // 86400 + 0.5 - 21600) / 240
        lon = (keys % 86400 + 0.5 - 43200) / (240 * np.cos(np.deg2rad(lat)))
        sector = (lat >= 36) & (lat <= 44) & (lon >= -10) & (lon <= 3)
        changes = (history[:, 1] > history[:, 0]).sum((1, 2))
        chosen = []
        for keep in [changes >= 5, changes == 0]:
            ix = np.flatnonzero(sector & keep)
            if len(ix):
                chosen.append(ix[np.argmin(ids[ix])])
    for j in chosen:
        if label == "gofer":
            entry = gofer[str(ids[j])]
            identity = {
                "id": entry["id"],
                "date": entry["start"][:10],
                "name": entry["name"],
            }
        else:
            first = date(label, 1, 1) + timedelta(days=int(meta["start"][j]))
            identity = {
                "id": str(ids[j]),
                "year": label,
                "date": first.isoformat(),
                "key": int(meta["keys"][j]),
                "lat": round(float(lat[j]), 4),
                "lon": round(float(lon[j]), 4),
            }
        yield {
            **identity,
            "masks": ["".join(map(str, row.ravel())) for row in history[j]],
            "maps": {
                k: np.rint(p[j, i].ravel() * 1000).astype(int).tolist()
                for i, k in enumerate(NAMES)
            },
            "regions": {
                k: "".join(map(str, (p[j, i].ravel() >= thresholds[i]).astype(int)))
                for i, k in enumerate(NAMES)
            },
        }


def contract_rows(data):
    for model, score in data["scores"].items():
        for domain in ("common", "growth"):
            row: ForecastScore = {
                "model": model,
                "horizonHours": 24,
                "split": "test",
                "episodes": data[
                    "episodes" if domain == "common" else "growthEpisodes"
                ],
                "domain": domain,
                "brier": score["brier" if domain == "common" else "growth"],
                "coverage": score["coverage"] if domain == "common" else None,
                "nominal": 0.8 if domain == "common" else None,
            }
            yield row


def growth_calibration(frozen):
    # Post-hoc sensitivity analysis only. Restrict the *calibration* population,
    # then apply its single fixed rule to every test episode.
    scores = []
    for year in range(2016, 2019):
        history, probs = load(year, frozen)
        grows = (history[:, 2] > history[:, 1]).any((1, 2))
        scores.append(minimum(history, probs)[grows])
    eligible = np.concatenate(scores)
    rank, cutoffs = calibrate(eligible)
    if cutoffs is None:
        raise ValueError("No growing calibration windows")
    return len(eligible), rank, cutoffs


def main():
    manifest, reports = validate()
    frozen = json.loads((OUT / "issued/manifest.json").read_bytes())
    if (
        frozen["inputs"] != digest(OUT / "inputs.json")
        or frozen["models"] != [r["modelSHA256"] for r in reports]
        or frozen["code"] != digest(Path(__file__).with_name("issue.py"))
    ):
        raise ValueError("Changed inputs or model")
    atlas = Path(os.environ["ATLAS_PUBLIC"]) / "lab"
    if digest(atlas / "benchmark.json") != BENCHMARK:
        raise ValueError("Check CEMS edition")
    cems = json.loads((atlas / "benchmark.json").read_bytes())
    gofer = {
        e["name"]: e
        for e in json.loads((atlas / "gofer/index.json").read_bytes())["records"]
    }
    cal = np.concatenate([minimum(*load(y, frozen)) for y in range(2016, 2019)])
    rank, thresholds = calibrate(cal)
    if thresholds is None:
        raise ValueError("Abstain: insufficient calibration incidents")
    n_growth, rank_growth, cutoffs = growth_calibration(frozen)
    rows, annual, cases = [], {}, []
    sensitivity = []
    audit = {"eligibleCalibration": n_growth, "rank": rank_growth, "annual": {}}
    for label in [*range(2019, 2026), "gofer"]:
        history, p = load(label, frozen)
        stats = measure(history, p, thresholds)
        growth_stats = measure(history, p, cutoffs)
        if label == "gofer":
            audit["gofer"] = aggregate([growth_stats], cutoffs)
        else:
            audit["annual"][str(label)] = aggregate([growth_stats], cutoffs)
            sensitivity.append(growth_stats)
        summary = aggregate([stats], thresholds)
        sample = list(examples(label, history, p, thresholds, gofer))
        if label == "gofer":
            other = {**summary, "examples": sample}
        else:
            rows.append(stats)
            annual[str(label)] = summary
            cases.extend(sample)
        print(label, summary["episodes"], summary["contrast"], flush=True)
    main_test = aggregate(rows, thresholds)
    audit["modis"] = aggregate(sensitivity, cutoffs)
    cases.sort(key=lambda e: e["masks"][0] == e["masks"][1])
    panel = {
        "schema": ATLAS_VERSION,
        "horizonHours": 24,
        "cellM": CELL_M,
        "train": sum(r["episodes"] for r in manifest["years"][:14]),
        "calibration": len(cal),
        "rank": rank,
        "growthSensitivity": {
            "eligibleCalibration": n_growth,
            **{k: audit[k]["scores"] for k in ("modis", "gofer")},
        },
        "modis": {**main_test, "examples": cases},
        "gofer": other,
        "cems": cems["summary"],
        "cemsSHA256": BENCHMARK,
    }
    evidence = {
        "schema": ATLAS_VERSION,
        "inputs": manifest,
        "issued": frozen,
        "calibrationCoverage": dict(zip(NAMES, (cal >= thresholds).mean(0).tolist())),
        "models": reports,
        "annual": annual,
        "growthSensitivity": audit,
        "audit": "Exploratory. Strata ordered by day-two update absent, present. Frozen thresholds. additionCoverage conditions on the outcome and is only a retrospective diagnostic.",
        "pooled": main_test,
        "transfer": {k: v for k, v in other.items() if k != "examples"},
        "sources": [
            {
                "id": "modis",
                "title": "NASA MCD64A1.061",
                "url": "https://doi.org/10.5067/MODIS/MCD64A1.061",
            },
            {
                "id": "globfire",
                "title": "JRC GWIS 2002–2025",
                "url": "https://gwis.jrc.ec.europa.eu/apps/country.profile/downloads",
            },
            {
                "id": "gofer",
                "title": "GOFER-Combined",
                "url": "https://zenodo.org/records/10442843",
                "sha256": manifest["gofer"]["source"],
            },
            {
                "id": "cems",
                "title": "CEMS Rapid Mapping",
                "url": "https://mapping.emergency.copernicus.eu/",
            },
        ],
        "modis": list(contract_rows(main_test)),
        "gofer": list(contract_rows(other)),
        "cemsSHA256": BENCHMARK,
    }
    SITE.mkdir(exist_ok=True, parents=True)
    for file, obj in [("benchmark", panel), ("evidence", evidence)]:
        path = SITE / f"{file}.json"
        path.write_text(json.dumps(obj, allow_nan=False, separators=(",", ":")))
        print(path, path.stat().st_size, digest(path))


if __name__ == "__main__":
    main()
