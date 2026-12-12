"""Mirror the complete public FIRMS yearly country archive, independently of its event matches."""

import csv
import json
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from hashlib import file_digest
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw/chronicle"
OUT = ROOT / "data/cache/chronicle"
HOST = "https://firms.modaps.eosdis.nasa.gov/data/country/"
MIRROR = RAW / "firms"


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def get(entry):
    file = entry["filename"]
    sensor, year, _ = file.split("_", 2)
    url = f"{HOST}{sensor}/{year}/{file}"
    path = MIRROR / file
    tmp = path.with_suffix(".part")
    if tmp.exists() and tmp.stat().st_size >= int(entry["size"]):
        tmp.unlink()
    if path.is_file():
        cmd = ["curl", "-fsSI", "--retry", "3", url]
    else:
        cmd = [
            "curl",
            "-fsS",
            "--max-time",
            "1200",
            "--retry",
            "4",
            "-C",
            "-",
            "-D",
            "-",
            "-o",
            str(tmp),
            url,
        ]
    headers = subprocess.check_output(cmd).decode()
    expected = re.findall(r"(?im)^x-amz-meta-sha256: ([a-f0-9]{64})", headers)
    blob = path if path.exists() else tmp
    sha = digest(blob)
    if not expected or sha != expected[-1] or blob.stat().st_size != int(entry["size"]):
        tmp.unlink(missing_ok=True)
        raise ValueError(file + " digest or size mismatch")
    with ZipFile(blob) as z:
        files = {
            Path(f.filename).name: f.file_size for f in z.infolist() if f.filename.endswith(".csv")
        }
        assert len(files) == sum(f.filename.endswith(".csv") for f in z.infolist())
    if not path.exists():
        tmp.replace(path)
    print(file, len(files), flush=True)
    return dict(
        sensor=sensor, year=int(year), url=url, sha256=sha, bytes=path.stat().st_size, files=files
    )


def main():
    MIRROR.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    index = RAW / "firms.csv"
    if not index.exists():
        subprocess.run(
            ["curl", "-fsS", "--retry", "4", HOST + "yearly_summary_files.txt", "-o", str(index)],
            check=True,
        )
    with index.open() as src:
        items = list(csv.DictReader(src))
    zips = [r for r in items if r["filename"].endswith("all_countries.zip")]
    zips.sort(key=lambda r: (r["filename"].split("_")[0] != "modis", -int(r["filename"].split("_")[1])))
    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(get, zips))
    countries = {row["filename"]: int(row["size"]) for row in items if row["filename"].endswith(".csv")}
    included = {k: n for r in results for k, n in r["files"].items()}
    if len(included) != sum(len(r["files"]) for r in results) or len(countries) != sum(
        row["filename"].endswith(".csv") for row in items
    ):
        raise ValueError("Duplicate country filename")
    report = dict(
        indexSHA256=digest(index),
        source=HOST + "yearly_summary_files.txt",
        archives=results,
        missing=sorted(countries.keys() - included.keys()),
        extra=sorted(included.keys() - countries.keys()),
        changed=sorted(k for k in countries.keys() & included.keys() if countries[k] != included[k]),
    )
    (OUT / "firms.json").write_text(json.dumps(report, separators=(",", ":")))
    if any(report[key] for key in ("missing", "extra", "changed")):
        raise ValueError("Inconsistent archive. Review firms.json")
    print(len(countries), len(included), {k: len(report[k]) for k in ("missing", "extra", "changed")})


if __name__ == "__main__":
    main()
