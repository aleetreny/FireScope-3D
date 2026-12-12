"""Freeze validation and test probabilities before verification. Refuse overwrites."""

import numpy as np
from threadpoolctl import threadpool_limits

from .common import dump, read
from .models import GRID, PRED, fingerprint, issue_forecast, partition, training


def main():
    inventory = read(GRID / "inventory.json")
    PRED.mkdir(exist_ok=True, parents=True)
    rows = []
    for h in (12, 24):
        records, pairs = partition(inventory, h)
        models, train = training(pairs, records)
        rows.extend(train)
        for p in pairs:
            if p["split"] == "train":
                continue
            arrays = issue_forecast(records[p["origin"]], records.get(p["prior"]), models)
            if arrays is None:
                rows.append(dict(p, status="empty origin"))
                continue
            name = f"{p['origin']}_{h}.npz"
            path = PRED / name
            sig = fingerprint(arrays)
            if path.exists():
                with np.load(path) as prior:
                    if sig != fingerprint(prior):
                        raise ValueError("Predictions changed for " + name)
            else:
                np.savez_compressed(path, **arrays)
            rows.append(dict(p, status="issued", file=name, sha256=sig))
        print(h, len(train), len(pairs) - len(train), flush=True)
    path = PRED / "manifest.json"
    if path.exists() and read(path) != rows:
        raise ValueError("Frozen inventory changed")
    dump(path, rows)


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        main()
