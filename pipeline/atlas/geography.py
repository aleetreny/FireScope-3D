"""Prepare the offline atlas base from pinned Natural Earth 1:50m archives."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import json
import subprocess
from zipfile import ZipFile

from PIL import Image
import shapefile
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw/context"
OUT = ROOT / "data/processed/geography"


def archive(path, checksum):
    file = RAW / (path.split("/")[-1] + ".zip")
    if not file.exists():
        subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", str(file),
                        "https://naturalearth.s3.amazonaws.com/" + path + ".zip"], check=True)
    if sha256(file.read_bytes()).hexdigest() != checksum:
        raise ValueError(f"Unrecognized revision of {path}")
    return file


def borders():
    path = archive("50m_cultural/ne_50m_admin_0_countries", "5fed433373581fa648920435f937d95f2d3c0200e067409c6478dcdf1b853139")
    with shapefile.Reader(str(path)) as reader:
        for rec in reader.iterShapeRecords():
            props = rec.record.as_dict()
            yield props, shape(rec.shape.__geo_interface__)


def build():
    RAW.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    entries = []
    for p, geom in borders():
        rings = []
        for poly in getattr(geom, "geoms", [geom]):
            rings.append([[round(x, 3), round(y, 3)] for x, y in poly.simplify(.032).exterior.coords])
        entries.append([p["NAME"], p["LABEL_X"], p["LABEL_Y"], p["LABELRANK"], rings])
    places = archive("50m_cultural/ne_50m_populated_places_simple", "a6ebb4be4672de4cd2b94b04cdc9a1bd5a5cb684d28c0e75f535152e5f07a296")
    with shapefile.Reader(str(places)) as reader:
        cities = [[row.name, round(row.longitude, 3), round(row.latitude, 3), row.pop_max] for row in reader.iterRecords()]
    (OUT / "map.json").write_text(json.dumps({"countries": sorted(entries, key=lambda x: x[3]),
        "cities": sorted(cities, key=lambda x: -x[3])}, ensure_ascii=False, separators=(",", ":")))
    raster = archive("50m_raster/NE2_50M_SR_W", "7e0e07089b699a3cccad98dd1b2446390d8e3f8c5006359d477a329cebcafaa9")
    with ZipFile(raster) as z:
        img = Image.open(BytesIO(z.read("NE2_50M_SR_W/NE2_50M_SR_W.tif")))
        img.resize((5400, 2700), Image.Resampling.LANCZOS).save(OUT / "relief.jpg", quality=85, optimize=True)


if __name__ == "__main__":
    build()
