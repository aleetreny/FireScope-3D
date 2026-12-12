"""Published CEMS version chronology within a fixed rectangle, without a final-scar mask."""
import json
from pathlib import Path

from pyproj import Transformer
from shapely import box, make_valid, union_all
from shapely.geometry import shape
from shapely.ops import transform

from .enrich import OUT, ROOT, dump, height

RAW = ROOT / "data/raw/larouco/ems"
BBOX = [-7.30984, 42.23138, -6.78709, 42.60866]
WINDOW = box(*BBOX)
PROJECT = Transformer.from_crs(4326, 25829, always_xy=True).transform
RETURN = Transformer.from_crs(25829, 4326, always_xy=True).transform


def rings(geometry):
    simplified = transform(RETURN, geometry.simplify(36))
    def flatten(geom):
        if geom.geom_type == "Polygon":
            if not geom.is_empty:
                for ring in [geom.exterior, *geom.interiors]:
                    yield [[round(x, 5), round(y, 5)] for x, y in ring.coords]
        elif hasattr(geom, "geoms"):
            for part in geom.geoms:
                yield from flatten(part)
    return list(flatten(simplified))


def product_fields(folder, label):
    matches = list(folder.glob(f"*_{label}_*.json"))
    if not matches and label == "notAnalysedA":
        return union_all([])
    doc = json.loads(matches[0].read_text())
    assert doc["crs"]["properties"]["name"].endswith("CRS84")
    pieces = []
    for f in doc["features"]:
        if label == "observedEventA" and f["properties"].get("notation") != "Burnt area":
            continue
        if not f["geometry"]:
            continue
        geom = make_valid(shape(f["geometry"]))
        if WINDOW.intersects(geom):
            pieces.append(geom.intersection(WINDOW))
    return transform(PROJECT, union_all(pieces))


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    activation = json.loads((RAW / "activation.json").read_text())["results"][0]
    aoi = next(a for a in activation["aois"] if a["number"] == 1)
    steps = []
    delivery_times = {}
    window = transform(PROJECT, WINDOW)
    for item in aoi["products"]:
        if item["type"] != "DEL":
            continue
        stem = Path(item["downloadPath"]).stem
        delivery_times[stem] = item["version"]["deliveryTime"] + "Z"
        folder = RAW/"x"/stem
        burned = product_fields(folder, "observedEventA")
        seen = product_fields(folder, "imageFootprintA").difference(product_fields(folder, "notAnalysedA"))
        steps.append(dict(time=max(i["acquisitionTime"] for i in item["images"])+"Z",
                          ha=round(burned.area/1e4, 1), rings=rings(burned),
                          missing=rings(window.difference(seen)), seen=round(seen.area/window.area, 4),
                          source=stem, delivered=item["version"]["deliveryTime"].split(".")[0]+"Z"))
    steps.sort(key=lambda s: s["time"])
    assert len(steps) == 10 and all(s["delivered"] >= s["time"] for s in steps)
    # Restore subsecond precision for clients of the immutable whole-second edition.
    (ROOT / "frontend/src/atlas/ourense-delivery.json").write_text(
        json.dumps(delivery_times, indent=2) + "\n", encoding="utf-8"
    )
    dump(OUT/"ourense-maps.json", dict(steps=steps))
    dump(OUT/"ourense.json", dict(bbox=BBOX, terrain=height(BBOX, OUT/"ourense.png")))
    print([(s["time"], s["ha"], s["seen"]) for s in steps])


if __name__ == "__main__":
    main()
