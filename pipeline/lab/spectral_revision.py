"""Rebuild four affected products and update all three distributions together."""

import csv
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
from zipfile import ZipFile

import numpy as np
from rasterio.transform import from_bounds

from .common import BASE, CACHE, ROOT, SITE, digest, read
from .gis import write
from .spectral import HARMONISED, process

OUT = CACHE / "revision"
PATCH = OUT / "stage"
NUMERIC = OUT / "numeric"
GIS = OUT / "gis"


def candidates():
    with (ROOT / "docs/lab/sentinel_offsets.csv").open() as f:
        checks = list(csv.DictReader(f))
    mismatches = [
        v
        for v in checks
        if v["applied"] == "False"
        and v["median_difference"]
        and abs(float(v["median_difference"]) - 1000) < 100
    ]
    if len(mismatches) != 8 or {r["original"] for r in mismatches} != HARMONISED:
        raise ValueError("Recheck the supporting scenes")
    ids = {r["record"] for r in mismatches}
    for key in ids:
        if {v["band"] for v in mismatches if v["record"] == key} != {"B8A", "B12"}:
            raise ValueError(key)
    return sorted(ids)


def update(row):
    rid = row["id"]
    process(row, output=PATCH, numeric=NUMERIC)
    file = rid + ".npz"
    with (
        ZipFile(CACHE / "spectral.zip") as z,
        np.load(BytesIO(z.read("spectral/" + file))) as prior,
        np.load(NUMERIC / file) as after,
    ):
        for key in ["bbox", "support"]:
            np.testing.assert_array_equal(prior[key], after[key])
        sides = [
            k for k in ("before", "after") if not np.array_equal(prior[k], after[k], equal_nan=True)
        ]
        if len(sides) != 1:
            raise ValueError(f"Expected exactly one affected observation {rid} {sides}")
        d = after["before"] - after["after"]
        code = np.where(np.isfinite(d), np.rint(d * 10000), -32768).astype("<i2")
        write(
            GIS / rid / "dnbr.tif",
            code,
            from_bounds(*after["bbox"], d.shape[1], d.shape[0]),
            "EPSG:4326",
            ["dNBR_x10000"],
            -32768,
            {"method": "before minus after NBR", "units": "divide by 10000"},
        )
    a = read(SITE / rid / "spectral.json")
    b = read(PATCH / rid / "spectral.json")
    assert a["dates"] == b["dates"]
    return dict(
        record=rid,
        corrected_side=sides[0],
        before=a["dates"][0],
        after=a["dates"][1],
        old_median=a["medianDNBR"],
        revised_median=b["medianDNBR"],
        old_valid=a["validPixels"],
        revised_valid=b["validPixels"],
    )


def repack(name, replace):
    sums = []
    with ZipFile(CACHE / name) as source, ZipFile(OUT / name, "w") as target:
        if not set(replace).issubset(source.namelist()):
            raise ValueError("unknown member")
        for member in source.infolist():
            f = member.filename
            if f == "SHA256SUMS":
                if len(sums) + 1 != len(source.namelist()):
                    raise ValueError(f)
                content = "".join(sums).encode()
            else:
                content = replace[f].read_bytes() if f in replace else source.read(f)
                sums.append(f"{sha256(content).hexdigest()}  {f}\n")
            target.writestr(member, content)
    with ZipFile(OUT / name) as z:
        assert z.testzip() is None
    print(name, digest(OUT / name), flush=True)


def main():
    ids = candidates()
    records = [r for r in read(BASE / "index.json") if r["id"] in ids]
    with ThreadPoolExecutor(4) as pool:
        table = list(pool.map(update, records))
    if len(table) != 4:
        raise ValueError("unexpected count")
    with (ROOT / "docs/lab/spectral_revision.csv").open("w") as f:
        writer = csv.DictWriter(f, fieldnames=list(table[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(table)
    repack(
        "lab.zip",
        {rid + "/" + f: PATCH / rid / f for rid in ids for f in ("dnbr.png", "spectral.json")},
    )
    repack("spectral.zip", {"spectral/" + rid + ".npz": NUMERIC / (rid + ".npz") for rid in ids})
    updates = {
        "context/" + rid + "/" + f: (GIS if f == "dnbr.tif" else PATCH) / rid / f
        for rid in ids
        for f in ("dnbr.tif", "spectral.json")
    }
    updates.update({doc: ROOT / "docs" / doc for doc in ["GIS.md", "ATLAS_LAB.md"]})
    repack("fireline-gis.zip", updates)
    (OUT / "SHA256SUMS").write_text(
        "".join(f"{digest(OUT / n)}  {n}\n" for n in ["lab.zip", "spectral.zip", "fireline-gis.zip"])
    )


if __name__ == "__main__":
    main()
