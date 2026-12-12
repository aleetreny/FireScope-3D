"""Preserve MODIS final rings for the entire annual point register, aligned by ordinal."""

from concurrent.futures import ThreadPoolExecutor
import gzip
from hashlib import sha256
import json
from pathlib import Path
import shutil
import subprocess
from zipfile import ZipFile, ZipInfo

from .build import acquire, CACHE, OUT, YEARS

HERE = CACHE.parent / "global-geometry"
KEYS = ("count", "components", "holes", "edges", "wkb", "maxErrorCells")


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def build(year):
    origin = acquire(f"globfire_{year}.gpkg.gz")
    points = CACHE / "points" / f"{year}.bin"
    annual = HERE / f"{year}.gpkg"
    raw = HERE / f"{year}.raw"
    packed = HERE / f"{year}.bin"
    with gzip.open(origin) as src, annual.open("wb") as file:
        shutil.copyfileobj(src, file, length=1024**2)
    try:
        data = subprocess.check_output(
            [str(HERE / "chains"), str(annual), str(points), str(raw)], text=True
        )
    finally:
        annual.unlink(missing_ok=True)
    stats = dict(zip(KEYS, map(json.loads, data.split()), strict=True))
    assert (
        stats["count"]
        == points.stat().st_size // 16
        == sum(r[2] for r in json.loads((OUT / f"{year}.json").read_bytes())["grid"])
    )
    packed.write_bytes(gzip.compress(raw.read_bytes(), compresslevel=9, mtime=0))
    assert gzip.decompress(packed.read_bytes()) == raw.read_bytes()
    raw.unlink()
    print(year, stats["count"], stats["wkb"], packed.stat().st_size, flush=True)
    return dict(
        year=year,
        **stats,
        sha256=digest(packed),
        pointsSHA256=digest(points),
        bytes=packed.stat().st_size,
    )


def main():
    HERE.mkdir(exist_ok=True, parents=True)
    subprocess.run(
        [
            "c++",
            "-O3",
            "-std=c++17",
            str(Path(__file__).with_suffix(".cpp")),
            "-lsqlite3",
            "-o",
            str(HERE / "chains"),
        ],
        check=True,
    )
    with ThreadPoolExecutor(5) as pool:
        stats = list(pool.map(build, YEARS))
    index = dict(
        version="FLA1",
        source="European Commission JRC / GWIS · GlobFire · MODIS MCD64A1 C6.1",
        years=stats,
    )
    (HERE / "index.json").write_text(json.dumps(index, separators=(",", ":")))
    path = HERE / "shapes.zip"
    with ZipFile(path, "w") as out:
        for file in ["index.json"] + [f"{y}.bin" for y in YEARS]:
            out.writestr(ZipInfo(file, date_time=(2026, 12, 12, 0, 0, 0)), (HERE / file).read_bytes())
    print({key: sum(row[key] for row in stats) for key in KEYS[:-1]})
    print(path.stat().st_size, digest(path))


if __name__ == "__main__":
    main()
