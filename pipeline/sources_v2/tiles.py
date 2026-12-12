"""Select all VIIRS monthly tiles intersecting the research archive. One job per granule."""

import gzip
import math
import re
from collections import defaultdict
from datetime import date, timedelta

import orjson as js
import pyarrow.parquet as pq
import shapely as sh

from .context import CMR
from .fetch import RAW, ROOT, download
from .records import read


def months(start, end):
    t = start.replace(day=1)
    while t <= end:
        yield t
        t = (t + timedelta(days=32)).replace(day=1)


def regions():
    for layer in ["atlas", "cems", "effis"]:
        if layer == "effis":
            wanted = [p.stem for p in (ROOT / "context/stac").glob("effis-*.json")]
            rows = pq.read_table(ROOT / f"gis/{layer}.parquet", filters=[("id", "in", wanted)]).to_pylist()
        else:
            rows = pq.read_table(ROOT / f"gis/{layer}.parquet").to_pylist()
        for r in rows:
            if r["source"] not in ("pt", "medeu", "gofer", "effis", "cems", "emsr837", "larouco"):
                continue
            if r["id"] in ("ourense", "pt-081", "effis-281119") or not r["geometry"]:
                continue
            geom = sh.from_wkb(r["geometry"])
            if geom.is_empty or not geom.area:
                continue
            yield r, geom


def build():
    wanted = defaultdict(lambda: defaultdict(list))
    for r, g in regions():
        w, s, e, n = g.bounds
        xx = [x * math.cos(math.radians(y)) for x in (w, e) for y in (s, n)]
        for h in range(math.floor((min(xx) + 180) / 10), math.floor((max(xx) + 180) / 10) + 1):
            for v in range(math.floor((90 - n) / 10), math.floor((90 - s) / 10) + 1):
                for t in months(*[date.fromisoformat(r[k][:10]) for k in ("start", "end")]):
                    wanted[t][f"h{h:02}v{v:02}"].append(r["id"])
    jobs = []
    for t, tiles in sorted(wanted.items()):
        path = RAW / "viirs-months" / f"{t}.json"
        download(
            path,
            CMR,
            {
                "short_name": "VNP64A1",
                "version": "002",
                "page_size": 1000,
                "temporal": f"{t}T00:00:00Z,{t}T23:59:59Z",
            },
        )
        granules = read(path)["feed"]["entry"]
        if len(granules) >= 1000:
            raise ValueError("truncated month")
        for granule in granules:
            if granule["time_start"][:7] != str(t)[:7]:
                continue
            tile = re.search(r"h\d\dv\d\d", granule["title"]).group()
            if tile not in tiles:
                continue
            url = next(
                u["href"]
                for u in granule["links"]
                if u["href"].startswith("https://data.") and u["href"].endswith(".hdf")
            )
            jobs.append(
                {
                    "id": "monthly",
                    "product": "VNP64A1",
                    "item": "tile-" + granule["id"],
                    "title": granule["title"],
                    "url": url,
                    "time": granule["time_start"],
                    "targets": tiles[tile],
                }
            )
        print(t, len(tiles), len(jobs), flush=True)
    (ROOT / "tiles.json").write_bytes(js.dumps(jobs))
    locations = {r["id"]: r["geometry"].hex() for r, g in regions()}
    (ROOT / "tile-locations.json.gz").write_bytes(
        gzip.compress(js.dumps(locations), compresslevel=1, mtime=0)
    )


if __name__ == "__main__":
    build()
