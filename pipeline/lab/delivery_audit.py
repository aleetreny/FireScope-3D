"""Separate changes in CEMS mapped extent from changes in the area analysed.

Rebuild earlier masks directly from vectors if consecutive layouts differ.
This is retrospective. No change grid is a forecast feature.
"""

import csv
import io
import json
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
from zipfile import ZIP_DEFLATED, ZipFile

import numpy as np
from PIL import Image

from .common import CACHE, ROOT, digest, stamp
from .gis import local_transform, write
from .grids import masks

OUT = CACHE / "delivery-audit"
INDEX = ROOT / "docs/lab/delivery_audit.csv"
KEYS = (
    "outside_both",
    "new_support_clear",
    "new_support_burn",
    "lost_support_clear",
    "still_clear",
    "clear_to_burn",
    "lost_support_burn",
    "burn_to_clear",
    "still_burn",
)


def delta(previous, current):
    if (
        previous.shape != current.shape
        or not np.isin(previous, [0, 1, 2]).all()
        or not np.isin(current, [0, 1, 2]).all()
    ):
        raise ValueError("incompatible grids or unexpected state")
    code = (3 * previous + current).astype("uint8")
    return code, dict(zip(KEYS, np.bincount(code.ravel(), minlength=9).tolist(), strict=True))


def minutes(later, earlier):
    return round((stamp(later) - stamp(earlier)).total_seconds() / 60, 3)


def clocks(row, previous):
    age = minutes(row["delivered"], row["acquiredEnd"])
    span = minutes(row["acquiredEnd"], row["acquiredStart"])
    if age < 0 or span < 0:
        raise ValueError("invalid acquisition window")
    values = dict(
        acquisition_span_min=span,
        delivery_lag_min=age,
        since_last_delivery_min=None,
        vs_previous_acquisition="first",
    )
    if previous:
        gap = minutes(row["delivered"], previous["delivered"])
        if gap <= 0 or row["group"] != previous["group"]:
            raise ValueError("unrelated or unordered deliveries")
        relation = (
            "later"
            if stamp(row["acquiredStart"]) > stamp(previous["acquiredEnd"])
            else (
                "older_end"
                if stamp(row["acquiredEnd"]) < stamp(previous["acquiredEnd"])
                else "overlap_or_touch"
            )
        )
        values.update(since_last_delivery_min=gap, vs_previous_acquisition=relation)
    return values


def layer(item):
    r, previous, current, old = item
    layout = r["layout"]
    name = r["id"]
    out = dict(
        activation=r["code"],
        aoi=r["group"],
        place=r["name"],
        product=name,
        previous=previous["id"] if previous else "",
        acquired_start=r["acquiredStart"],
        acquired_end=r["acquiredEnd"],
        delivered=r["delivered"],
        **clocks(r, previous),
        sensors="|".join(r["sensors"]),
        analysed_cells=r["evaluatedCells"],
        mapped_cells=r["mappedCells"],
        previous_regridded=None,
        **dict.fromkeys(KEYS),
        shared_cells=None,
        file=None,
        grid_sha256=None,
        source=r["source"],
    )
    if not previous:
        return out
    rerender = previous["layout"] != layout
    if rerender:
        seen, burned, manifest = masks(previous["id"], layout)
        if manifest["source"] != previous["source"] or manifest["id"] != previous["id"]:
            raise ValueError("unexpected source " + name)
        old = seen.astype("uint8") + burned.astype("uint8")
    code, counts = delta(old, current)
    shared = sum(counts[KEYS[k]] for k in (4, 5, 7, 8))
    if shared + counts["new_support_clear"] + counts["new_support_burn"] != r["evaluatedCells"] or (
        counts["new_support_burn"] + counts["clear_to_burn"] + counts["still_burn"] != r["mappedCells"]
    ):
        raise ValueError("support reconciliation failed " + name)
    filename = "changes/" + name + ".tif"
    write(
        OUT / filename,
        code,
        local_transform(layout),
        layout["crs"],
        ["change_of_mapped_state"],
        0,
        dict(
            source=r["source"],
            previous_source=previous["source"],
            delivered=r["delivered"],
            previous_delivered=previous["delivered"],
            grid="current product, 120 m",
            legend=", ".join(f"{i} {k}" for i, k in enumerate(KEYS)),
        ),
    )
    out.update(
        previous_regridded=int(rerender),
        **counts,
        shared_cells=shared,
        file=filename,
        grid_sha256=digest(OUT / filename),
    )
    return out


def pairs(z, groups):
    for g in groups:
        records = json.loads(z.read(f"cems/{g['id']}.json"))
        if len(records) != g["products"]:
            raise ValueError(g["id"])
        previous = old = None
        for r in records:
            blob = z.read("cems/" + r["id"] + ".png")
            current = np.asarray(Image.open(io.BytesIO(blob)))
            layout = r["layout"]
            if not (
                r["group"] == g["id"]
                and r["version"] == 1
                and not r["excluded"]
                and layout["cell"] == 120
                and current.shape == (layout["rows"], layout["cols"])
                and sha256(blob).hexdigest() == r["gridSHA256"]
                and current.max() <= 2
                and np.count_nonzero(current) == r["evaluatedCells"]
                and (current == 2).sum() == r["mappedCells"]
            ):
                raise ValueError(r["id"])
            yield r, previous, current, old
            previous, old = r, current


def main():
    source = CACHE / "lab.zip"
    manifest = {
        name: sha
        for sha, name in (
            line.split() for line in (INDEX.parent / "SHA256SUMS").read_text().splitlines()
        )
    }
    if digest(source) != manifest["lab.zip"]:
        raise ValueError("expected lab v2")
    with ZipFile(source) as z, ProcessPoolExecutor(max_workers=3) as pool:
        groups = json.loads(z.read("cems/index.json"))
        rows = list(pool.map(layer, pairs(z, groups)))
    files = [r["file"] for r in rows if r["file"]]
    if (
        len(groups) != 152
        or len({r["product"] for r in rows}) != 480
        or len(rows) != 480
        or len(set(files)) != 328
    ):
        raise ValueError("incomplete release")
    with INDEX.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    with ZipFile(OUT / "cems-changes.zip", "w", ZIP_DEFLATED) as z:
        z.write(INDEX, INDEX.name)
        z.write(ROOT / "docs/CEMS_CHANGES.md", "README.md")
        for name in files:
            z.write(OUT / name, name)
    print(len(rows), len(files), digest(OUT / "cems-changes.zip"))


if __name__ == "__main__":
    main()
