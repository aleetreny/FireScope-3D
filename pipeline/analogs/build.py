"""Build independent, lazy-loaded comparison pools from the static Atlas."""

import argparse
import gzip
import hashlib
import itertools
import json
import math
from datetime import datetime
from pathlib import Path

from pipeline.contracts_v2 import ATLAS_VERSION

OUT = Path("data/cache/v2/analogs")
CACHE = Path("data/cache/analog-world")


def read(path):
    blob = path.read_bytes()
    return json.loads(gzip.decompress(blob) if blob.startswith(b"\x1f\x8b") else blob)


def hours(start, end):
    return round((datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds() / 3600, 5)


def base(row):
    return {k: row[k] for k in ("id", "name", "country", "start", "end", "lat", "lon", "ha", "source")}


def studies(atlas):
    for row in read(atlas / "euro-atlas/index.json"):
        data = read(atlas / "lab" / row["id"] / "analysis.json")["steps"]
        first = data[0]
        yield dict(
            **base(row),
            curve=series(data),
            slope=first.get("meanSlopeDeg"),
            elevation=first.get("meanElevationM"),
            wind=first.get("windKmh"),
            temp=first.get("tempC"),
            rh=first.get("rhPct"),
            trees=(first.get("coverPct") or {}).get("Trees"),
            dated=(row["knownPct"] / 100 if row.get("knownPct") is not None else None),
        )
    for row in read(atlas / "lab/gofer/index.json")["records"]:
        folder = atlas / "lab/gofer" / row["id"]
        data = read(folder / "steps.json")
        weather = {}
        if row.get("weather"):
            obs = read(folder / "weather.json")
            hour = math.floor(hours(obs["start"], data[0]["time"]))
            if 0 <= hour < len(obs["rows"]):
                weather = dict(zip(obs["fields"], obs["rows"][hour], strict=True))
        yield dict(
            **base(row),
            curve=series(data),
            wind=weather.get("wind_speed_10m"),
            temp=weather.get("temperature_2m"),
            rh=weather.get("relative_humidity_2m"),
        )


def series(data):
    return [
        [hours(data[0]["time"], step["time"]), step["ha"]] for step in data if step["ha"] is not None
    ]


def regional(atlas):
    for row in read(atlas / "spain-atlas/index.json"):
        if not row["id"].startswith("es-effis-"):
            yield base(row)


def effis(atlas):
    profiles = {}
    batch = None
    for key, cc, town, province, first, last, ha, lon, lat, *_, shard in read(
        atlas / "effis/index.json"
    ):
        if shard != batch:
            batch = shard
            profiles = read(atlas / f"effis-profiles/{batch}.json")
        profile = profiles[key]
        cover = profile["cover"]
        forest = (
            sum(cover[:3]) if cover and all(v is not None and 0 <= v <= 100 for v in cover[:3]) else None
        )
        area = profile["areaHa"]
        perim = profile["perimeterM"]
        natura = profile["naturaPct"]
        yield {
            "id": "effis-" + str(key),
            "name": town if town != "N.A." else province,
            "country": cc,
            "start": first,
            "end": last,
            "ha": ha or None,
            "lon": lon,
            "lat": lat,
            "forest": forest if forest is not None and forest <= 100 else None,
            "natura": natura if natura is not None and 0 <= natura <= 100 else None,
            "compact": round(4 * math.pi * area * 10000 / perim**2, 5) if area and perim else None,
        }


def world(atlas):
    annual = []
    rows = []
    for item in read(atlas / "global-atlas/index.json")["years"]:
        year = item["year"]
        meta = read(CACHE / f"{year}.json")
        data = read(CACHE / f"{year}.json.gz")
        if meta["total"] != item["count"] or meta["sample"] != len(data) or meta["year"] != year:
            raise ValueError(year)
        paths = [atlas / name / f"{year}.bin" for name in ("points", "countries", "days")]
        paths.extend([atlas / f"global-atlas/{year}.json", atlas / "geography/countries.json"])
        if [hashlib.sha256(p.read_bytes()).hexdigest() for p in paths] != meta["sha256"]:
            raise ValueError(f"stale sample {year}")
        del meta["seconds"]
        annual.append(meta)
        rows.extend(data)
    return rows, annual


def build(root, out=OUT):
    atlas = root / "frontend/public/atlas"
    out.mkdir(parents=True, exist_ok=True)
    sample, annual = world(atlas)
    info = {}
    for pool, data in (
        ("studies", list(studies(atlas))),
        ("regional", list(regional(atlas))),
        ("effis", list(effis(atlas))),
        ("world", sample),
    ):
        if len({(r["id"], r.get("year")) for r in data}) != len(data):
            raise ValueError(pool + " duplicate IDs")
        for row in data:
            if row["ha"] is not None and row["ha"] <= 0:
                row["ha"] = None
            curve = row.get("curve", [])
            if any(a[0] > b[0] for a, b in itertools.pairwise(curve)):
                raise ValueError(row["id"] + " non-chronological observations")
        blob = gzip.compress(
            json.dumps(data, allow_nan=False, separators=(",", ":"), ensure_ascii=False).encode(),
            compresslevel=6,
            mtime=0,
        )
        (out / f"{pool}.json.gz").write_bytes(blob)
        info[pool] = {
            "records": len(data),
            "bytes": len(blob),
            "sha256": hashlib.sha256(blob).hexdigest(),
        }
        print(pool, info[pool])
    (out / "index.json").write_text(
        json.dumps({"schema": ATLAS_VERSION, "pools": info, "annual": annual}, indent=2)
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    build(parser.parse_args().root)
