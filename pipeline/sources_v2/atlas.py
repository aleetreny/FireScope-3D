"""Use the release assets, including the official source geometries when available."""

import argparse
import io
import zipfile
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
import shapely as sh
from PIL import Image
from pyproj import Transformer
from rasterio.features import shapes
from rasterio.transform import from_bounds, from_origin

from .records import ROOT, read, record, write


def reports(root):
    with zipfile.ZipFile(root / "data/cache/us-reports/us-reports.zip") as archive:
        incidents = pq.read_table(io.BytesIO(archive.read("incidents.parquet")))
    for r in incidents.to_pylist():
        # The archive does not establish UTC for local reports. Retain calendar precision.
        start = r.get("DISCOVERY_DATE")
        end = r.get("FINAL_REPORT_DATE")
        lon, lat = r["POO_LONGITUDE"], r["POO_LATITUDE"]
        fields = (
            "INCIDENT_NUMBER",
            "INCTYP_ABBREVIATION",
            "CAUSE",
            "LOCAL_TIMEZONE",
            "LL_CONFIDENCE",
            "FUEL_MODEL",
            "SUPPRESSION_METHOD",
            "INC_MGMT_NUM_SITREPS",
            "INJURIES_TOTAL",
            "FATALITIES",
            "STR_DESTROYED_TOTAL",
            "STR_DAMAGED_TOTAL",
            "STR_THREATENED_MAX",
            "PEAK_EVACUATIONS",
            "WF_PEAK_PERSONNEL",
            "WF_PEAK_AERIAL",
        )
        yield record(
            r["INCIDENT_ID"],
            "ics209",
            r["INCIDENT_NAME"],
            "US",
            start[:10] if start else None,
            end[:10] if end else None,
            r["final_ha"],
            sh.Point(lon, lat) if lon is not None and lat is not None else None,
            {k: r[k] for k in fields},
            lon,
            lat,
            int(float(r["START_YEAR"])),
        )


def register(root, src):
    if src == "ics209":
        yield from reports(root)
        return
    cache = root / "data/cache"
    path = next(
        cache.glob(
            "portugal-official/*.parquet" if src == "icnf" else "effis-export/effis-perimeters.parquet"
        )
    )
    for b in pq.ParquetFile(path).iter_batches(1500):
        for r in b.to_pylist():
            geom = r.pop("geometry")
            r.pop("bbox", None)
            if src == "icnf":
                row = record(
                    r["record_id"],
                    src,
                    r["municipality"],
                    "PT",
                    r["start_utc"],
                    r["end_utc"],
                    r["area_ha_epsg3035"],
                    None,
                    r,
                    r["rep_lon"],
                    r["rep_lat"],
                    r["year"],
                )
            else:
                name = next((r[k] for k in ("commune", "province") if r[k] and r[k] != "N.A."), None)
                row = record(
                    "effis-" + r["effis_id"],
                    src,
                    name,
                    r["country_iso2"],
                    r["start_date"],
                    r["end_date"],
                    (r["source_area_ha"] or r["geometry_area_ha"]) if r["geometry_valid_area"] else None,
                    None,
                    r,
                    r["rep_lon"],
                    r["rep_lat"],
                )
            row["geometry"] = geom
            yield row


def raster_outline(mask, transform, crs=None):
    geoms = [sh.geometry.shape(g) for g, _ in shapes(mask.astype("uint8"), mask=mask, transform=transform)]
    geom = sh.union_all(geoms)
    if crs and not geom.is_empty:
        project = Transformer.from_crs(crs, 4326, always_xy=True)
        geom = sh.transform(geom, project.transform, interleaved=False)
    return geom


def cems(w):
    folder = w / "lab/cems"
    for site in read(folder / "index.json"):
        for row in read(folder / (site["id"] + ".json")):
            lay = row["layout"]
            mask = np.asarray(Image.open(folder / (row["id"] + ".png"))) == 2
            if mask.sum() != row["mappedCells"] or mask.shape != (lay["rows"], lay["cols"]):
                raise ValueError(row["id"])
            geom = raster_outline(
                mask, from_origin(lay["left"], lay["top"], lay["cell"], lay["cell"]), lay["crs"]
            )
            yield record(
                row["id"],
                "cems",
                row["name"],
                None,
                row["acquiredStart"] + "Z",
                row["acquiredEnd"] + "Z",
                row["mappedCells"] * lay["cell"] ** 2 / 10000,
                geom,
                row,
                row["lon"],
                row["lat"],
            )


def rings(r):
    # Display rings follow even-odd fill. Polygonise noded edges to retain holes.
    lines = [sh.LineString([*part, part[0]]) for part in r if len(part) >= 3]
    return sh.build_area(sh.union_all(lines))


def atlas(root):
    w = root / "frontend/public/atlas"
    data = root / "data/processed"
    alias = {}
    for folder in ("euro-atlas", "spain-atlas"):
        for r in read(w / folder / "index.json"):
            if r["id"].startswith("es-effis-"):
                alias[r["id"]] = r["id"][3:]
                continue
            geom = None
            if r["file"]:
                study = read(w / folder / r["file"])
                geom = rings(study["steps"][-1]["rings"])
                if study.get("undated"):
                    geom = geom.union(rings(study["undated"]["rings"]))
            src = r["id"].split("-")[0] if folder == "euro-atlas" else r["id"].split("-")[1]
            yield record(
                r["id"],
                src,
                r["name"],
                r["country"],
                r["start"],
                r["end"],
                r["ha"],
                geom,
                r,
                r["lon"],
                r["lat"],
            )
    import orjson as js

    (ROOT / "aliases.json").write_bytes(js.dumps(alias))
    for r in read(w / "lab/gofer/index.json")["records"]:
        folder = w / "lab/gofer" / r["id"]
        indices = np.frombuffer((folder / "changes.bin").read_bytes(), dtype="<u4")
        mask = np.zeros(r["width"] ** 2, dtype="uint8")
        steps = read(folder / "steps.json")
        if len(indices) != sum(row["count"] for row in steps):
            raise ValueError(r["id"])
        np.bitwise_xor.at(mask, indices, 1)
        if mask.sum() != steps[-1]["cells"]:
            raise ValueError("bad GOFER mask")
        geom = raster_outline(
            mask.reshape(r["width"], r["width"]) == 1, from_bounds(*r["bbox"], r["width"], r["width"])
        )
        yield record(
            r["id"], "gofer", r["name"], "US", r["start"], r["end"], r["ha"], geom, r, r["lon"], r["lat"]
        )
    steps = read(w / "context/ourense-maps.json")["steps"]
    yield record(
        "ourense",
        "emsr837",
        "Ourense · regional mapping",
        "ES",
        steps[0]["time"],
        steps[-1]["time"],
        steps[-1]["ha"],
        rings(steps[-1]["rings"]),
        {
            "steps": len(steps),
            "maps": [{k: s[k] for k in ("source", "time", "delivered", "seen", "ha")} for s in steps],
        },
        -7.05,
        42.42,
    )
    for src, folder in [("larouco", "larouco"), ("pinhao", "drone_replay_01")]:
        r = read(data / folder / "incident.json")
        geom = (
            sh.geometry.shape(r["reference_perimeter"]["geometry"])
            if r.get("reference_perimeter")
            else None
        )
        if src == "larouco":
            yield record(
                "larouco-2025-08",
                src,
                r["name"],
                "ES",
                r["start"],
                r["end"],
                r["summary"]["burned_ha"],
                geom,
                {},
                *r["center"],
            )
        else:
            yield record(
                "pinhao-2019-03-01",
                src,
                "Pinhão cell burn",
                "PT",
                "2019-03-01T12:33:00Z",
                "2019-03-01T12:48:00Z",
                0.2272,
                None,
                {},
                -7.614828,
                41.393844,
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("sources", nargs="+", choices=["icnf", "effis", "cems", "atlas", "ics209"])
    args = parser.parse_args()
    for src in args.sources:
        rows = (
            atlas(args.root)
            if src == "atlas"
            else cems(args.root / "frontend/public/atlas")
            if src == "cems"
            else register(args.root, src)
        )
        write(src, rows)
