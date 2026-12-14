"""Reconcile the immutable payload, analytical registry and Atlas indexes."""

import gzip
import json
import os
from collections import Counter, defaultdict
from hashlib import file_digest
from pathlib import Path

import duckdb
import numpy as np
import shapely as sh
from PIL import Image
from rasterio.features import rasterize
from rasterio.transform import from_bounds

from pipeline.contracts_v2 import capabilities

if not __debug__:
    raise RuntimeError("Assertions are required")
root = Path(os.environ.get("ATLAS_DATA", "data/cache/staged"))
atlas = root / "atlas"
gis = Path(os.environ.get("ATLAS_GIS", "data/cache/v2/gis"))
out = Path(os.environ.get("QA_OUT", "data/cache/consolidacion/current"))
out.mkdir(parents=True, exist_ok=True)
counts = Counter()


def read(p):
    b = p.read_bytes()
    return json.loads(gzip.decompress(b) if b[:2] == b"\x1f\x8b" else b)


def digest(p):
    with p.open("rb") as f:
        return file_digest(f, "sha256").hexdigest()


def assets():
    manifest = atlas / "open/manifest.json.gz"
    assert digest(manifest) == read(Path("infra/data-base.json"))["manifestSha256"]
    seen = set()
    for item in read(manifest)["assets"]:
        p = root / item["path"]
        assert p not in seen and p.is_relative_to(root)
        seen.add(p)
        assert p.stat().st_size == item["bytes"] and digest(p) == item["sha256"], p
    counts["verified assets"] = len(seen)


def hourly():
    for r in read(atlas / "lab/gofer/index.json")["records"]:
        folder = atlas / "lab/gofer" / r["id"]
        steps = read(folder / "steps.json")
        assert r["steps"] == len(steps) > 1
        seq = np.fromfile(folder / "changes.bin", dtype="<u4")
        on = np.zeros(r["width"] ** 2, dtype=bool)
        pos = total = 0
        for step in steps:
            ids = seq[pos : pos + step["count"]]
            assert len(np.unique(ids)) == len(ids) == step["count"]
            total += len(ids) - 2 * int(on[ids].sum())
            on[ids] = ~on[ids]
            assert total == step["cells"], (r["id"], step)
            pos += step["count"]
        assert pos == len(seq)
        counts["hourly changes"] += pos
        counts["hourly steps"] += len(steps)
        yield {**r, "collection": "gofer"}


def studied():
    for name in ("euro-atlas", "spain-atlas"):
        for r in read(atlas / name / "index.json"):
            if r["steps"]:
                d = read(atlas / name / r["file"])
                assert r["steps"] == len(d["steps"])
                for step in d["steps"]:
                    assert step.get("rings") and step["ha"] >= 0, r["id"]
                    assert all(len(a) >= 3 for a in step["rings"]), r["id"]
                counts["vector maps"] += r["steps"]
            yield {**r, "collection": "spain" if name.startswith("spain") else "europe"}
    d = read(atlas / "context/ourense-maps.json")
    assert len(d["steps"]) > 1
    yield {"id": "ourense", "steps": len(d["steps"]), "collection": "europe"}
    for key in ("larouco-2025-08", "pinhao-2019-03-01"):
        archive = read(root / "incidents" / key / "observations.json")
        steps = [
            r
            for r in archive["features"]
            if r["properties"]["classification"]
            in ("ground_truth_burned", "external_perimeter")
        ]
        assert len(steps) > 1 and all(r["geometry"]["coordinates"] for r in steps)
        yield {
            "id": key,
            "steps": len(steps),
            "collection": "incident",
            "videoFrames": key.startswith("pinhao"),
        }


def effis():
    # The GIS anchor is computed on the original. The web anchor uses the
    # largest displayed part. Check each against its own definition.
    from pipeline.atlas.effis import CHECK, RAW, display, projected, pyogrio

    raw = RAW / "effis.zip"
    assert digest(raw) == CHECK
    source = pyogrio.read_dataframe(f"{raw}!effis_layer/modis.ba.poly.shp")
    areas = projected(source)
    full = {
        str(r.id): (areas[r.Index], r.geometry, int(float(r.AREA_HA)))
        for r in source.itertuples()
    }

    with Path(
        os.environ.get("EFFIS_PROFILES", "data/cache/effis-profiles/profiles.jsonl")
    ).open() as f:
        originals = {r["id"]: r for r in map(json.loads, f)}
    groups = defaultdict(list)
    for row in read(atlas / "effis/index.json"):
        groups[row[-1]].append(row)
    for group, rows in groups.items():
        contours = read(atlas / f"effis/{group}.json")
        profiles = read(atlas / f"effis-profiles/{group}.json")
        for row in rows:
            key = row[0]
            prof = profiles.pop(key)
            assert originals.pop(key) == prof, key
            assert [prof["first"][:10], prof["last"][:10]] == row[4:6], key
            if prof["firms"] is None:
                counts["FIRMS incomplete"] += 1
            elif not prof["firms"]:
                counts["FIRMS zero"] += 1
            else:
                counts["FIRMS observations"] += sum(f[1] for f in prof["firms"])
            shape, original, published = full.pop(key)
            if shape.area < 1:
                point = original.representative_point()
                expected = []
            else:
                try:
                    point, expected, err = display(shape)
                except ValueError:
                    point, expected, err = display(shape, precision=10)
                assert err <= 0.02, key
            assert row[6] == (
                published or (round(shape.area / 10000, 6) if expected else 0)
            )
            assert row[7:9] == [round(point.x, 7), round(point.y, 7)], key
            assert contours.pop(key) == expected, key
            if row[6]:
                rings = expected
                assert rings and all(len(r) >= 3 for r in rings), key
            yield {
                "id": "effis-" + key,
                "steps": int(bool(row[6])),
                "collection": "effis",
                "lon": row[7],
                "lat": row[8],
            }
        assert not profiles and not contours, (group, list(contours)[:4])
    assert not originals and not full


def optical_pairs():
    """Recount the downloadable support using the published files only."""
    files = {r["id"]: r["file"] for r in read(atlas / "euro-atlas/index.json")}
    for path in sorted((atlas / "lab").glob("*/spectral.json")):
        item = read(path)
        key = path.parent.name
        meta = read(path.parent / "analysis.json")
        bounds = read(atlas / "context" / f"{key}.json")["bbox"]
        steps = read(atlas / "euro-atlas" / files[key])["steps"]
        polygon = sh.build_area(sh.MultiLineString(steps[-1]["rings"]))
        mask = rasterize(
            [(polygon, 1)],
            out_shape=(512, 512),
            transform=from_bounds(*bounds, 512, 512),
            dtype="uint8",
        ).astype(bool)
        with Image.open(path.parent / "dnbr.png") as image:
            codes = np.asarray(image)
        assert codes.shape == mask.shape, key
        assert mask.sum() == item["mappedPixels"], key
        assert np.count_nonzero(mask & (codes != 0)) == item["validPixels"], key
        for i, side in enumerate(("image", "after")):
            assert meta[side]["date"] == item["dates"][i], key
            assert meta[side]["source"] == item["source"] and meta[side]["products"], key
        counts["pairs"] += 1
        counts[item["source"]] += 1
        counts["paired pixels"] += item["validPixels"]
        counts["outline pixels"] += item["mappedPixels"]
    assert counts["pairs"] == 256


def main():
    assets()
    optical_pairs()
    index = {
        k: (src, x, y)
        for k, src, x, y in duckdb.execute(
            "select id,source,lon,lat from read_parquet(?)",
            [str(gis / "index.parquet")],
        ).fetchall()
    }
    expected = len(index)
    alias = set()
    for stream in (studied(), hourly(), effis()):
        for row in stream:
            key = row["id"]
            if key.startswith("es-effis-"):
                assert key not in alias and key[3:] in index
                alias.add(key)
                continue
            _src, x, y = index.pop(key)
            assert x is not None and y is not None, key
            if row["collection"] == "effis":
                counts["distinct representative anchors"] += int(
                    (row["lon"], row["lat"]) != (x, y)
                )
            elif "lon" in row:
                assert abs(row["lon"] - x) + abs(row["lat"] - y) < 0.001, key
            policy = capabilities(
                lon=x,
                lat=y,
                collection=row["collection"],
                steps=row["steps"],
                videoFrames=row.get("videoFrames", False),
            )
            counts[policy.get("sequence", policy["mode"])] += 1
    actual = Counter(t[0] for t in index.values())
    regional = read(out / "regional-final.json")
    assert actual == {k: r["total"] for k, r in regional["sources"].items()}
    counts["aliases"] = len(alias)
    counts["canonical local"] = expected
    counts["local outside regional"] = expected - len(index)
    counts["regional"] = len(index)
    print(counts)
    (out / "catalogue.json").write_text(json.dumps(counts, indent=2))


if __name__ == "__main__":
    main()
