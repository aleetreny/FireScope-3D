"""Portable scientific GIS export. This optional archive is independent of Pages."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
import rasterio
import shapely as sh
from PIL import Image
from rasterio.transform import Affine, from_bounds

from .analysis import mapped
from .common import BASE, CACHE, CONTEXT, RAW, ROOT, SITE, digest, dump, read
from .models import PRED, fingerprint, grid

OUT = CACHE / "gis"
PACKAGE = OUT / "fireline.gpkg"


def write(path, a, transform, crs, names, missing=None, tags=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    if a.ndim == 2:
        a = a[None]
    bands, rows, cols = a.shape
    assert bands == len(names)
    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        width=cols,
        height=rows,
        count=bands,
        dtype=a.dtype,
        crs=crs,
        transform=transform,
        nodata=missing,
        compress="deflate",
        tiled=True,
        blockxsize=256,
        blockysize=256,
        predictor=3 if a.dtype.kind == "f" else 2,
    ) as dst:
        dst.write(a)
        dst.descriptions = names
        if tags:
            dst.update_tags(**tags)
    with rasterio.open(path) as src:
        assert src.crs and src.transform.almost_equals(transform)
        assert np.array_equal(src.read(), a, equal_nan=True)
        assert src.descriptions == tuple(names)


def context(item):
    row, california = item
    rid = row["id"]
    source = SITE / "gofer" / rid if california else SITE / rid
    target = OUT / "context" / rid
    box = row["bbox"] if california else read(CONTEXT / (rid + ".json"))["bbox"]
    file = source / "height.png" if california else CONTEXT / (rid + ".png")
    values = np.asarray(Image.open(file)).astype(np.int32)
    z = (values[:, :, 0] * 256 + values[:, :, 1] - 32768).astype(np.int16)
    # Elevations sample the end vertices. RGB and thematic pixels are area samples.
    w, s, e, n = box
    dx = (e - w) / (z.shape[1] - 1)
    dy = (n - s) / (z.shape[0] - 1)
    write(
        target / "terrain.tif",
        z,
        Affine(dx, 0, w - dx / 2, 0, -dy, n + dy / 2),
        "EPSG:4326",
        ["elevation_m"],
        tags={"AREA_OR_POINT": "Point", "source": "AWS Terrain Tiles"},
    )
    for side, name in [("before", "surface"), ("after", "after")]:
        if not (source / (side + ".json")).is_file():
            continue
        info = read(source / (side + ".json"))
        img = source / (name + ".jpg")
        width, height = Image.open(img).size
        # Preserve the original JPEG bytes. Standard sidecars use pixel centres.
        target.mkdir(parents=True, exist_ok=True)
        (target / (side + ".jpg")).write_bytes(img.read_bytes())
        sx, sy = (e - w) / width, (s - n) / height
        coords = [sx, 0, 0, sy, w + sx / 2, n + sy / 2]
        (target / (side + ".jgw")).write_text("".join(f"{v:.15g}\n" for v in coords))
        (target / (side + ".prj")).write_text(rasterio.crs.CRS.from_epsg(4326).to_wkt())
        dump(target / (side + ".json"), info)
        with rasterio.open(target / (side + ".jpg")) as check:
            np.testing.assert_allclose(check.bounds, box, rtol=0, atol=1e-9)
    if california:
        weather = read(source / "weather.json")
    else:
        weather = read(CONTEXT / (rid + ".json"))["weather"]
        cover = np.asarray(Image.open(source / "landcover.png"))
        write(
            target / "cover_2021.tif",
            cover,
            from_bounds(*box, cover.shape[1], cover.shape[0]),
            "EPSG:4326",
            ["WorldCover_2021_v200"],
            0,
            {"source": "ESA WorldCover project 2021"},
        )
        if (source / "spectral.json").exists():
            with np.load(CACHE / "spectral" / (rid + ".npz")) as data:
                assert np.allclose(data["bbox"], box, rtol=0, atol=1e-8)
                change = data["before"] - data["after"]
                # Signed 1e-4 units. The full float32 pair is in the spectral release.
                encoded = np.where(np.isfinite(change), np.rint(change * 10000), -32768).astype("<i2")
                write(
                    target / "dnbr.tif",
                    encoded,
                    from_bounds(*box, change.shape[1], change.shape[0]),
                    "EPSG:4326",
                    ["dNBR_x10000"],
                    -32768,
                    {"method": "before minus after NBR", "units": "divide by 10000"},
                )
                dump(target / "spectral.json", read(source / "spectral.json"))
    dump(target / "weather.json", weather)


def local_transform(layout):
    return Affine(layout["cell"], 0, layout["left"], 0, -layout["cell"], layout["top"])


def delivery(r):
    src = SITE / "cems" / (r["id"] + ".png")
    assert digest(src) == r["gridSHA256"]
    a = np.asarray(Image.open(src))
    layout = r["layout"]
    path = OUT / "deliveries" / (r["id"] + ".tif")
    write(
        path,
        a,
        local_transform(layout),
        layout["crs"],
        ["observed_state"],
        0,
        {
            "source": r["source"],
            "acquired_start": r["acquiredStart"],
            "acquired_end": r["acquiredEnd"],
            "delivery": r["delivered"],
            "values": "0 unavailable, 1 analysed outside burn, 2 mapped burn",
        },
    )


def probabilities(r):
    key = r["origin"]
    seen, burn, layout = grid(key, key)
    transform = local_transform(layout)
    with np.load(PRED / r["file"]) as data:
        assert fingerprint(data) == r["sha256"]
        names = ["persistence", "radial", "trees"]
        fields = list(data["probabilities"])
        if "delayed" in data:
            names.extend(["delayed_persistence", "delayed_trees"])
            fields.extend(data["delayed"])
        array = np.full((len(names), *seen.shape), -1, dtype="<f4")
        array[:, data["domain"]] = np.stack(fields)
    file = f"{key}_{r['horizon']}h.tif"
    write(
        OUT / "issued" / file,
        array,
        transform,
        layout["crs"],
        names,
        -1,
        {
            "origin": key,
            "forecast_hours": str(r["horizon"]),
            "split": r["split"],
            "numerical_hash": r["sha256"],
        },
    )
    known, truth, other = grid(key, r["target"])
    assert layout == other
    state = known.astype("uint8") + truth.astype("uint8")
    write(
        OUT / "verification" / file,
        state,
        transform,
        layout["crs"],
        ["target_state"],
        0,
        {"target": r["target"], "values": "0 unavailable, 1 analysed outside burn, 2 mapped burn"},
    )


def layer(name, frame):
    frame = gpd.GeoDataFrame(frame, geometry="geometry", crs="EPSG:4326")
    assert frame.is_valid.all() and not frame.is_empty.any()
    frame.to_file(PACKAGE, driver="GPKG", layer=name, engine="pyogrio", index=False)
    info = pyogrio.read_info(PACKAGE, layer=name)
    assert info["features"] == len(frame) and info["crs"] == "EPSG:4326"
    print(name, len(frame), flush=True)


def vectors(cases, states, cems):
    PACKAGE.unlink(missing_ok=True)
    points = []
    steps = []
    thermal = {}
    for row, california in cases:
        rid = row["id"]
        source = SITE / "gofer" / rid if california else SITE / rid
        base = {
            k: row[k]
            for k in [
                "id",
                "name",
                "country",
                "source",
                "url",
                "license",
                "start",
                "end",
                "steps",
                "ha",
            ]
        }
        images = read(source / "before.json")
        first = min(images.get("dates") or [images["date"]])
        points.append(dict(base, first_image=first, geometry=sh.Point(row["lon"], row["lat"])))
        observations = read(source / ("thermal.json" if california else "analysis.json"))
        sources = observations["sources"] if california else observations["thermalSources"]
        dump(OUT / "context" / rid / "thermal_sources.json", sources)
        for row_data in observations["thermal"]:
            thermal.setdefault(tuple(row_data), []).append(rid)
        if not california:
            polygons = read(BASE / row["file"])["steps"]
            for k, (step, shape) in enumerate(zip(observations["steps"], polygons, strict=True)):
                attrs = {field: value for field, value in step.items() if field != "coverPct"}
                steps.append(
                    dict(
                        attrs,
                        study_id=rid,
                        step=k,
                        source=row["source"],
                        quality=row["quality"],
                        cover_pct=json.dumps(step["coverPct"], ensure_ascii=False),
                        geometry=mapped(shape["rings"]),
                    )
                )
    layer("study_locations", points)
    dates = pd.to_datetime([r["time"] for r in steps], utc=True, format="ISO8601")
    table = gpd.GeoDataFrame(steps, crs=4326)
    table["observed_utc"] = dates
    layer("dated_progressions", table)
    ids = {(r["name"], int(r["start"][:4])): r["id"] for r in states}
    path = RAW / "GOFER.zip"
    assert digest(path) == read(SITE / "gofer/index.json")["archiveSHA256"]
    ca = pyogrio.read_dataframe(f"/vsizip/{path}/GOFER/GOFER_Combined/GOFERC_fireProg.shp")
    ca["study_id"] = [ids[(r.fname, r.fyear)] for r in ca.itertuples()]
    ca["observed_utc"] = pd.to_datetime(ca.tUTC, utc=True)
    ca["ha"] = ca.farea * 100
    invalid = ~ca.geometry.is_valid
    ca.loc[invalid, "geometry"] = ca.loc[invalid, "geometry"].make_valid(
        method="structure", keep_collapsed=False
    )
    print("California geometry repairs", invalid.sum(), flush=True)
    layer("gofer_combined", ca[["study_id", "observed_utc", "timestep", "ha", "fperim", "geometry"]])
    layer(
        "cems_deliveries",
        [
            dict(
                product=r["id"],
                activation=r["code"],
                area_id=r["group"],
                name=r["name"],
                acquired_start=r["acquiredStart"],
                acquired_end=r["acquiredEnd"],
                delivered=r["delivered"],
                source=r["source"],
                geometry=sh.Point(r["lon"], r["lat"]),
            )
            for r in cems
        ],
    )
    observations = pd.DataFrame(
        thermal.keys(), columns=["time", "lon", "lat", "frp_mw", "sensor", "satellite", "confidence"]
    )
    observations["study_ids"] = [",".join(sorted(set(ids))) for ids in thermal.values()]
    observations["observed_utc"] = pd.to_datetime(observations.time, utc=True)
    observations["geometry"] = gpd.points_from_xy(observations.lon, observations.lat, crs=4326)
    layer("thermal_detections", observations.drop(columns=["time", "lon", "lat"]))
    with sqlite3.connect(PACKAGE) as db:
        assert db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        for name in ("dated_progressions", "gofer_combined", "thermal_detections"):
            db.execute(f"CREATE INDEX ix_{name}_time ON {name}(observed_utc)")


def main():
    OUT.mkdir(exist_ok=True, parents=True)
    studies = read(BASE / "index.json")
    states = read(SITE / "gofer/index.json")["records"]
    cases = [(r, False) for r in studies] + [(r, True) for r in states]
    products = [
        p for r in read(SITE / "cems/index.json") for p in read(SITE / "cems" / (r["id"] + ".json"))
    ]
    pairs = read(SITE / "benchmark.json")["records"]
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(context, cases))
        list(pool.map(delivery, products))
        list(pool.map(probabilities, [r for r in pairs if r["status"] == "scored"]))
    print("Raster round trips complete", flush=True)
    vectors(cases, states, products)
    for name in ["ATLAS_LAB.md", "ATLAS_DATA.md", "EURO_ATLAS.md", "LAB_PROTOCOL.md", "GIS.md"]:
        (OUT / name).write_bytes((ROOT / "docs" / name).read_bytes())
    (OUT / "benchmark.json").write_bytes((SITE / "benchmark.json").read_bytes())
    files = sorted(f for f in OUT.rglob("*") if f.is_file() and f.name != "SHA256SUMS")
    (OUT / "SHA256SUMS").write_text("".join(f"{digest(f)}  {f.relative_to(OUT)}\n" for f in files))
    path = CACHE / "fireline-gis.zip"
    with ZipFile(path, "w", allowZip64=True) as z:
        for file in files + [OUT / "SHA256SUMS"]:
            comp = ZIP_STORED if file.suffix in (".tif", ".jpg") else ZIP_DEFLATED
            z.write(file, str(file.relative_to(OUT)), compress_type=comp)
    with ZipFile(path) as z:
        assert z.testzip() is None
    print(len(files), path.stat().st_size, digest(path))


if __name__ == "__main__":
    main()
