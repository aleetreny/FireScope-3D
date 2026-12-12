"""Summarize archived NASA and CEMS samples without sharing attributes across linked IDs."""

from collections import Counter, defaultdict
from statistics import median

import pyarrow as pa
import pyarrow.parquet as pq

from .fetch import ROOT
from .records import read

GIS = ROOT / "gis"


def summarize():
    out = defaultdict(list)

    def add(key, section, fact, value, source, item, unit=None, time=None, note=None, kind="derived"):
        out[key].append(
            {
                "id": key,
                "section": section,
                "key": fact,
                "value": float(value),
                "source": source,
                "item": item,
                "unit": unit,
                "time": time,
                "uncertainty": note,
                "kind": kind,
            }
        )

    shots = defaultdict(dict)
    retrievals = defaultdict(list)
    monthly = defaultdict(list)
    l4 = {}
    days = {}
    regional = {}
    for path in sorted((ROOT / "context/earth").glob("*.json")):
        r = read(path)
        k, source, item = r["id"], r["product"], r["item"]
        if source == "fwi":
            if item.startswith("fwi-"):
                for key, t, x, y, value in r["observations"]:
                    if key in regional:
                        raise ValueError(f"duplicate FWI day {key}")
                    regional[key] = (t, x, y, value, item)
            else:
                valid = [(t, v) for t, v in r["observations"] if v is not None]
                if valid:
                    days[k] = valid
                    t, v = max(valid, key=lambda p: p[1])
                    add(
                        k,
                        "weather",
                        "fwiMax",
                        v,
                        source,
                        item,
                        time=t,
                        kind="estimated",
                        note="Maximum daily reanalysis over the recorded interval. Not an operational fire observation.",
                    )
        if source == "SPL4SMGP":
            l4[k] = r
        if source == "SPL3SMP_E":
            retrievals[k].extend((v, item, r["time"]) for v in r["observations"])
        if source == "GEDI02_A":
            points = shots[k]
            for beam, shot, x, y, rh in r["samples"]:
                points[shot] = (rh, item, r["time"])
        if source == "VNP64A1":
            for key, d in r.get("summaries", {k: r}).items():
                monthly[key, r["time"][:7]].append((item, d))
    for path in sorted((ROOT / "context/soil").glob("*.json")):
        granule = read(path)
        for r in granule["samples"]:
            k = r["id"]
            if k in l4:
                direct = l4[k]
                if direct["time"] != granule["time"] or any(
                    abs(direct["fields"][key] - value) > 0.000002 for key, value in r["fields"].items()
                ):
                    raise ValueError(f"SMAP direct and subset disagree {k}")
            else:
                l4[k] = dict(r, time=granule["time"], item=granule["item"])
    for k, r in l4.items():
        if not r["fields"]:
            add(
                k,
                "quality",
                "smapL4Valid",
                0,
                "SPL4SMGP",
                r["item"],
                "variables",
                r["time"],
                "No valid SMAP L4 moisture at this cell. Missing values do not mean dry soil.",
            )
        for field, value in r["fields"].items():
            add(
                k,
                "weather",
                field,
                value,
                "SPL4SMGP",
                r["item"],
                "m³/m³",
                r["time"],
                f"SMAP L4 model assimilation, 09–12 UTC. Grid centre {r['km']} km away. Not a direct retrieval.",
                "estimated",
            )
    for path in sorted((ROOT / "context/goes").glob("*.json")):
        d = read(path)
        scans = d["scans"]
        sat = str(d["satellite"])
        note = f"GOES-{sat} scans during the hour preceding the largest mapped GOFER step. Final footprint, mask 10/11/30/31 and DQF 0. Overlaps GOFER inputs."
        add(
            d["id"],
            "quality",
            "goes" + sat + "Scans",
            len(scans),
            "abi",
            path.stem,
            "scans",
            d["hour"],
            note,
        )
        if not any(s["valid"] for s in scans):
            continue
        add(
            d["id"],
            "thermal",
            "goes" + sat + "ActiveScans",
            sum(bool(s["pixels"]) for s in scans),
            "abi",
            path.stem,
            "scans",
            d["hour"],
            note,
        )
        powers = [(p[3], s["time"]) for s in scans for p in s["pixels"] if p[3] is not None]
        if powers:
            v, t = max(powers)
            add(d["id"], "thermal", "goes" + sat + "Peak", v, "abi", path.stem, "MW", t, note)
    for k, series in days.items():
        if k in regional and regional[k][0] == series[0][0] and abs(regional[k][3] - series[0][1]) > 0.01:
            raise ValueError("FWI duplicate subset disagrees")
        if series:
            d = read(ROOT / f"context/earth/{k}-fwi.json")
            if (
                series[0][0]
                == d["params"]["year"][0] + "-" + d["params"]["month"][0] + "-" + d["params"]["day"][0]
            ):
                regional[k] = series[0][0], (d["lon"] + 180) % 360 - 180, d["lat"], series[0][1], d["item"]
    for k, (t, x, y, value, item) in regional.items():
        add(
            k,
            "weather",
            "fwiStart",
            value,
            "fwi",
            item,
            time=t,
            kind="estimated",
            note=f"CEMS reanalysis at {y}, {x} on recorded start day. Fire danger index, not observed behaviour.",
        )
    for k, obs in retrievals.items():
        valid = [(r["moisture"], item, t) for r, item, t in obs if r["moisture"] is not None]
        add(
            k,
            "quality",
            "smapAccepted",
            len(valid),
            "SPL3SMP_E",
            "multiple",
            "retrievals",
            note=f"{len(obs)} nearest AM/PM observations within 10 km. Both low QA bits must be clear.",
        )
        if valid:
            add(
                k,
                "weather",
                "smapMedian",
                round(median(v for v, _, _ in valid), 6),
                "SPL3SMP_E",
                "multiple",
                "m³/m³",
                note="Nearest quality-screened retrievals in available daily files.",
            )
    for k, points in shots.items():
        if points:
            add(
                k,
                "vegetation",
                "rh98Median",
                round(median(r[0] for r in points.values()), 2),
                "GEDI02_A",
                "multiple",
                "m",
                note="Relative height of returned energy in quality-screened shots. Sparse tracks, not wall-to-wall canopy height.",
            )
        add(
            k,
            "quality",
            "gediShots",
            len(points),
            "GEDI02_A",
            "multiple",
            "shots",
            note="Accepted shots inside the footprint after screening. Zero indicates no usable sample.",
        )
    for (key, month), parts in monthly.items():
        n = sum(d["centres"] for _, d in parts)
        item = parts[0][0] if len(parts) == 1 else "multiple"
        valid_count = sum(d.get("landValid", d["centres"]) for _, d in parts)
        add(
            key,
            "quality",
            "viirsCentres",
            n,
            "VNP64A1",
            item,
            "cells",
            note=f"{month}. {valid_count} valid land centres. Zero indicates no usable sample.",
        )
        if not valid_count:
            continue
        total = 0
        for _, d in parts:
            if "days" in d:
                total += sum(d["days"].values())
            else:
                if any(int(q) & 3 != 3 for q in d["qa"]):
                    raise ValueError("reference requires per-cell QA")
                total += sum(d["dates"].values())
        if total > valid_count:
            raise ValueError("invalid VIIRS coverage")
        # A month can contain more than one event. Never sum the same centres over months.
        note = f"{month} VIIRS burn dates among {valid_count} valid footprint cell centres. Full month, not attributed to this event."
        add(key, "behaviour", "viirsBurnCells", total, "VNP64A1", item, "cells", note=note)

    for path in sorted((ROOT / "context/cover").glob("*.json")):
        d = read(path)
        if d.get("status") == 404:
            add(
                path.stem,
                "quality",
                "wcTileMissing",
                1,
                "worldcover",
                path.stem,
                note="No WorldCover v200 raster for this tile (HTTP 404).",
            )
            continue
        n = sum(d["classes"].values())
        note = "ESA WorldCover 2021, native cell centres inside footprint in a 256 × 256 window on the anchor tile. Not land cover at ignition."
        add(path.stem, "quality", "wcValid", n, "worldcover", path.stem, "cells", note=note)
        if n:
            for code, count in sorted(d["classes"].items()):
                add(
                    path.stem,
                    "vegetation",
                    "wcWindow_" + code,
                    round(count / n * 100, 3),
                    "worldcover",
                    path.stem,
                    "%",
                    note=note,
                )
    for path in sorted((ROOT / "context/rtc").glob("*.json")):
        d = read(path)
        if "visits" not in d:
            add(path.stem, "quality", "rtcPair", 0, "rtc", path.stem, "pairs", note=d["reason"])
            continue
        for visit, label in zip(d["visits"], ("Before", "After"), strict=True):
            note = (
                f"Median VV gamma naught, linear scale, {d['common']} matched 10 m samples within a 2 km window. "
                f"{d['platform']} orbit {d['orbit']} {d['direction']}. Moisture and roughness affect backscatter. No damage inferred."
            )
            add(
                path.stem,
                "recovery",
                "rtcVV" + label,
                visit["median"],
                "rtc",
                visit["id"],
                "linear",
                visit["time"],
                note,
            )
        add(path.stem, "quality", "rtcCommon", d["common"], "rtc", path.stem, "samples")
    rows = [row for key in sorted(out) for row in out[key]]
    if not rows:
        raise ValueError("empty Earth sample")
    table = pa.Table.from_pylist(rows)
    pq.write_table(table, GIS / "earth.parquet", compression="zstd")
    print(Counter(r["key"] for r in rows))
    print(
        {
            key: len({r["id"] for r in rows if r["source"] == key})
            for key in sorted({r["source"] for r in rows})
        }
    )


def lookup():
    result = defaultdict(list)
    if (GIS / "earth.parquet").exists():
        for r in pq.read_table(GIS / "earth.parquet").to_pylist():
            result[r["id"]].append(r)
    return result


def attach(b, measurements):
    for r in measurements:
        b.add(
            r["section"],
            r["key"],
            r["value"],
            r["unit"],
            r["source"],
            r["kind"],
            r["uncertainty"],
            r["time"],
        )


if __name__ == "__main__":
    summarize()
