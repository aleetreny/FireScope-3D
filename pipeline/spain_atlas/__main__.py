"""Build the static Spanish atlas with python -m pipeline.spain_atlas."""
import argparse
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json
from itertools import chain
from math import sqrt

import shapely as sh
from pyproj import Transformer

from .catalogue import bombers, effis
from .egif import points
from .sources import OUT, RAW, digest, reports

TO_WGS = Transformer.from_crs(3035, 4326, always_xy=True).transform
TO_METRES = Transformer.from_crs(4326, 3035, always_xy=True).transform


def display(geom, precision=6):
    # Tolerance in metres. Retry at higher resolution if net area changes by >2%.
    tolerance = min(95, sqrt(geom.area) * .012)
    for scale in (1, .5, .25, .125, 0):
        simple = geom.simplify(tolerance * scale, preserve_topology=True)
        wgs = sh.transform(simple, TO_WGS, interleaved=False)
        if not wgs.is_valid:
            if precision == 6:
                continue
            wgs = wgs.buffer(0)
        wgs = sh.set_precision(wgs, 10.0**-precision)
        back = sh.transform(wgs, TO_METRES, interleaved=False)
        error = abs(back.area / geom.area - 1)
        if wgs.is_valid and error <= .02:
            parts = sorted(sh.get_parts(sh.orient_polygons(wgs)), key=lambda p: -p.area)
            marker = parts[0].representative_point()
            rings = [sh.get_coordinates(ring).round(precision).tolist()
                     for part in parts for ring in sh.get_rings(part)]
            return marker, rings, error
    raise ValueError(f"Cannot simplify {geom.bounds}")


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def pack_cases(cases):
    with ZipFile(OUT / 'cases.zip', 'w') as z:
        for name in sorted(cases):
            z.writestr(ZipInfo(name,(2026,12,12,0,0,0)), cases[name], compress_type=ZIP_DEFLATED)


def build(verify):
    crosswalk = reports(verify)
    index = list(points())
    cases = {}
    max_error = 0
    for row, geom in chain(bombers(), effis()):
        marker, rings, error = display(geom)
        max_error = max(max_error, error)
        row.update(country="ES", steps=1, file=f"cases/{row['id']}.json",
                   lat=round(marker.y, 7), lon=round(marker.x, 7))
        if link := crosswalk.pop(row["id"], None):
            if (row["name"], row["start"][:4]) != (link["name"], link["year"]):
                raise ValueError(f"Stale report match {row['id']}")
            row["report"] = link["url"]
        cases[row["file"]] = encode({"steps": [dict(time=row["end"], ha=row["ha"], rings=rings)]})
        index.append(row)
    if crosswalk or len({r["id"] for r in index}) != len(index):
        raise ValueError("Unmatched report or duplicate ID")
    index.sort(key=lambda r: (r["start"], r["ha"], r["id"]), reverse=True)
    data = encode(index)
    total = len(data) + sum(map(len, cases.values()))
    if total > 30_000_000 or len(data) > 10_000_000:
        raise ValueError(f"Budget exceeded: {total} bytes")
    (OUT / "cases").mkdir(exist_ok=True, parents=True)
    for name, payload in cases.items():
        (OUT / name).write_bytes(payload)
    pack_cases(cases)
    (OUT / "index.json").write_bytes(data)
    for path in (OUT / "cases").glob("es-*.json"):
        if path.relative_to(OUT).as_posix() not in cases:
            path.unlink()
    for path in [RAW / "pericat.kml", RAW / "effis.zip", OUT / "index.json"]:
        print(path.name, digest(path))
    print(f"{len(index)} records, {len(cases)} outlines, {len(data)} index bytes, "
          f"{total} total bytes, maximum display area error {max_error:.5%}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify-reports", action="store_true", help="Check cached or fetched PDF hashes")
    build(parser.parse_args().verify_reports)
