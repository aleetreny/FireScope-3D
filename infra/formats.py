"""Build interoperable derivatives without replacing any source bytes."""

import gzip
import math
from collections import defaultdict
from pathlib import Path

import mapbox_vector_tile as mvt
import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import rasterio
import shapely
from PIL import Image
from pmtiles.reader import MemorySource, Reader
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import write
from rasterio.transform import from_bounds

from sdk.fireline_atlas import canonical, read_json


def catalogue(root):
    rows = []
    counts = []
    for name in ("euro-atlas", "spain-atlas", "lab/gofer"):
        index = f"atlas/{name}/index.json"
        entries = read_json((root / index).read_bytes())
        if name == "lab/gofer":
            entries = entries["records"]
        if not entries or len({e["id"] for e in entries}) != len(entries):
            raise ValueError(index)
        for e in entries:
            case_path = f"atlas/{name}/" + (
                e["id"] + "/steps.json" if name == "lab/gofer" else e["file"]
            )
            if name == "spain-atlas" and e["steps"] == 0 and not e["file"]:
                case_path = None
            if case_path and not (root / case_path).is_file():
                raise FileNotFoundError(case_path)
            row = {
                k: e.get(k)
                for k in (
                    "id",
                    "name",
                    "country",
                    "source",
                    "url",
                    "credit",
                    "license",
                    "lon",
                    "lat",
                    "start",
                    "end",
                    "ha",
                    "steps",
                    "quality",
                    "notes",
                )
            }
            rows.append(dict(row, collection=name, path=case_path))
        counts.append(
            {
                "index": index,
                "records": len(entries),
                "first": min(e["start"][:10] for e in entries),
                "last": max(e["end"][:10] for e in entries),
                "multipleSteps": sum(e["steps"] > 1 for e in entries),
                "locations": len(entries),
                "pointOnly": sum(e["steps"] == 0 for e in entries),
            }
        )
    return rows, counts


def geoparquet(rows, dest):
    lon, lat = [[r[k] for r in rows] for k in ("lon", "lat")]
    if not all(-180 < x < 180 and -85 < y < 85 for x, y in zip(lon, lat)):
        raise ValueError("Point outside the Web Mercator tile grid")
    table = pa.Table.from_pylist(rows)
    geom = shapely.to_wkb(shapely.points(lon, lat), byte_order=1)
    table = table.append_column("geometry", pa.array(geom, type=pa.binary()))
    meta = {
        "version": "1.1.0",
        "primary_column": "geometry",
        "columns": {
            "geometry": {
                "encoding": "WKB",
                "geometry_types": ["Point"],
                "bbox": [min(lon), min(lat), max(lon), max(lat)],
            }
        },
    }
    table = table.replace_schema_metadata({b"geo": canonical(meta)})
    pq.write_table(table, dest, compression="zstd", row_group_size=1024)
    if not pq.read_table(dest).equals(table, check_metadata=True):
        raise ValueError("Lossy GeoParquet round trip")


def tiles(rows, dest):
    # One feature per source record per zoom, including overlapping catalogues.
    groups = defaultdict(list)
    for i, r in enumerate(rows):
        x = (r["lon"] + 180) / 360
        y = (1 - math.asinh(math.tan(math.radians(r["lat"]))) / math.pi) / 2
        for z in range(8):
            tx, ty = x * 2**z, y * 2**z
            tile = zxy_to_tileid(z, int(tx), int(ty))
            xy = [round((v - int(v)) * 4096) for v in (tx, ty)]
            groups[tile].append(
                {
                    "id": i + 1,
                    "geometry": {"type": "Point", "coordinates": xy},
                    "properties": {
                        k: r[k] for k in ("id", "collection", "ha", "start")
                    },
                }
            )
    with write(dest) as w:
        for key in sorted(groups):
            buf = mvt.encode(
                {"name": "cases", "features": groups[key]},
                default_options={"y_coord_down": True},
            )
            w.write_tile(key, gzip.compress(buf, compresslevel=6, mtime=0))
        w.finalize(
            {"tile_type": TileType.MVT, "tile_compression": Compression.GZIP},
            {
                "name": "Fireline Atlas case locations",
                "attribution": "See coverage.json and credits/",
                "vector_layers": [
                    {
                        "id": "cases",
                        "minzoom": 0,
                        "maxzoom": 7,
                        "fields": {
                            "id": "String",
                            "collection": "String",
                            "ha": "Number",
                            "start": "String",
                        },
                    }
                ],
            },
        )
    reader = Reader(MemorySource(dest.read_bytes()))
    decoded = mvt.decode(gzip.decompress(reader.get(0, 0, 0)))["cases"]["features"]
    if [d["properties"]["id"] for d in decoded] != [r["id"] for r in rows]:
        raise ValueError("PMTiles case mismatch")


def arrival(root, dest):
    rel = "incidents/larouco-2025-08"
    p = read_json((root / rel / "incident.json").read_bytes())["progression"]
    if (
        p["unit"] != "min"
        or p["never"] != 65535
        or not p["encoding"].startswith("R*256+G")
    ):
        raise ValueError("Unknown arrival encoding")
    w, h = p["width"], p["height"]
    image = np.array(Image.open(root / rel / p["image"]), dtype=np.uint16)
    minutes = image[:, :, 0] * 256 + image[:, :, 1]
    if minutes.shape != (h, w):
        raise ValueError("Arrival grid mismatch")
    with rasterio.open(
        dest,
        "w",
        driver="COG",
        crs="EPSG:4326",
        width=w,
        height=h,
        count=1,
        dtype="uint16",
        transform=from_bounds(*p["bbox"], w, h),
        nodata=p["never"],
        compress="DEFLATE",
        blocksize=256,
        overview_resampling="NEAREST",
    ) as ds:
        ds.write(minutes, 1)
        ds.update_tags(
            origin_utc=p["t0"],
            unit=p["unit"],
            method=p["method"],
            source=rel + "/" + p["image"],
        )
    with rasterio.open(dest) as ds:
        if (
            ds.tags(ns="IMAGE_STRUCTURE").get("LAYOUT") != "COG"
            or not ds.overviews(1)
            or ds.crs.to_epsg() != 4326
            or not np.array_equal(ds.read(1), minutes)
        ):
            raise ValueError("Invalid COG")
    y, x = np.argwhere(minutes != p["never"])[len(minutes[minutes != p["never"]]) // 2]
    return {
        "x": int(x),
        "y": int(y),
        "minutes": int(minutes[y, x]),
        "origin": p["t0"],
        "width": w,
        "height": h,
        "nodata": p["never"],
        "source": rel + "/" + p["image"],
        "method": p["method"],
    }


def derive(root: Path):
    rows, counts = catalogue(root)
    glob = read_json((root / "atlas/global-atlas/index.json").read_bytes())["years"]
    for item in glob:
        for group in ("points", "days", "signals", "shapes", "countries"):
            path = root / f"atlas/{group}/{item['year']}.bin"
            if not path.is_file():
                raise FileNotFoundError(path)
    effis = read_json((root / "atlas/effis/index.json").read_bytes())
    incidents = read_json((root / "incidents/index.json").read_bytes())["incidents"]
    lab = read_json((root / "atlas/lab/index.json").read_bytes())
    days = read_json((root / "atlas/days/index.json").read_bytes())["coverage"]
    total = sum(e["count"] for e in glob)
    if days["events"] != total:
        raise ValueError("GlobFire register and chronicle diverge")
    counts.extend(
        [
            {
                "index": "atlas/global-atlas/index.json",
                "records": total,
                "first": min(e["year"] for e in glob),
                "last": max(e["year"] for e in glob),
                "anyDatedCell": days["anyDate"],
                "thermalEvents": days["thermalEvents"],
            },
            {
                "index": "atlas/effis/index.json",
                "records": len(effis),
                "first": min(e[4] for e in effis),
                "last": max(e[5] for e in effis),
                "areaUnavailable": sum(e[6] == 0 for e in effis),
            },
            {"index": "incidents/index.json", "records": len(incidents)},
            {
                "index": "atlas/lab/index.json",
                "records": len(lab),
                "available": {
                    k: sum(e.get(k) is True for e in lab.values())
                    for k in sorted(set().union(*lab.values()))
                },
            },
        ]
    )
    research = root / "atlas/v2"
    if research.exists():

        def v2(name):
            return read_json((research / name).read_bytes())

        registry = v2("dossier/source-index.json")
        observations = v2("dossier/coverage.json")
        sampled = read_json((root / "atlas/case-evidence/terrain.json").read_bytes())
        extra = v2("expanded/index.json")
        areas = v2("two-clocks/index.json")["areas"]
        trials = v2("lab/benchmark.json")
        relief = v2("relief/index.json")
        vision = v2("vision/evaluation.json")
        if sum(s["count"] for s in extra["sources"]) != extra["total"]:
            raise ValueError("Incomplete source inventory")
        counts.extend(
            [
                {
                    "index": "atlas/v2/dossier/source-index.json",
                    "records": sum(registry["recordsBySource"].values()),
                    "aliases": registry["aliases"],
                    "recordsBySource": registry["recordsBySource"],
                    "sections": registry["sections"],
                    "measuredRecords": observations["measurementCoverage"],
                    "measurementIndex": "atlas/v2/dossier/coverage.json",
                    "effisTerrainSamples": len(sampled),
                },
                {
                    "index": "atlas/v2/expanded/index.json",
                    "records": extra["total"],
                    "positioned": extra["positioned"],
                    "withGeometry": extra["withGeometry"],
                    "sources": [
                        {
                            k: s[k]
                            for k in (
                                "id",
                                "count",
                                "yearMin",
                                "yearMax",
                                "positioned",
                                "withGeometry",
                                "url",
                                "license",
                            )
                        }
                        for s in extra["sources"]
                    ],
                },
                {
                    "index": "atlas/v2/two-clocks/index.json",
                    "areas": len(areas),
                    "maps": sum(len(a["products"]) for a in areas),
                    "comparisons": sum(
                        bool(p["previous"]) for a in areas for p in a["products"]
                    ),
                },
                {
                    "index": "atlas/v2/lab/benchmark.json",
                    "train": trials["train"],
                    "calibration": trials["calibration"],
                    "test": trials["modis"]["episodes"],
                    "testWithAdditions": trials["modis"]["withAdditions"],
                    "retrospective": True,
                },
                {
                    "index": "atlas/v2/relief/index.json",
                    "tiles": len(relief["tiles"]),
                    "targetFrames": len(relief["targets"]),
                    "attribution": relief["credit"],
                },
                {
                    "index": "atlas/v2/vision/evaluation.json",
                    "smokeSites": len(vision["folds"]),
                    "negativeControls": vision["negative"],
                    "burnedFrames": vision["pinhao"]["frames"],
                },
            ]
        )
    out = root / "atlas" / "open"
    out.mkdir()
    geoparquet(rows, out / "cases.parquet")
    tiles(rows, out / "cases.pmtiles")
    sample = arrival(root, out / "larouco.tif")
    credits = out / "credits"
    credits.mkdir()
    for f in ("ATLAS_DATA", "EURO_ATLAS", "SPAIN_ATLAS", "GLOBAL_ATLAS"):
        (credits / (f + ".md")).write_bytes(
            (Path(__file__).resolve().parents[1] / "docs" / (f + ".md")).read_bytes()
        )
    coverage = {
        "schema": "fireline/2",
        "collections": counts,
        "casePoints": len(rows),
        "arrival": sample,
        "notes": "Source records overlap. Do not sum catalogues. Dates retain source precision and meaning. Missing indicators are unassessed. Points represent the first three registers only. Arrival is a reconstruction, not observed spread. Original terms and transformations in atlas/open/credits and methods.html.",
    }
    (out / "coverage.json").write_bytes(canonical(coverage))
    return coverage
