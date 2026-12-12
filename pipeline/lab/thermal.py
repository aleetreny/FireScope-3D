"""Geographic and temporal subsets of NASA FIRMS standard annual archives."""

import argparse
import csv
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

from .common import BASE, CACHE, CONTEXT, RAW, SITE, digest, dump, read, request

NAMES = dict(
    HR="Croatia",
    FR="France",
    BA="Bosnia_and_Herzegovina",
    AL="Albania",
    ES="Spain",
    MA="Morocco",
    ME="Montenegro",
    PT="Portugal",
    GB="United_Kingdom",
    US="United_States",
    MK="Macedonia_Former_Yugoslav_Republic_of",
    TN="Tunisia",
    IT="Italy",
    DZ="Algeria",
    GR="Greece",
)
ROOT = "https://firms.modaps.eosdis.nasa.gov/data/country/"


def obtain(task):
    key, times = task
    cc, y, k = key
    filename = f"{k}_{y}_{NAMES[cc]}.csv"
    url = ROOT + f"{k}/{y}/{filename}"
    try:
        path = request(url, RAW / "firms" / filename, 180)
    except Exception:
        print("Unavailable", cc, y, k, flush=True)
        return None, {}
    rows = defaultdict(list)
    with path.open() as stream:
        for r in csv.DictReader(stream):
            if r.get("type", "0") != "0" or r["acq_date"] not in times:
                continue
            x, y0 = float(r["longitude"]), float(r["latitude"])
            for rid, box in times[r["acq_date"]]:
                w, s, e, n = box
                if w <= x <= e and s <= y0 <= n:
                    t = r["acq_time"].zfill(4)
                    tm = r["acq_date"] + "T" + t[:2] + ":" + t[2:] + "Z"
                    rows[rid].append(
                        [tm, x, y0, float(r["frp"]), r["instrument"], r["satellite"], r["confidence"]]
                    )
    return dict(url=url, sha256=digest(path)), rows


def main():
    from datetime import date, timedelta

    parser = argparse.ArgumentParser()
    parser.add_argument("--gofer", action="store_true")
    gofer = parser.parse_args().gofer
    tasks = defaultdict(lambda: defaultdict(list))
    info = {}
    for row in read(SITE / "gofer/index.json")["records"] if gofer else read(BASE / "index.json"):
        rid = row["id"]
        bbox = row["bbox"] if gofer else read(CONTEXT / (rid + ".json"))["bbox"]
        t = date.fromisoformat(row["start"][:10])
        end = date.fromisoformat(row["end"][:10])
        info[rid] = dict(sources=[], thermal=[])
        while t <= end:
            for sensor in ["viirs-snpp", "modis"] + (["viirs-jpss1"] if t.year >= 2018 else []):
                tasks[row["country"], t.year, sensor][t.isoformat()].append((rid, bbox))
            t += timedelta(days=1)
    with ThreadPoolExecutor(4) as pool:
        for task, (source, results) in zip(tasks, pool.map(obtain, tasks.items())):
            for rid in {rid for group in tasks[task].values() for rid, _ in group}:
                if source:
                    info[rid]["sources"].append(source)
                    info[rid]["thermal"].extend(results.get(rid, []))
    for v in info.values():
        v["thermal"].sort()
    print(
        "sources",
        len(tasks),
        "with files",
        sum(len(r["sources"]) >= 2 for r in info.values()),
        "cases",
        sum(bool(r["thermal"]) for r in info.values()),
        "records",
        sum(len(r["thermal"]) for r in info.values()),
    )
    if gofer:
        for rid, obs in info.items():
            dump(SITE / "gofer" / rid / "thermal.json", obs)
    else:
        dump(CACHE / "thermal.json", info)


if __name__ == "__main__":
    main()
