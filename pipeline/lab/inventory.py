"""Capture the full public CEMS Rapid Mapping wildfire index and version clocks."""

from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

from .common import CACHE, RAW, digest, dump, read, request, stamp

SOURCE = "https://rapidmapping.emergency.copernicus.eu/backend/dashboard-api/"
CEMS = RAW / "cems"


def detail(row):
    code = row["code"]
    if not (CEMS / (code + ".json")).exists():
        import time

        time.sleep(0.75)
    path = request(SOURCE + "public-activations/?code=" + code, CEMS / (code + ".json"))
    result = read(path)["results"]
    if len(result) != 1 or result[0]["code"] != code:
        raise ValueError(code)
    return result[0], digest(path)


def extract(group):
    r, sha = group
    for a in r["aois"]:
        for p in a["products"]:
            if p["type"] != "DEL":
                continue
            v = p.get("version") or {}
            images = p.get("images") or []
            dates = [i.get("acquisitionTime") for i in images if i.get("acquisitionTime")]
            link = p.get("downloadPath")
            delivered = v.get("deliveryTime")
            if not (link and dates and delivered and v.get("number")):
                why = "missing clock, file or version"
            elif stamp(max(dates)) > stamp(delivered):
                why = "inverted clock"
            elif v["number"] != 1:
                why = "later version"
            elif len(dates) != len(images):
                why = "partial acquisition timestamps"
            else:
                why = None
            yield dict(
                id=Path(link).stem if link else str(p["id"]),
                code=r["code"],
                name=p.get("aoiName"),
                group=f"{r['code']}-AOI{a['number']:02}",
                countries=r.get("countries"),
                activation=r["activationTime"],
                source=link,
                sha256=sha,
                acquiredStart=min(dates) if dates else None,
                acquiredEnd=max(dates) if dates else None,
                version=v.get("number"),
                delivered=delivered,
                excluded=why,
                inputs=[i.get("uuid") for i in images],
                sensors=sorted(set(i.get("sensorName") or "unknown" for i in images)),
            )


def pairs(items):
    eligible = defaultdict(list)
    for row in items:
        if not row["excluded"]:
            eligible[row["group"]].append(row)
    pairs = []
    for group, records in sorted(eligible.items()):
        for a in sorted(records, key=lambda r: (r["delivered"], r["id"])):
            for horizon, margin in [(6, 2), (12, 3), (24, 6), (48, 6)]:
                candidates = []
                for b in records:
                    gap = lambda t: (stamp(t) - stamp(a["delivered"])).total_seconds() / 3600
                    early = gap(b["acquiredStart"])
                    late = gap(b["acquiredEnd"])
                    if horizon - margin <= early <= late <= horizon + margin:
                        candidates.append((abs(late - horizon), b["id"], late))
                if candidates:
                    _, target, h = min(candidates)
                    pairs.append(
                        dict(
                            group=group,
                            origin=a["id"],
                            target=target,
                            horizon=horizon,
                            gapHours=round(h, 4),
                        )
                    )
    return pairs


def main():
    path = request(SOURCE + "public-activations-info/?limit=400", CEMS / "index.json")
    index = read(path)
    if index["next"] or len(index["results"]) != index["count"]:
        raise ValueError("Index paginated, update snapshot")
    events = [r for r in index["results"] if r["category"] == "Wildfire"]
    with ThreadPoolExecutor(1) as pool:
        groups = list(pool.map(detail, events))
    rows = [r for g in groups for r in extract(g)]
    selection = pairs(rows)
    print(
        len(events),
        len(rows),
        Counter(r["excluded"] for r in rows),
        Counter(p["horizon"] for p in selection),
    )
    CACHE.mkdir(exist_ok=True, parents=True)
    dump(
        CACHE / "inventory.json",
        dict(
            retrieved=datetime.now(timezone.utc).isoformat(),
            source=SOURCE,
            indexSHA256=digest(path),
            activations=len(events),
            records=rows,
            pairs=selection,
        ),
    )


if __name__ == "__main__":
    main()


def delayed(origin, records, hours=6):
    earlier = [
        r
        for r in records
        if not r["excluded"]
        and r["group"] == origin["group"]
        and (stamp(origin["delivered"]) - stamp(r["delivered"])).total_seconds() >= hours * 3600
    ]
    return max(earlier, key=lambda r: (stamp(r["delivered"]), r["id"]), default=None)
