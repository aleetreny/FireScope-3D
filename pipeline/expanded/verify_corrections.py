"""Verify committed groups against GeoParquet and the independent regional QA census.

python -m pipeline.expanded.verify_corrections --gis PATH/v2/gis
To check selection against an independent census, also pass --audit PATH/qa-regions.
"""
import argparse
import csv
import json
import subprocess
from pathlib import Path

import pyproj
import shapely as sh

from .corrections import FRONTEND, read, selected

PROJECT = pyproj.Transformer.from_crs(4326, 6933, always_xy=True).transform


def hectares(g):
    return sh.transform(g, PROJECT, interleaved=False).area / 10000


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--audit", type=Path)
    parser.add_argument("--gis", type=Path, required=True)
    args = parser.parse_args()
    wanted = selected(args.audit, args.gis)
    cmd = ["node", "--experimental-strip-types", FRONTEND / "scripts/expanded-corrections-test.mjs", "--emit"]
    drawn = {}
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as node:
        for line in node.stdout:
            rid, feature = json.loads(line)
            drawn[rid] = sh.from_geojson(json.dumps(feature))
        assert node.wait() == 0
    assert drawn.keys() == set.union(*wanted.values())
    if args.audit:
        with (args.audit / "topology.csv").open() as f:
            assert all(r["id"] in drawn for r in csv.DictReader(f))
        with (args.audit / "areas.csv").open() as f:
            for r in csv.DictReader(f):
                if float(r["source_ha"]) >= 100 and abs(float(r["projected_ratio"]) - 1) > .2:
                    assert r["id"] in drawn, r["id"]
    examples = {
        "au-v4-73803", "au-v4-74948", "au-v4-116393", "au-v4-244698", "au-v4-343092",
        "au-v4-342260", "au-v4-342157", "au-v4-336064", "feds-CONUS|15516.0|2026-05-25T12:00:00",
        "ca-NFDB_poly_2021to2024_20250630-5598", "EMSR765_AOI14_DEL_PRODUCT_v1",
    }
    ratios = []
    substantial = 0
    for rid, wkb, x, y in read(args.gis, wanted):
        src = sh.from_wkb(wkb)
        g = drawn.pop(rid)
        assert g.is_valid and g.area > 0, (rid, sh.is_valid_reason(g))
        for p in (sh.Point(x, y), sh.Point(round(x, 6), round(y, 6))):
            assert not src.covers(p) or g.covers(p), rid
        assert max(abs(a - b) for a, b in zip(src.bounds, g.bounds)) <= .04, rid
        parts = sh.get_parts(src)
        large = parts[sh.area(parts) >= .00008]
        sh.prepare(g)
        assert sh.intersects(g, large).all(), rid
        substantial += len(large)
        original, mapped = hectares(src), hectares(g)
        ratio = mapped / original
        assert .90 <= ratio <= 1.10, (rid, original, mapped, ratio)
        ratios.append(ratio)
        if rid in examples:
            print(f"{rid}: {mapped:.6g} / {original:.6g} ha ({ratio:.2%})")
            examples.remove(rid)
    assert not examples and not drawn
    print(f"Validated {len(ratios)} records and {substantial} substantial components. EPSG:6933 area ratios {min(ratios):.3%}–{max(ratios):.3%}")


if __name__ == "__main__":
    main()
