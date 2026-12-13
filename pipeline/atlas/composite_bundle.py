"""Package only accepted third-pass grids, then check the ZIP independently."""

import argparse
import csv
import hashlib
import io
import json
import zipfile
from collections import defaultdict
from pathlib import Path

import numpy as np
from rasterio.io import MemoryFile

CACHE = Path("data/cache/evidence-v5")
PUBLIC = Path("frontend/public/evidence")
TABLES = ("composite.csv", "acquisitions.csv", "dates.csv", "masks.csv")
ZONES = ("common", "control", "only_world", "only_regional")
README = """Fireline Atlas · Tercer pase óptico · V5

En QGIS abre los GeoTIFF de science/. El índice science/files.csv enlaza cada
archivo con composite.csv por record. El identificador de GlobFire es year + event.
Los cruces son candidatos por tiempo y espacio. El cambio espectral por sí solo
no confirma identidad, causa, fecha de ignición ni severidad del incendio.

composite.csv incluye la selección completa del tercer pase. Solo measured tiene
mapa. poor_coverage indica cobertura insuficiente y date_extent una ventana
conjunta de más de 120 días. Una celda sin medición no representa cambio cero.

GeoTIFF en EPSG:4326, bandas Float32 sobre la cuadrícula de análisis.
1. dNBR = NBR anterior menos NBR posterior. NaN cuando falta una lectura.
2 y 3. Índice de escena anterior y posterior desde 1, con 0 si falta la lectura.
4. Zona 0 exterior, 1 común, 2 anillo de control, 3 solo GlobFire, 4 solo regional.
Contraste = mediana de la banda 1 en zona 1 menos mediana en zona 2. Cada zona
debe tener al menos 20 celdas válidas y el 50 % de cobertura. El CSV redondea
las medianas a seis decimales antes de restarlas. El TIFF almacena Float32.

acquisitions.csv registra aportaciones a celdas con ambas lecturas dentro de
las cuatro zonas. Unir por record + side (before, after) + slot. Los identificadores
de todas las escenas intentadas están en las etiquetas slot_N de las bandas 2 y 3.
dates.csv desglosa las combinaciones de días en las zonas común y de control.
masks.csv incluye también pruebas de sensibilidad de Sentinel-2 del pase anterior.
Las clases se revisaron con una segunda extracción más fina, manteniendo fijas las
reflectancias. Las mediciones sin cobertura suficiente en esa prueba se excluyen.

Datos ópticos de USGS Landsat Collection 2 Level-2 y Copernicus Sentinel-2 L2A
modificados. Acceso mediante Microsoft Planetary Computer. Geometrías derivadas
de JRC GlobFire y los archivos regionales identificados en la columna source.
El ZIP contiene derivados y trazabilidad, sin los recortes de las bandas de origen.
SHA256SUMS incluye todos los archivos salvo el propio listado.
"""


def digest(data):
    return hashlib.sha256(data).hexdigest()


def rows(data):
    return list(csv.DictReader(io.StringIO(data.decode("utf-8"))))


def check_grid(data, row, file, shots):
    """Recompute published statistics and sensor attribution using just the TIFF."""
    record = row["record"]
    with MemoryFile(data) as mem, mem.open() as src:
        if (
            src.crs.to_epsg() != 4326
            or src.shape != (int(row["height"]), int(row["width"]))
            or any(
                src.tags()[key] != row[key]
                for key in ("record", "year", "event", "family")
            )
        ):
            raise ValueError(f"{record}: grid or record mismatch")
        delta, before, after, zone = src.read()
        names = {"before": src.tags(2), "after": src.tags(3)}
    valid = np.isfinite(delta)
    slots = np.stack((before, after))
    if (
        not np.isin(zone, np.arange(5)).all()
        or not np.isin(slots, np.arange(9)).all()
        or digest(slots.astype("uint8").tobytes()) != file["index_sha256"]
        or not np.array_equal(valid, (before > 0) & (after > 0))
    ):
        raise ValueError(f"{record}: invalid cell or source indices")
    for code, name in enumerate(ZONES, 1):
        area = zone == code
        values = delta[area & valid]
        enough = values.size >= max(20, area.sum() / 2)
        published = row[name + "_median"]
        if (
            area.sum() != int(row[name + "_total"])
            or values.size != int(row[name + "_valid"])
            or enough != bool(published)
            or (enough and abs(float(np.median(values)) - float(published)) > 1e-6)
        ):
            raise ValueError(f"{record}: inconsistent {name} statistics")
    contrast = float(row["common_median"]) - float(row["control_median"])
    if round(contrast, 6) != float(row["contrast"]):
        raise ValueError(f"{record}: inconsistent contrast")
    for side, field in (("before", before), ("after", after)):
        selected = [s for s in shots if s["side"] == side]
        used = np.unique(field[valid & (zone > 0)])
        if sorted(int(s["slot"]) for s in selected) != used.tolist():
            raise ValueError(f"{record}: missing or duplicate {side} scenes")
        for s in selected:
            hit = valid & (field == int(s["slot"]))
            counts = np.bincount(zone[hit].astype(int), minlength=5)[1:]
            if names[side]["slot_" + s["slot"]] != s["id"] or counts.tolist() != [
                int(s[z]) for z in ZONES
            ]:
                raise ValueError(f"{record}: inconsistent {side} attribution")


def verify(path):
    with zipfile.ZipFile(path) as archive:
        manifest = archive.read("SHA256SUMS").decode().splitlines()
        hashes = {line[66:]: line[:64] for line in manifest}
        measurements = rows(archive.read("composite.csv"))
        good = {r["record"]: r for r in measurements if r["status"] == "measured"}
        files = rows(archive.read("science/files.csv"))
        shots = defaultdict(list)
        for s in rows(archive.read("acquisitions.csv")):
            shots[s["record"]].append(s)
        if (
            sorted(r["record"] for r in files) != sorted(good)
            or shots.keys() != good.keys()
        ):
            raise ValueError("Incomplete set of measurements")
        expected = {*TABLES, "README.txt", "science/files.csv"}
        for f in files:
            key = f["record"]
            name = "science/" + digest(key.encode())[:20] + ".tif"
            data = archive.read(name)
            if name != "science/" + f["filename"] or digest(data) != f["sha256"]:
                raise ValueError(f"{key}: corrupt grid")
            check_grid(data, good[key], f, shots[key])
            expected.add(name)
        if (
            sorted(archive.namelist()) != sorted(expected | {"SHA256SUMS"})
            or len(manifest) != len(expected)
            or hashes.keys() != expected
            or any(digest(archive.read(k)) != v for k, v in hashes.items())
        ):
            raise ValueError("Archive inventory or checksum mismatch")
        return len(files)


def build():
    pins = json.loads(Path("frontend/src/atlas/evidence-index.json").read_text())[
        "reviewFiles"
    ]
    output = CACHE / "fireline-optical-v5.zip"
    tmp = output.with_suffix(".zip.tmp")
    checks = []
    with zipfile.ZipFile(tmp, "w") as archive:

        def add(name, data):
            entry = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            if not name.endswith(".tif"):
                entry.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(entry, data)
            checks.append(f"{digest(data)}  {name}\n")

        add("README.txt", README.encode())
        for name in TABLES:
            content = (PUBLIC / name).read_bytes()
            if digest(content) != pins[name]:
                raise ValueError(f"Different web edition for {name}")
            add(name, content)
        index = (CACHE / "science/files.csv").read_bytes()
        add("science/files.csv", index)
        for f in rows(index):
            name = "science/" + digest(f["record"].encode())[:20] + ".tif"
            add(name, (CACHE / name).read_bytes())
        add("SHA256SUMS", "".join(checks).encode())
    n = verify(tmp)
    tmp.replace(output)
    print(f"{n} GeoTIFFs verified · {output} · {digest(output.read_bytes())}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--verify", type=Path, help="Check an existing ZIP instead of rebuilding"
    )
    args = parser.parse_args()
    if args.verify:
        print(f"{verify(args.verify)} GeoTIFFs verified")
    else:
        build()
