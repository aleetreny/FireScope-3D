"""Normalise public rows without merging observations, burned-area products or events."""

from __future__ import annotations

import argparse
import gzip
import math
import zipfile
from datetime import UTC, datetime

import orjson as js
import pyarrow as pa
import pyarrow.parquet as pq
import pyogrio
import shapely as sh

from .fetch import RAW, ROOT


def read(path):
    data = path.read_bytes()
    return js.loads(gzip.decompress(data) if data[:2] == b"\x1f\x8b" else data)


def day(t):
    if not t:
        return None
    return datetime.fromtimestamp(t / 1000, UTC).isoformat().replace("+00:00", "Z")


def clean(d):
    return {
        k: v for k, v in d.items() if v is not None and not (isinstance(v, float) and not math.isfinite(v))
    }


def record(key, src, name, cc, start, end, ha, geom, extra, lon=None, lat=None, year=None):
    if src == "feds" and name not in ("CONUS", "BorealNA"):
        # The MapServer returns southern latitudes for RussiaEast in EPSG:4326.
        # Never repair by guessing the CRS or using another product's geometry.
        geom = lon = lat = None
        extra["locationExcluded"] = (
            "Outside the documented North American FEDS extent. Inconsistent region and coordinates."
        )
    if src == "ics209" and lon is not None and lat is not None and (lon > -50 or lat < 15 or lat > 74):
        geom = lon = lat = None
        extra["locationExcluded"] = (
            "Incident point outside the supported US reporting extent. Coordinates withheld."
        )
    if geom is not None and geom.is_empty:
        geom = None
    if geom is not None:
        geom = sh.force_2d(geom)
        if not sh.is_valid(geom):
            geom = sh.make_valid(geom, method="structure", keep_collapsed=False)
            extra["repaired"] = True
        if not geom.is_empty and (lon is None or lat is None):
            pt = geom.representative_point()
            lon, lat = pt.x, pt.y
    if (
        start
        and end
        and (
            end[:10] < start[:10]
            or (
                start.endswith("Z")
                and end.endswith("Z")
                and datetime.fromisoformat(end) < datetime.fromisoformat(start)
            )
        )
    ):
        extra["invalidEnd"] = end
        end = None
    return {
        "id": key,
        "source": src,
        "name": name,
        "cc": cc,
        "start": start,
        "end": end,
        "year": int(start[:4]) if start else year,
        "ha": ha,
        "lon": lon,
        "lat": lat,
        "properties": js.dumps(clean(extra)).decode(),
        "geometry": sh.to_wkb(geom),
    }


def regional(src):
    import pandas as pd

    file = RAW / (src + ".zip")
    u = "/vsizip/" + str(file.resolve())
    if src == "au":
        u += "/" + zipfile.ZipFile(file).namelist()[0].split("/")[0]
    for layer, _ in pyogrio.list_layers(u):
        if src == "au" and not layer.startswith("National_"):
            continue
        count = pyogrio.read_info(u, layer=layer)["features"]
        for offset in range(0, count, 5000):
            df = pyogrio.read_dataframe(
                u, layer=layer, skip_features=offset, max_features=5000, fid_as_index=True, force_2d=True
            ).to_crs(4326)
            for r in df.itertuples():

                def date(v):
                    return None if pd.isna(v) else v.date().isoformat()

                if src == "nbac":
                    start = date(r.AG_SDATE)
                    valid = bool(start and start.startswith("2025-"))
                    yield record(
                        f"nbac-{r.GID}-{r.Index}",
                        src,
                        r.ADMIN_NAME,
                        "CA",
                        start if valid else None,
                        date(r.AG_EDATE) if valid else None,
                        r.POLY_HA if r.POLY_HA > 0 else None,
                        r.geometry,
                        {
                            "code": r.GID,
                            "cause": r.FIRECAUS,
                            "method": r.FIREMAPM,
                            "sensor": r.FIREMAPS,
                            "agencyStartOutsideYear": None if valid else start,
                            "thermalStart": date(r.HS_SDATE),
                            "thermalEnd": date(r.HS_EDATE),
                        },
                        year=2025,
                    )
                elif src == "mtbs":
                    yield record(
                        f"mtbs-{r.map_id}",
                        src,
                        r.incid_name,
                        "US",
                        r.ig_date,
                        None,
                        r.burnbndac * 0.40468564224 if r.burnbndac else None,
                        r.geometry,
                        {
                            "code": r.event_id,
                            "irwin": r.irwinid,
                            "category": r.incid_type,
                            "pre": r.pre_id,
                            "post": r.post_id,
                            "assessment": r.asmnt_type,
                        },
                    )
                elif src == "ca":
                    yield record(
                        f"ca-{layer}-{r.Index}",
                        src,
                        r.FIRENAME,
                        "CA",
                        date(r.REP_DATE),
                        date(r.OUT_DATE),
                        r.SIZE_HA if r.SIZE_HA > 0 else None,
                        r.geometry,
                        {
                            "code": r.CFS_REF_ID,
                            "agency": r.SRC_AGENCY,
                            "cause": r.CAUSE,
                            "method": r.MAP_METHOD,
                            "yearReported": int(r.YEAR) if r.YEAR > 0 else None,
                        },
                        year=int(r.YEAR) if r.YEAR > 0 else None,
                    )
                else:
                    yield record(
                        f"au-v4-{r.Index}",
                        src,
                        r.fire_name,
                        "AU",
                        date(r.ignition_date),
                        date(r.extinguish_date),
                        r.area_ha if r.area_ha > 0 else None,
                        r.geometry,
                        {
                            "code": r.fire_id,
                            "agency": r.agency,
                            "cause": r.ignition_cause,
                            "category": r.fire_type,
                            "state": r.state,
                            "method": r.capt_method,
                        },
                    )


def arc(src):
    folder = RAW / src
    count = int((folder / "count").read_text())
    n = 0
    for path in sorted(folder.glob("*.json")):
        for feature in read(path)["features"]:
            n += 1
            p = feature["properties"]
            geom = (
                sh.from_geojson(js.dumps(feature["geometry"]), on_invalid="ignore")
                if feature["geometry"]
                else None
            )
            if src == "nifc":
                ha = p["poly_GISAcres"]
                yield record(
                    "nifc-" + p["GlobalID"],
                    src,
                    p["poly_IncidentName"],
                    "US",
                    day(p["attr_FireDiscoveryDateTime"]),
                    day(p["attr_FireOutDateTime"] or p["poly_PolygonDateTime"]),
                    ha * 0.40468564224 if ha and ha > 0 else None,
                    geom,
                    {
                        "code": p["attr_UniqueFireIdentifier"],
                        "irwin": p["poly_IRWINID"],
                        "cause": p["attr_FireCause"],
                        "category": p["attr_IncidentTypeCategory"],
                        "personnel": p["attr_TotalIncidentPersonnel"],
                        "containment": day(p["attr_ContainmentDateTime"]),
                        "endBasis": "out" if p["attr_FireOutDateTime"] else "polygon",
                    },
                )
            else:
                t = day(p["t"])
                yield record(
                    "feds-" + p["primarykey"],
                    src,
                    p["region"],
                    None,
                    t,
                    t,
                    p["farea"] * 100 if p["farea"] else None,
                    geom,
                    {
                        "code": p["fireid"],
                        "pixels": p["n_pixels"],
                        "meanFRP": p["meanfrp"],
                        "lowConfidence": p["low_confidence_grouping"],
                    },
                )
    if n != count:
        raise ValueError(f"partial ArcGIS export {src}")


META = {
    b"geo": js.dumps(
        {
            "version": "1.0.0",
            "primary_column": "geometry",
            "columns": {"geometry": {"encoding": "WKB", "geometry_types": []}},
        }
    )
}
SCHEMA = pa.schema(
    [(s, pa.string()) for s in ("id", "source", "name", "cc", "start", "end")]
    + [
        ("year", pa.int32()),
        ("ha", pa.float64()),
        ("lon", pa.float64()),
        ("lat", pa.float64()),
        ("properties", pa.string()),
        ("geometry", pa.binary()),
    ],
    metadata=META,
)


def write(src, rows):
    folder = ROOT / "gis"
    folder.mkdir(exist_ok=True, parents=True)
    path = folder / (src + ".parquet")
    batch = []
    seen = set()
    with pq.ParquetWriter(path.with_suffix(".part"), SCHEMA, compression="zstd") as dest:
        for r in rows:
            if r["id"] in seen:
                raise ValueError(f"duplicate {r['id']}")
            seen.add(r["id"])
            for k in ("ha", "lon", "lat", "name", "cc"):
                if isinstance(r[k], float) and not math.isfinite(r[k]):
                    r[k] = None
            if r["lon"] is not None and not (-180 <= r["lon"] <= 180 and -90 <= r["lat"] <= 90):
                raise ValueError(r["id"])
            batch.append(r)
            if len(batch) == 2500:
                dest.write_table(pa.Table.from_pylist(batch, schema=SCHEMA))
                batch = []
                print(src, len(seen), flush=True)
        if batch:
            dest.write_table(pa.Table.from_pylist(batch, schema=SCHEMA))
    if not seen:
        raise ValueError(src)
    path.with_suffix(".part").replace(path)
    print(src, len(seen), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("sources", nargs="+")
    for src in parser.parse_args().sources:
        write(src, regional(src) if src in ("ca", "au", "mtbs", "nbac") else arc(src))
