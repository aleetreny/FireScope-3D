"""An independent fallback for the atlas globe and the footprints with context rasters."""

import json
import math
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path

from PIL import Image

from pipeline.atlas.enrich import download

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / "frontend/public/atlas"
OUTPUT = ROOT / "data/cache/v2/relief"
URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/"


def covered(bounds, level):
    def index(lon, lat):
        scale = 2**level
        return (
            int((lon + 180) / 360 * scale),
            int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * scale),
        )

    west, south, east, north = bounds
    left, top = index(west, north)
    right, bottom = index(east, south)
    return {
        (level, x, y) for x in range(left, right + 1) for y in range(top, bottom + 1)
    }


def requested():
    # Complete low zooms prevent a dependency outage disabling all relief at startup.
    needed = {(z, x, y) for z in range(5) for x in range(2**z) for y in range(2**z)}
    targets = {}
    for p in (PUBLIC / "context").glob("*.png"):
        item = json.loads(p.with_suffix(".json").read_bytes())
        targets[p.stem] = (item["bbox"], item["terrain"]["zoom"])
    for case in json.loads((PUBLIC / "lab/gofer/index.json").read_bytes())["records"]:
        terrain = json.loads(
            (PUBLIC / "lab/gofer" / case["id"] / "terrain.json").read_bytes()
        )
        targets[case["id"]] = (case["bbox"], terrain["zoom"])
    for p in (PUBLIC / "effis-scenes").glob("*/index.json"):
        targets["effis-" + p.parent.name] = (json.loads(p.read_bytes())["bbox"], 14)
    if len(targets) < 288:
        raise ValueError("Incomplete study footprints")
    for box, z in targets.values():
        for level in range(5, z + 1):
            needed.update(covered(box, level))
    return sorted(needed), targets


def tile(coords):
    name = "/".join(map(str, coords))
    path = download(URL + name + ".png", "tiles")
    with Image.open(path) as img:
        if img.size != (256, 256) or img.convert("RGBA").getextrema()[3] != (255, 255):
            raise ValueError(name)
    return name, path.read_bytes()


def build():
    OUTPUT.mkdir(exist_ok=True, parents=True)
    keys, targets = requested()
    print(
        len(keys), "terrain tiles across", len(targets), "study footprints", flush=True
    )
    lookup = {}
    path = OUTPUT / "tiles.part"
    with ThreadPoolExecutor(max_workers=5) as pool, path.open("wb") as stream:
        for key, data in pool.map(tile, keys):
            lookup[key] = [stream.tell(), len(data), sha256(data).hexdigest()]
            stream.write(data)
            if len(lookup) % 300 == 0:
                print(len(lookup), stream.tell(), flush=True)
    path.replace(OUTPUT / "tiles.bin")
    manifest = {
        "source": URL,
        "credit": "https://github.com/tilezen/joerd/blob/master/docs/attribution.md",
        "encoding": "Terrarium",
        "tileSize": 256,
        "targets": targets,
        "tiles": lookup,
    }
    (OUTPUT / "index.json").write_text(
        json.dumps(manifest, sort_keys=True, separators=(",", ":"))
    )
    print("Archived", len(lookup), "validated tiles")


if __name__ == "__main__":
    build()
