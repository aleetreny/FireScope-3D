"""Compare decoded browser values with every annual GIS row, independent of web order."""

import json
import os
from collections import Counter
from pathlib import Path

import duckdb
import numpy as np


def verify():
    out = Path(os.getenv("QA_OUT", "data/cache/consolidacion/current"))
    gis = Path(os.getenv("ATLAS_GIS", "data/cache/v2/gis"))
    counts = Counter()
    for year in range(2002, 2026):
        facts = np.fromfile(out / f"{year}.facts", dtype="<u4").reshape(-1, 9)
        ordered = facts[np.argsort(facts[:, 0])]
        source = duckdb.sql(f"""
            SELECT id, start - DATE '{year}-01-01' AS first_day,
                   "end" - DATE '{year}-01-01' AS last_day,
                   ha, cells, dates, conflicts, thermal, detections
            FROM '{gis}/globfire-{year}.parquet' ORDER BY id
        """).fetchnumpy()
        if len(ordered) != len(source["id"]) or not np.all(
            ordered[1:, 0] > ordered[:-1, 0]
        ):
            raise ValueError(f"Duplicate or missing ID in {year}")
        for j, (key, series) in enumerate(source.items()):
            unequal = np.flatnonzero(ordered[:, j] != series)
            if len(unequal):
                i = unequal[0]
                raise ValueError((year, key, len(unequal), ordered[i], series[i]))
        counts.update(
            events=len(facts),
            cells=int(facts[:, 4].sum()),
            sequences=int((facts[:, 5] > 1).sum()),
            detections=int(facts[:, 8].sum()),
        )
    (out / "global.json").write_text(json.dumps(counts))
    print(counts)


if __name__ == "__main__":
    verify()
