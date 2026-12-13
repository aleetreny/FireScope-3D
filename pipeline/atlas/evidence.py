"""Build the small, edition-specific evidence indexes used by the atlas.

Run from the project root after preparing frontend/public/atlas and data/cache/v2/gis.
The index contains observations and candidate links, never inferred incident identities.
"""

import gzip
import hashlib
import itertools
import json
import struct
from pathlib import Path

import duckdb
import numpy as np

ATLAS = Path("frontend/public/atlas")
GIS = Path("data/cache/v2/gis")
OUT = ATLAS.parent / "evidence"
SOURCES = ("effis", "icnf", "mtbs", "ca", "nbac", "au", "nifc")
DATED, HEAT, IMAGES, HOURLY, LINKED, PRIORITY = 1, 2, 4, 8, 16, 32


def read(path):
    data = path.read_bytes()
    return gzip.decompress(data) if data[:2] == b"\x1f\x8b" else data


def load(path):
    return json.loads(read(ATLAS / path))


def point_ids(source):
    if source == "effis":
        return ["effis-" + row[0] for row in load("effis/index.json")]
    raw = read(ATLAS / f"v2/expanded/points/{source}.bin")
    magic, version, _, plen, count, size = struct.unpack_from("<4sHBBII", raw)
    if magic != b"FLX1" or version != 1:
        raise ValueError("Unsupported regional point order")
    prefix = raw[20 : 20 + plen].decode()
    start = len(raw) - size
    offsets = np.frombuffer(raw, "<u4", count + 1, start - 4 * (count + 1))
    if offsets[0] or offsets[-1] != size:
        raise ValueError("Bad point offsets")
    return [
        prefix + raw[start + int(a) : start + int(b)].split(b"\t", 1)[0].decode()
        for a, b in itertools.pairwise(offsets)
    ]


def world_mask(ids, rows):
    # points/ is in spatial order, whereas the scientific release is sorted by ID.
    keys = rows["id"]
    order = np.searchsorted(keys, ids)
    if (
        len(keys) != len(ids)
        or len(np.unique(ids)) != len(ids)
        or not np.array_equal(keys[order], ids)
    ):
        raise ValueError("Annual register mismatch")
    dates = rows["dates"][order] >= 2
    heat = rows["thermal"][order] > 0
    counts = np.bincount(dates.astype("u1") + 2 * heat, minlength=4).tolist()
    bits = np.packbits(np.concatenate([dates, heat]), bitorder="little")
    return struct.pack("<I", len(ids)) + bits.tobytes(), counts


def crosswalk(db):
    # Count all alternatives BEFORE filtering. One-sided matches and competing
    # same-source candidates cannot pass the narrower discovery preset.
    return db.execute(
        """
      WITH links AS (
        SELECT sourceB AS src, b, a, iou,
            count(*) OVER (PARTITION BY sourceB,b) = 1 AND
            count(*) OVER (PARTITION BY sourceB,a) = 1 AS simple
        FROM read_parquet(?) WHERE sourceA='globfire' AND sourceB IN (SELECT unnest(?))
      )
      SELECT src, b, g.year, g.id, g.dates, g.thermal, round(iou * 1000000)::INTEGER,
        simple AND iou>=0.70 AND g.thermal>=2
          AND try_cast(substr(i.start,1,10) AS DATE) BETWEEN g.start AND g."end"
          AND (nullif(i."end",'') IS NULL OR
               try_cast(substr(i."end",1,10) AS DATE)>=try_cast(substr(i.start,1,10) AS DATE))
      FROM links JOIN read_parquet(?) g ON a=g.year::VARCHAR||'/'||g.id::VARCHAR
      JOIN read_parquet(?) i ON i.id=b AND i.source=src
      WHERE g.dates>=2 ORDER BY src,b,iou DESC,g.year,g.id
    """,
        [
            str(GIS / "links.parquet"),
            list(SOURCES),
            str(GIS / "globfire-*.parquet"),
            str(GIS / "index.parquet"),
        ],
    ).fetchall()


def build():
    db = duckdb.connect()
    db.execute("SET threads=4")
    assets = {}
    manifest = {}
    annual = {}

    def save(name, data):
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
        digest = hashlib.sha256(data).hexdigest()
        if name in manifest:
            raise ValueError(f"Duplicate asset key {name}")
        assets[f"{name}-{digest[:16]}.bin"] = gzip.compress(
            data, compresslevel=9, mtime=0
        )
        manifest[name] = digest
        return digest

    for year in range(2002, 2026):
        rows = db.execute(
            "SELECT id, dates, thermal FROM read_parquet(?) ORDER BY id",
            [str(GIS / f"globfire-{year}.parquet")],
        ).fetchnumpy()
        ids = np.frombuffer(read(ATLAS / f"points/{year}.bin"), "<u4")[::4]
        mask, annual[year] = world_mask(ids, rows)
        save(str(year), mask)

    from .composite_release import integrate as integrate_composites
    from .contrast import RECURRENT, REPORT, audit_csv, regional_groups
    from .revisit_release import integrate
    from .scene_classes import audit
    from .strict_release import analysis, collect, download

    roster, strict = collect(save)
    stats = analysis(roster, strict)
    assets["revisit.csv"], assets["timing.csv"] = integrate(roster, strict, save)
    assets["masks.csv"], checks = audit(strict)
    assets["composite.csv"], assets["acquisitions.csv"], assets["dates.csv"] = (
        integrate_composites(roster, strict, save, checks)
    )
    flags, groups = regional_groups(db, crosswalk(db), save, roster, strict)
    assets["landsat.csv"] = audit_csv()
    assets["strict.csv"] = download(roster, strict)

    for path in (ATLAS / "effis-profiles").glob("*.json"):
        for key, profile in json.loads(read(path)).items():
            if profile.get("firms"):
                flags["effis-" + key] |= HEAT
    for key in load("effis-scenes/index.json"):
        flags["effis-" + key] |= IMAGES

    offsets = {}
    data = []
    for src in SOURCES:
        keys = point_ids(src)
        if len(keys) != len(set(keys)) or set(groups[src]).difference(keys):
            raise ValueError(f"Unmatched candidate or duplicated ID in {src}")
        offsets[src] = [len(data), len(keys)]
        data.extend(flags[key] for key in keys)
    save("regional", np.asarray(data, dtype="<u2").tobytes())
    if (
        sum(bool(f & REPORT) for f in data) != 1315
        or sum(bool(f & RECURRENT) for f in data) != 50
    ):
        raise ValueError("Invalid agency point or recurrent footprint counts")
    studies = {}
    for key, item in load("lab/index.json").items():
        studies[key] = (IMAGES if item.get("imagery") and item.get("after") else 0) | (
            HEAT if load(f"lab/{key}/analysis.json").get("thermal") else 0
        )
    for item in load("lab/gofer/index.json")["records"]:
        key = item["id"]
        studies[key] = (
            DATED
            | HOURLY
            | (HEAT if load(f"lab/gofer/{key}/thermal.json.gz")["thermal"] else 0)
        )
    tallies = [sum(row[i] for row in annual.values()) for i in range(4)]
    totals = [
        sum(tallies),
        tallies[1] + tallies[3],
        tallies[2] + tallies[3],
        tallies[3],
        sum(bool(b & HEAT) for b in data),
        sum(bool(b & LINKED) for b in data),
        sum(bool(b & PRIORITY) for b in data),
    ]
    if totals != [12567011, 10607050, 5876493, 5559554, 49314, 37337, 2776]:
        raise ValueError(
            f"Review the updated edition and counts before promotion: {totals}"
        )
    edition = {
        "pin": json.loads(Path("infra/data-base.json").read_text())["manifestSha256"],
        "files": {k: v for k, v in manifest.items() if not k.startswith("nbr-")},
        "auditSha256": hashlib.sha256(assets["landsat.csv"]).hexdigest(),
        "strictSha256": hashlib.sha256(assets["strict.csv"]).hexdigest(),
        "reviewFiles": {
            k: hashlib.sha256(assets[k]).hexdigest()
            for k in (
                "revisit.csv",
                "timing.csv",
                "composite.csv",
                "acquisitions.csv",
                "dates.csv",
                "masks.csv",
            )
        },
        "strictStats": stats["all"],
        "annual": annual,
        "offsets": offsets,
        "studies": studies,
    }
    OUT.mkdir(exist_ok=True)
    index = Path("frontend/src/atlas/evidence-index.json")
    tiles = Path("frontend/scripts/evidence-tiles.json")
    previous = json.loads(index.read_text())["files"] if index.exists() else {}
    if tiles.exists():
        previous.update(json.loads(tiles.read_text()))
    for name, blob in assets.items():
        (OUT / name).write_bytes(blob)
    index.write_text(json.dumps(edition, indent=2) + "\n")
    tiles.write_text(
        json.dumps(
            {k: v for k, v in manifest.items() if k.startswith("nbr-")}, indent=2
        )
        + "\n"
    )
    # Remove only obsolete generated blobs named and verified by the previous manifest.
    for key, digest in previous.items():
        path = OUT / f"{key}-{digest[:16]}.bin"
        if (
            path.name not in assets
            and path.parent == OUT
            and path.is_file()
            and hashlib.sha256(read(path)).hexdigest() == digest
        ):
            path.unlink()
    print(totals, sum(map(len, assets.values())), "compressed bytes")


if __name__ == "__main__":
    build()
