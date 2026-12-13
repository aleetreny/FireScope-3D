"""Second image pairs for absences, negative contrasts, repeated footprints and the frozen pilot."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from threading import Lock
from time import sleep
from urllib.parse import urlencode, urlsplit
from urllib.request import urlopen
from xml.etree import ElementTree

import duckdb
import numpy as np
import rasterio
import shapely as sh
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from scipy.ndimage import distance_transform_edt

from . import optical
from .optical import GIS, HOST, WINDOW, zone
from .overlap import sha
from .strict import DESIGN, PIN, ROOT, key_for, platforms

OUT = ROOT.parent / "evidence-v4"
REPORT = ROOT / "optical.json"
OTHER = ROOT / "controls.json"
SENSOR = "sentinel-2-l2a"
LANDSAT = "landsat-c2-l2"
HASH = "bb7282115f83bbbf24faf1ad510001194397171a327ad0d4b0fea67183057b3a"
CONTROL_HASH = "da5f8e282a9ba62b99e4f669a6bc573f3a5ac31ffea5f6ed82749247f57d7838"


def frame():
    if (sha(DESIGN), sha(REPORT), sha(OTHER)) != (PIN, HASH, CONTROL_HASH):
        raise ValueError("Unexpected baseline")
    pilot = optical.CACHE / "design.json"
    if sha(pilot) != optical.SAMPLE_SHA:
        raise ValueError("Changed pilot")
    prior = {
        r["record"] for r in json.loads(pilot.read_text()) if r["group"] == "strict"
    }
    raw = json.loads(REPORT.read_text())
    alt = json.loads(OTHER.read_text())
    registry = json.loads(DESIGN.read_text())
    repeated = {key: a["record"] for key, a in alt.items() if a and a["iou"] >= 0.7}
    with duckdb.connect() as db:
        dates = {
            key: (a[:10], (b or a)[:10])
            for key, a, b in db.execute(
                """select id,start,"end" from read_parquet(?) where id in (select unnest(?))""",
                [str(GIS / "index.parquet"), list(repeated.values())],
            ).fetchall()
        }
    tasks = []
    for r in registry:
        key = r["record"]
        original = raw[key]
        flags = []
        if key in prior:
            flags.append("pilot")
        if original["status"] != "measured":
            flags.append("missing")
        if original.get("contrast", 1) < 0:
            flags.append("negative")
        if key in repeated:
            flags.append("recurrent")
        if not flags:
            continue
        exclude = [
            original[side]["day"] for side in ("before", "after") if side in original
        ]
        tasks.append(
            dict(
                r,
                job=key,
                reference=key,
                flags=flags,
                first=original["first"],
                last=original["last"],
                exclude=exclude,
            )
        )
        if key in repeated:
            ref = repeated[key]
            start, end = dates[ref]
            tasks.append(
                dict(
                    r,
                    job=key + "@other",
                    reference=ref,
                    flags=["other"],
                    first=start,
                    last=end,
                    exclude=[],
                )
            )
    return tasks


def geometries(tasks):
    selected = {r["record"] for r in tasks}
    world = {r[0]: r[-2:] for r in optical.load_geometries(DESIGN) if r[0] in selected}
    with duckdb.connect() as db:
        for src in sorted(
            {r["source"] for r in tasks if r["reference"] != r["record"]}
        ):
            other = [
                r for r in tasks if r["source"] == src and r["reference"] != r["record"]
            ]
            shapes = dict(
                db.execute(
                    "select id,geometry from read_parquet(?) where id in (select unnest(?))",
                    [str(GIS / f"{src}.parquet"), [r["reference"] for r in other]],
                ).fetchall()
            )
            for r in other:
                world[r["job"]] = (world[r["record"]][0], shapes[r["reference"]])
    if set(world) != {r["job"] for r in tasks}:
        raise ValueError("Missing geometry")
    return world


def config(xml):
    root = ElementTree.fromstring(xml)
    baseline = float(root.findtext(".//{*}PROCESSING_BASELINE"))
    scale = float(root.findtext(".//{*}BOA_QUANTIFICATION_VALUE"))
    offsets = {
        int(e.attrib["band_id"]): float(e.text)
        for e in root.findall(".//{*}BOA_ADD_OFFSET")
    }
    if (
        not math.isfinite(baseline)
        or scale != 10000
        or (baseline >= 4 and not {8, 12}.issubset(offsets))
    ):
        raise ValueError("Unknown Sentinel-2 radiometry")
    return {
        "baseline": baseline,
        "scale": scale,
        "offsets": [offsets.get(b, 0) for b in (8, 12)],
    }


_leases = {}
_auth = Lock()


def metadata_address(url):
    """Reuse a short-lived public container token for every SAFE in the same archive."""
    storage = urlsplit(url).hostname.split(".")[0]
    with _auth:
        expires, token = _leases.get(storage, (datetime.min.replace(tzinfo=UTC), None))
        if expires <= datetime.now(UTC) + timedelta(seconds=60):
            with urlopen(
                HOST + f"sas/v1/token/{storage}/sentinel2-l2", timeout=18
            ) as resp:
                item = json.load(resp)
            expires = datetime.fromisoformat(item["msft:expiry"])
            if expires <= datetime.now(UTC):
                raise OSError("Expired metadata lease")
            token = item["token"]
            _leases[storage] = (expires, token)
    return url + "?" + token.lstrip("?")


def metadata(path, url, offline):
    # Store only the public metadata XML. The short-lived read URL stays in memory.
    if (
        urlsplit(url).hostname
        not in (
            "sentinel2l2a01.blob.core.windows.net",
            "sentinel2l2a02.blob.core.windows.net",
        )
        or not url.startswith("https://")
        or not url.endswith("/MTD_MSIL2A.xml")
    ):
        raise ValueError("Unexpected SAFE metadata location")
    if not path.exists():
        bad = path.with_suffix(".failed")
        if offline:
            if bad.exists():
                raise OSError(bad.read_text())
            raise FileNotFoundError(path)
        for n in range(3):
            try:
                with urlopen(metadata_address(url), timeout=20) as resp:
                    content = resp.read(4_000_000)
                config(content)
                path.write_bytes(content)
                break
            except OSError as exc:
                message = "Metadata HTTP " + str(getattr(exc, "code", "unavailable"))
                if n == 2:
                    bad.write_text(message)
                    raise OSError(message) from None
                sleep((20 if getattr(exc, "code", 0) == 429 else 1) * 2**n)
    return dict(config(path.read_bytes()), metadata_sha256=sha(path), metadata_url=url)


def sentinel_nbr(bands, cal):
    nir, swir, scl = bands
    a, b = [
        (x.astype("f8") + bias) / cal["scale"]
        for x, bias in zip((nir, swir), cal["offsets"], strict=True)
    ]
    clear = (
        np.isin(scl, [4, 5])
        & (nir > 0)
        & (swir > 0)
        & (a >= 0)
        & (b >= 0)
        & (a <= 1)
        & (b <= 1)
        & (a + b > 0)
    )
    return np.divide(a - b, a + b, out=np.full(a.shape, np.nan), where=clear)


def sentinel_scenes(path, box, first, last, offline, *, min_fraction=0.5):
    params = {
        "collections": SENSOR,
        "bbox": ",".join(map(str, box)),
        "datetime": f"{first - timedelta(days=WINDOW)}T00:00:00Z/{last + timedelta(days=WINDOW)}T23:59:59Z",
        "limit": 500,
        "fields": "id,properties.datetime,properties.eo:cloud_cover,properties.s2:processing_baseline,geometry,assets.product-metadata.href,-links",
    }
    url = HOST + "stac/v1/search?" + urlencode(params, safe=",:/")
    file = path / "items.json"
    optical.get(url, file, offline)
    query = json.loads(file.read_text())
    # Long northern summers can exceed a page. Rank dates only after the
    # archive's final page, or late scenes would crowd out pre-event scenes.
    page = query
    pages = []
    seen_pages = {url}
    while continuation := next(
        (link for link in page["links"] if link["rel"] == "next"), None
    ):
        href = continuation["href"]
        if (
            continuation.get("method", "GET") != "GET"
            or not href.startswith(HOST + "stac/v1/search?")
            or href in seen_pages
        ):
            raise ValueError("Invalid STAC continuation")
        seen_pages.add(href)
        extra = path / f"items-{len(pages) + 2}.json"
        optical.get(href, extra, offline)
        page = json.loads(extra.read_text())
        pages.append(sha(extra))
        query["features"].extend(page["features"])
    area = sh.box(*box)
    seen = {}
    for item in query["features"]:
        p = item["properties"]
        if not re.fullmatch(
            r"S2[ABCD]_MSIL2A_[0-9]{8}T[0-9]{6}_R[0-9]{3}_T[A-Z0-9]{5}_[0-9]{8}T[0-9]{6}",
            item["id"],
        ):
            continue
        day = date.fromisoformat(p["datetime"][:10])
        gap = max((first - day).days, (day - last).days)
        if not 1 <= gap <= WINDOW:
            continue
        fraction = (
            sh.from_geojson(json.dumps(item["geometry"])).intersection(area).area
            / area.area
        )
        if fraction < min_fraction:
            continue
        cloud = float(p["eo:cloud_cover"])
        key = item["id"].rsplit("_", 1)[0]
        row = (
            gap + 0.8 * cloud + 120 * (1 - fraction),
            item["id"],
            day,
            cloud,
            item["assets"]["product-metadata"]["href"],
        )
        if key not in seen or seen[key][1] < row[1]:
            seen[key] = row
    return sorted(seen.values()), {
        "search": url,
        "items_sha256": sha(file),
        "truncated": False,
        **({"additional_pages_sha256": pages} if pages else {}),
    }


def sentinel_crop(path, item, box, width, height, transform, offline):
    name = item[1]
    cal = metadata(path / (name + ".xml"), item[4], offline)
    url = (
        HOST
        + "data/v1/item/crop/"
        + ",".join(map(str, box))
        + f"/{width}x{height}.tif?collection={SENSOR}&item={name}&assets=B8A&assets=B12&assets=SCL&return_mask=false&resampling=nearest"
    )
    file = path / (name + ".tif")
    optical.get(url, file, offline)
    with rasterio.open(file) as ds:
        if (
            ds.count != 3
            or ds.dtypes != ("uint16",) * 3
            or ds.crs.to_epsg() != 4326
            or ds.shape != (height, width)
            or not ds.transform.almost_equals(transform, precision=1e-8)
        ):
            raise ValueError("Unexpected Sentinel-2 grid")
        return sentinel_nbr(ds.read(), cal), dict(
            cal, id=name, day=str(item[2]), cloud=item[3], crop=url, sha256=sha(file)
        )


def choose(sides, inside, outside):
    def quality(pair):
        valid = np.isfinite(pair[0][0]) & np.isfinite(pair[1][0])
        return min(valid[inside].mean(), valid[outside].mean())

    return max(((a, b) for a in sides[0] for b in sides[1]), key=quality)


def evaluate(task, wkb, offline):
    year = int(task["first"][:4])
    s2 = year >= 2016
    first, last = map(date.fromisoformat, (task["first"], task["last"]))
    out = {"collection": SENSOR if s2 else LANDSAT, "attempts": [], "failures": []}
    if year < 1984:
        return dict(out, status="before_archive")
    if (last - first).days > 120 or last < first:
        return dict(out, status="date_extent")
    path = OUT / "crops" / key_for(task["job"])
    path.mkdir(exist_ok=True, parents=True)
    g, r = map(sh.from_wkb, wkb)
    box, width, height = optical.bounds(g, r)
    transform = from_bounds(*box, width, height)
    a, b = [
        rasterize(
            [(geom, 1)], out_shape=(height, width), transform=transform, dtype="uint8"
        ).astype(bool)
        for geom in (g, r)
    ]
    dx = transform.a * 111320 * math.cos(math.radians((box[1] + box[3]) / 2))
    dy = -transform.e * 111132
    out.update(box=box, width=width, height=height, spacing_m=round(max(dx, dy), 1))
    if max(dx, dy) > 300:
        return dict(out, status="grid_extent")
    distance = distance_transform_edt(~(a | b), sampling=(dy, dx))
    inside, outside = a & b, (distance >= 300) & (distance <= 1500)
    if min(inside.sum(), outside.sum()) < 20:
        return dict(out, status="insufficient_area")
    try:
        if s2:
            rows, search = sentinel_scenes(path, box, first, last, offline)
            read = sentinel_crop
        else:
            rows, search = optical.scenes(
                path, box, first, last, offline, platforms(year)
            )
            rows = [r for r in rows if r[2].isoformat() not in task["exclude"]]
            read = optical.load_crop
        out.update(search)
    except FileNotFoundError:
        raise
    except OSError:
        return dict(out, status="request_failed", failures=["catalogue unavailable"])
    sides = []
    for before in (True, False):
        side = []
        days = set()
        for item in rows:
            if (item[2] < first) != before or item[2] in days:
                continue
            if len(days) >= 3:
                break
            days.add(item[2])
            try:
                arr, meta = read(path, item, box, width, height, transform, offline)
            except FileNotFoundError:
                raise
            except OSError:
                out["failures"].append(item[1])
                continue
            out["attempts"].append(meta)
            side.append((arr, meta))
            valid = np.isfinite(arr)
            if min(valid[inside].mean(), valid[outside].mean()) >= 0.85:
                break
        if not side:
            return dict(out, status="request_failed" if days else "no_scenes")
        sides.append(side)
    pre, post = choose(sides, inside, outside)
    delta = pre[0] - post[0]
    out.update(
        before=pre[1],
        after=post[1],
        common=zone(inside, delta),
        control=zone(outside, delta),
        only_world=zone(a & ~b, delta),
        only_regional=zone(b & ~a, delta),
    )
    m, n = out["common"]["median"], out["control"]["median"]
    if m is None or n is None:
        return dict(out, status="poor_coverage")
    return dict(out, status="measured", contrast=round(m - n, 6))


def run(offline=False, retry=False, limit=None):
    tasks = frame()
    raw = (json.dumps(tasks, indent=2, sort_keys=True) + "\n").encode()
    digest = hashlib.sha256(raw).hexdigest()
    design = OUT / "design.json"
    print("Design", len(tasks), digest, flush=True)
    if design.exists() and design.read_bytes() != raw:
        raise ValueError("Unexpected design change")
    if not design.exists():
        design.parent.mkdir(parents=True, exist_ok=True)
        design.write_bytes(raw)
    shapes = geometries(tasks)
    results = OUT / "results"
    results.mkdir(exist_ok=True)
    optical.INTERVAL = 0.23

    def process(task):
        key = task["job"]
        file = results / (key_for(key) + ".json")
        if file.exists() and not offline:
            prev = json.loads(file.read_text())
            if not prev.get("truncated") and not (retry and prev["failures"]):
                return key, prev
        result = evaluate(task, shapes[key], offline)
        content = json.dumps(result, sort_keys=True, allow_nan=False)
        if offline:
            if file.read_text() != content:
                raise ValueError("Changed result " + key)
        else:
            tmp = file.with_suffix(".tmp")
            tmp.write_text(content)
            tmp.replace(file)
        return key, result

    order = sorted(
        tasks,
        key=lambda r: (
            "negative" not in r["flags"],
            "recurrent" not in r["flags"],
            key_for(r["job"]),
        ),
    )
    out = {}
    with ThreadPoolExecutor(1 if offline else 5) as pool:
        for i, (key, result) in enumerate(pool.map(process, order[:limit]), 1):
            print(i, key, result["status"], result.get("contrast"), flush=True)
            out[key] = result
    if limit is None:
        file = OUT / "measurements.json"
        content = json.dumps(out, sort_keys=True, indent=2, allow_nan=False) + "\n"
        if offline:
            if file.read_text() != content:
                raise ValueError("Changed audit")
        else:
            file.write_text(content)
        print(sha(file), Counter(r["status"] for r in out.values()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--retry", action="store_true")
    parser.add_argument("--limit", type=int)
    args = parser.parse_args()
    run(args.offline, args.retry, args.limit)
