"""Public downloads. One sequential cursor per service, atomically cached pages."""

import argparse
import hashlib
import json
import time
from datetime import UTC, datetime
from pathlib import Path

import requests

ROOT = Path("data/cache/v2")
RAW = ROOT / "raw"
FILES = {
    "nbac.zip": "https://cwfis.cfs.nrcan.gc.ca/downloads/nbac/NBAC_2025_20260513.zip",
    "mtbs.zip": "https://edcintl.cr.usgs.gov/downloads/sciweb1/shared/MTBS_Fire/data/composite_data/burned_area_extent_shapefile/mtbs_perimeter_data.zip",
    "br.zip": "https://brasil.mapbiomas.org/wp-content/uploads/sites/3/2026/12/MAPBIOMAS-BRAZIL-FIRE-ANNUAL_BURNED_AREA_BY_COVERAGE-COLLECTION_11-MULTIPLE_TERRITORIES.zip",
    "ca.zip": "https://cwfis.cfs.nrcan.gc.ca/downloads/nfdb/fire_poly/current_version/NFDB_poly.zip",
    "au.zip": "https://www.arcgis.com/sharing/rest/content/items/524e2962bd8b4968b8df9f9774345926/data",
    "pop.zip": "https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GHSL/GHS_POP_GLOBE_R2023A/"
    "GHS_POP_E2020_GLOBE_R2023A_54009_1000/V1-0/GHS_POP_E2020_GLOBE_R2023A_54009_1000_V1_0.zip",
}
SERVICES = {
    "nifc": (
        "https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters/FeatureServer/0",
        (
            "OBJECTID,GlobalID,poly_IncidentName,poly_IRWINID,poly_GISAcres,poly_DateCurrent,poly_PolygonDateTime,"
            "attr_FireDiscoveryDateTime,attr_FireOutDateTime,attr_ContainmentDateTime,attr_IncidentTypeCategory,"
            "attr_TotalIncidentPersonnel,attr_FireCause,attr_UniqueFireIdentifier"
        ),
    ),
    "feds": (
        (
            "https://gis.earthdata.nasa.gov/portal/rest/services/FireTracking/"
            "Fire_Events_Data_Suite_Fire_Perimeters_nrt/MapServer/0"
        ),
        "ESRI_OID,primarykey,region,fireid,t,farea,n_pixels,meanfrp,low_confidence_grouping",
    ),
}


def download(path, url, params=None, check=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        return
    temp = path.with_suffix(".part")
    for i in range(4):
        try:
            with requests.get(url, params=params, timeout=(15, 150), stream=True) as r:
                r.raise_for_status()
                with temp.open("wb") as out:
                    for b in r.iter_content(1024 * 1024):
                        out.write(b)
            if check:
                check(json.loads(temp.read_bytes()))
            temp.replace(path)
            return
        except (ValueError, TypeError, requests.RequestException) as exc:
            if isinstance(rsp := getattr(exc, "response", None), requests.Response) and rsp.status_code in (
                401,
                403,
                404,
                429,
            ):
                raise
            if i == 3:
                raise
            time.sleep(2 ** (i + 1))


def validate_page(page):
    if not isinstance(page.get("features"), list):
        raise TypeError(str(page.get("error", "No features"))[:180])


def pages(key):
    url, fields = SERVICES[key]
    oid = fields.split(",")[0]
    folder = RAW / key
    last, total = -1, 0
    seen = set()
    while True:
        path = folder / f"{total:07}.json"
        params = {
            "where": f"{oid}>{last}",
            "orderByFields": oid,
            "resultRecordCount": 500,
            "outFields": fields,
            "outSR": 4326,
            "geometryPrecision": 6,
            "f": "geojson",
        }
        if key == "feds":
            params.update(
                where="1=1", orderByFields="primarykey", resultOffset=total, resultRecordCount=1000
            )
        download(path, url + "/query", params, validate_page)
        page = json.loads(path.read_bytes())
        rows = page["features"]
        if not rows:
            break
        ids = [
            row["properties"]["primarykey"] if key == "feds" else int(row["properties"][oid])
            for row in rows
        ]
        if len(set(ids)) != len(ids) or seen.intersection(ids) or (key != "feds" and min(ids) <= last):
            raise ValueError(f"unstable {key} cursor")
        seen.update(ids)
        total += len(ids)
        last = ids[-1]
        print(key, total, last, flush=True)
        if (
            len(ids) < params["resultRecordCount"]
            and not page.get("exceededTransferLimit")
            and not page.get("properties", {}).get("exceededTransferLimit")
        ):
            break
    if not total:
        raise ValueError(f"empty {key}")
    (folder / "count").write_text(str(total))


def fingerprint(path):
    with path.open("rb") as src:
        return {
            "sha256": hashlib.file_digest(src, "sha256").hexdigest(),
            "bytes": path.stat().st_size,
            "acquiredAt": datetime.fromtimestamp(path.stat().st_mtime, UTC)
            .isoformat()
            .replace("+00:00", "Z"),
        }


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("source", choices=[*FILES, *SERVICES])
    key = args.parse_args().source
    if key in FILES:
        download(RAW / key, FILES[key])
    else:
        pages(key)
