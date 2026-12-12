"""Materialise and hash forecasts without reading third-frame labels for evaluation."""

import hashlib
import json
from pathlib import Path

import numpy as np

from .models import NAMES, W, issue, load_models

OUT = Path("data/cache/v2/lab")
LATE = ("persistence", "trees", "cnn")


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def validate(folder=OUT):
    manifest = json.loads((folder / "inputs.json").read_bytes())
    expected = ["train"] * 14 + ["calibration"] * 3 + ["test"] * 7
    if [r["split"] for r in manifest["years"]] != expected:
        raise ValueError("Bad periods")
    ids = []
    for year, r in enumerate(manifest["years"], 2002):
        path = folder / f"{year}.npz"
        if year != r["year"] or digest(path) != r["sha256"]:
            raise ValueError(year)
        ids.append(np.load(path)["ids"])
    if len(np.unique(np.concatenate(ids))) != sum(len(i) for i in ids):
        raise ValueError("Reused incident")
    if digest(folder / "gofer.npz") != manifest["gofer"]["sha256"]:
        raise ValueError("GOFER mismatch")
    reports = []
    for name in ["cnn.pt", "tables.npz"]:
        report = json.loads((folder / (name + ".json")).read_bytes())
        if (
            report["inputs"] != [r["sha256"] for r in manifest["years"][:14]]
            or digest(folder / name) != report["modelSHA256"]
            or digest(Path(__file__).with_name("models.py")) != report["sourceSHA256"]
        ):
            raise ValueError("Unverified model")
        reports.append(report)
    return manifest, reports


def main():
    manifest, reports = validate()
    models = load_models(OUT)
    issued = OUT / "issued"
    issued.mkdir(exist_ok=True)
    entries = {}
    for label in [str(r["year"]) for r in manifest["years"][14:]] + ["gofer"]:
        bits = np.load(OUT / f"{label}.npz")["bits"]
        first_two = np.unpackbits(bits, axis=1, count=2 * W * W).reshape(-1, 2, W, W)
        history = np.maximum.accumulate(first_two, axis=1)
        dest = issued / f"{label}.npy"
        output = np.lib.format.open_memmap(
            dest,
            mode="w+",
            dtype="<f4",
            shape=(len(history), len(NAMES) + len(LATE), W, W),
        )
        for i in range(0, len(history), 2048):
            block = history[i : i + 2048]
            timely = issue(block, models)
            delayed = issue(block[:, :1], models, False)
            preds = np.stack(
                [timely[k] for k in NAMES] + [delayed[k] for k in LATE], axis=1
            )
            if not ((preds >= 0) & (preds <= 1)).all():
                raise ValueError("Bad probability")
            output[i : i + len(block)] = preds
        output.flush()
        entries[label] = digest(dest)
        print(label, len(history), entries[label], flush=True)
    (issued / "manifest.json").write_text(
        json.dumps(
            {
                "inputs": digest(OUT / "inputs.json"),
                "models": [r["modelSHA256"] for r in reports],
                "code": digest(Path(__file__)),
                "predictions": entries,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
