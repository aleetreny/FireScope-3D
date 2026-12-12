"""Prepare EASE-Grid 2.0 cells for matched 09–12 UTC NASA L4 granules."""

import json
from collections import defaultdict
from time import sleep

import pyarrow.parquet as pq
from pyproj import Transformer

from .context import CMR, REFS
from .fetch import RAW, ROOT, download
from .records import read

ORIGIN = "https://opendap.earthdata.nasa.gov/collections/C3480440870-NSIDC_CPRD/granules/"
TX = Transformer.from_crs(4326, 6933, always_xy=True)


def grid(x, y):
    east, north = TX.transform(x, y)
    return int((7314540.83 - north) // 9008.05521), int((east + 17367530.44) // 9008.05521)


def prepare():
    rows = pq.read_table(ROOT / "gis/index.parquet", columns=["id", "source", "start", "lon", "lat"])
    keys = {p.stem for p in (ROOT / "context/stac").glob("*.json")}
    by_day = defaultdict(list)
    for r in rows.to_pylist():
        if r["id"] not in keys and r["source"] != "cems":
            continue
        t = r["start"][:10]
        x, y = r["lon"], r["lat"]
        i, j = grid(x, y)
        if 0 <= i < 1624 and 0 <= j < 3856:
            by_day[t].append({"id": r["id"], "row": i, "col": j, "lon": x, "lat": y})
    jobs = []
    for day, points in sorted(
        by_day.items(),
        key=lambda pair: (
            not any(r["id"] in REFS for r in pair[1]),
            not any(r["id"] in keys for r in pair[1]),
            pair[0],
        ),
    ):
        path = RAW / "SPL4SMGP" / (day + ".json")
        if not path.exists():
            sleep(0.25)
        download(
            path,
            CMR,
            {
                "short_name": "SPL4SMGP",
                "version": "008",
                "page_size": 5,
                "temporal": f"{day}T10:00:00Z,{day}T11:00:00Z",
            },
        )
        entries = read(path)["feed"]["entry"]
        if not entries:
            print(day, "missing", flush=True)
            continue
        if len(entries) != 1:
            raise ValueError(day)
        granule = entries[0]
        href = next(l["href"] for l in granule["links"] if l["href"].startswith(ORIGIN))
        jobs.append(
            {
                "time": granule["time_start"],
                "endTime": granule["time_end"],
                "item": granule["id"],
                "granule": href.removeprefix(ORIGIN),
                "points": points,
            }
        )
        if len(jobs) % 25 == 0:
            print(len(jobs), len(by_day), flush=True)
    (ROOT / "soil-jobs.json").write_text(json.dumps(jobs))
    print(len(jobs), len(by_day))


if __name__ == "__main__":
    prepare()
