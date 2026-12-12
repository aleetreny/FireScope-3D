"""Validate the frozen CEMS release and make display rasters for the two clocks."""

import argparse
import csv
import hashlib
import io
import json
from datetime import UTC, datetime
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from PIL import Image
from rasterio.io import MemoryFile
from rasterio.transform import array_bounds, from_origin
from rasterio.warp import calculate_default_transform, reproject, transform_bounds

from pipeline.contracts_v2 import ATLAS_VERSION, CHANGE_CLASSES

DOCS = Path(__file__).resolve().parents[2] / "docs/lab"
OUT = Path("data/cache/v2/two-clocks")


def check(ok, message):
    if not ok:
        raise ValueError(message)


def utc(value):
    dt = datetime.fromisoformat(value)
    return (
        (dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC))
        .isoformat()
        .replace("+00:00", "Z")
    )


def project(codes, layout, affine, path):
    """Mercator nearest-neighbour for display only. Numbers stay on the source grid."""
    height, width = codes.shape
    crs = layout["crs"]
    target, cols, rows = calculate_default_transform(
        crs, "EPSG:3857", width, height, *array_bounds(height, width, affine)
    )
    warped = np.zeros((rows * 2, cols * 2), dtype="uint8")
    target *= target.scale(0.5, 0.5)
    reproject(
        codes, warped, src_transform=affine, src_crs=crs, dst_transform=target, dst_crs="EPSG:3857"
    )
    # Widely spaced byte values survive browser decoding. 0 remains unassessed.
    Image.fromarray(warped * 30).save(path)
    check(np.array_equal(np.asarray(Image.open(path)), warped * 30), path.name)
    return transform_bounds("EPSG:3857", "EPSG:4326", *array_bounds(*warped.shape, target))


def convert(row, previous, audit, archive, lab, out):
    key = row["id"]
    raw = archive.read("cems/" + key + ".png")
    layout = row["layout"]
    state = np.asarray(Image.open(io.BytesIO(raw)))
    check(
        hashlib.sha256(raw).hexdigest() == row["gridSHA256"]
        and layout["cell"] == 120
        and state.shape == (layout["rows"], layout["cols"])
        and state.max() <= 2
        and row["version"] == 1
        and not row["excluded"],
        key,
    )
    check(
        row["source"] == audit["source"]
        and row["group"] == audit["aoi"]
        and audit["previous"] == (previous or "")
        and all(
            row[k] == audit[v]
            for k, v in (
                ("acquiredStart", "acquired_start"),
                ("acquiredEnd", "acquired_end"),
                ("delivered", "delivered"),
            )
        ),
        key,
    )
    times = [utc(row[k]) for k in ("acquiredStart", "acquiredEnd", "delivered")]
    check(list(map(datetime.fromisoformat, times)) == sorted(map(datetime.fromisoformat, times)), key)
    affine = from_origin(layout["left"], layout["top"], 120, 120)
    changes = None
    codes = state
    if previous:
        blob = (lab / "delivery-audit" / audit["file"]).read_bytes()
        check(hashlib.sha256(blob).hexdigest() == audit["grid_sha256"], key)
        with MemoryFile(blob) as mem, mem.open() as src:
            codes = src.read(1)
            check(
                src.transform.almost_equals(affine)
                and src.tags()["source"] == row["source"]
                and src.crs == src.crs.from_string(layout["crs"]),
                key,
            )
        changes = dict(
            zip(CHANGE_CLASSES, np.bincount(codes.ravel(), minlength=9).tolist(), strict=True)
        )
        check(
            np.array_equal(codes % 3, state)
            and all(v == int(audit[k]) for k, v in changes.items())
            and sum(changes[CHANGE_CLASSES[i]] for i in (4, 5, 7, 8)) == int(audit["shared_cells"]),
            key,
        )
    analysed, burned = int(np.count_nonzero(state)), int((state == 2).sum())
    check(
        analysed == row["evaluatedCells"] == int(audit["analysed_cells"])
        and burned == row["mappedCells"] == int(audit["mapped_cells"]),
        key,
    )
    path = out / (key + ".png")
    box = project(codes, layout, affine, path)
    return {
        "product": key,
        "previous": previous,
        "aoi": row["group"],
        "source": row["source"],
        "acquiredStart": times[0],
        "acquiredEnd": times[1],
        "delivered": times[2],
        "sensors": row["sensors"],
        "changes": changes,
        "analysed": analysed,
        "burned": burned,
        "box": box,
        "raster": path.name,
        "regridded": audit["previous_regridded"] == "1",
        "gridSHA256": audit["grid_sha256"] or row["gridSHA256"],
    }


def build(root, out=OUT):
    lab = root / "data/cache/lab"
    out.mkdir(parents=True, exist_ok=True)
    with (DOCS / "delivery_audit.csv").open() as f:
        audit = {r["product"]: r for r in csv.DictReader(f)}
    sha = next(
        s.split()[0] for s in (DOCS / "SHA256SUMS").read_text().splitlines() if s.endswith(" lab.zip")
    )
    with (lab / "lab.zip").open("rb") as f:
        check(hashlib.file_digest(f, "sha256").hexdigest() == sha, "wrong lab version")
    areas = []
    with ZipFile(lab / "lab.zip") as archive:
        for group in json.loads(archive.read("cems/index.json")):
            products = []
            for row in json.loads(archive.read("cems/" + group["id"] + ".json")):
                previous = products[-1]["product"] if products else None
                item = convert(row, previous, audit.pop(row["id"]), archive, lab, out)
                check(
                    item["aoi"] == group["id"]
                    and (
                        not previous
                        or datetime.fromisoformat(item["delivered"])
                        > datetime.fromisoformat(products[-1]["delivered"])
                    ),
                    row["id"],
                )
                products.append(item)
            check(len(products) == group["products"] > 0, group["id"])
            areas.append({**{k: group[k] for k in ("id", "name", "lon", "lat")}, "products": products})
    check(
        not audit and len(areas) == 152 and sum(len(x["products"]) for x in areas) == 480,
        "incomplete release",
    )
    (out / "index.json").write_text(
        json.dumps({"schema": ATLAS_VERSION, "areas": areas}, separators=(",", ":"))
    )
    print(len(areas), "areas, 480 maps, 328 changes verified")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    build(parser.parse_args().root)
