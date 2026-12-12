"""Rebuild the small regional zoom index from Mapterhorn's public archive list."""

import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SNAPSHOT = ROOT / "data/processed/terrain/urls.json"
INDEX = ROOT / "frontend/src/atlas/map/dem-index.json"
PIN = "6824004ca43c0e15f7476fafa8b9bf5b96fe15a954b58f41a6649f4e3d458aff"


def encode(raw: bytes) -> str:
    if hashlib.sha256(raw).hexdigest() != PIN:
        raise ValueError("Review upstream version, licence, max_zoom and archive coverage before repinning")
    data = json.loads(raw)
    regions = {}
    for item in data["items"]:
        if item["name"] == "planet.pmtiles":
            if item["max_zoom"] != 12:
                raise ValueError("Unexpected global coverage")
            continue
        z, x, y = map(int, item["name"].removesuffix(".pmtiles").split("-"))
        if not (z == 6 and 0 <= x < 64 and 0 <= y < 64 and 12 < item["max_zoom"] <= 18):
            raise ValueError(item["name"])
        key = str(y * 64 + x)
        if key in regions:
            raise ValueError("Duplicate coverage key")
        regions[key] = item["max_zoom"]
    return json.dumps(dict(edition=data["version"], regions=regions), separators=(",", ":")) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, default=SNAPSHOT, nargs="?")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    output = encode(args.manifest.read_bytes())
    if args.check:
        if INDEX.read_text() != output:
            raise SystemExit("Elevation index differs from the pinned snapshot")
    else:
        INDEX.write_text(output)
    print("Verified", len(json.loads(output)["regions"]), "regional ceilings")
