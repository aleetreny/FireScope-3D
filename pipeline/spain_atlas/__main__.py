"""Build the static Spanish atlas with python -m pipeline.spain_atlas."""
import argparse
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from itertools import chain
from .display import display, encode

from .catalogue import bombers, effis
from .egif import points
from .sources import OUT, RAW, digest, reports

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
