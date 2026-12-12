"""Capture the live feed only. No requested dates, retrospective endpoint or overwrite mode."""

from __future__ import annotations

import argparse
import csv
import gzip
import io
import json
import math
import os
import tarfile
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from urllib.request import urlopen

from sdk.fireline_atlas import canonical, sha

SOURCE = "https://firms.modaps.eosdis.nasa.gov/data/active_fire/viirs-noaa20/csv/J1_VIIRS_C2_Global_24h.csv"
COLUMNS = [
    "latitude",
    "longitude",
    "bright_ti4",
    "scan",
    "track",
    "acq_date",
    "acq_time",
    "satellite",
    "confidence",
    "version",
    "bright_ti5",
    "frp",
    "daynight",
]
LIMIT = 100_000_000


def iso(t):
    return t.astimezone(UTC).isoformat().replace("+00:00", "Z")


def inspect_csv(body, received):
    if not body or len(body) > LIMIT:
        raise ValueError("Empty or oversized FIRMS feed")
    reader = csv.DictReader(io.StringIO(body.decode("utf-8-sig"), newline=""))
    if reader.fieldnames != COLUMNS:
        raise ValueError("Unknown NOAA-20 CSV schema")
    versions = set()
    count = 0
    times = set()
    for row in reader:
        if (
            None in row
            or None in row.values()
            or not row["version"]
            or row["satellite"] != "N20"
            or not -90 <= float(row["latitude"]) <= 90
            or not -180 <= float(row["longitude"]) <= 180
            or not math.isfinite(float(row["frp"]))
            or len(row["acq_time"]) != 4
        ):
            raise ValueError(f"Bad observation on line {reader.line_num}")
        versions.add(row["version"])
        times.add(
            row["acq_date"]
            + "T"
            + row["acq_time"][:2]
            + ":"
            + row["acq_time"][2:]
            + ":00Z"
        )
        count += 1
    if not count:
        raise ValueError("No rows, do not infer an absence of fire")
    dates = [datetime.fromisoformat(t) for t in times]
    if max(dates) > received or (received - max(dates)).total_seconds() > 86400:
        raise ValueError("Future or stale FIRMS acquisition")
    return {
        "records": count,
        "acquiredStart": iso(min(dates)),
        "acquiredEnd": iso(max(dates)),
        "versions": sorted(versions),
        "sha256": sha(body),
        "bytes": len(body),
    }


def inspect_archive(path):
    with tarfile.open(path, "r:gz") as tar:
        if tar.getnames() != ["manifest.json", "observations.csv"] or any(
            not item.isfile() or item.size > limit
            for item, limit in zip(tar.getmembers(), (64 * 1024, LIMIT))
        ):
            raise ValueError("Unexpected archive layout")
        meta = json.load(tar.extractfile("manifest.json"))
        body = tar.extractfile("observations.csv").read()
    received = datetime.fromisoformat(meta["receivedAt"])
    if (
        meta["schema"] != "fireline/2"
        or meta["url"] != SOURCE
        or meta["collectorVersion"] != 1
        or meta["id"] != "firms-noaa20-global-24h"
        or datetime.fromisoformat(meta["requestedAt"]) > received
        or meta["availableAt"] is not None
        or received.tzinfo != UTC
        or path.name != received.strftime("firms-noaa20-%Y-%m-%d.tar.gz")
        or any(meta[k] != v for k, v in inspect_csv(body, received).items())
    ):
        raise ValueError("Inconsistent prospective archive")
    return meta


def capture(directory):
    requested = datetime.now(UTC)
    with urlopen(SOURCE, timeout=90) as response:
        if response.url != SOURCE or response.status != 200:
            raise ValueError("Unexpected feed URL/status")
        body = response.read(LIMIT + 1)
        received = datetime.now(UTC)
        headers = {
            k: response.headers.get(k) for k in ("ETag", "Last-Modified", "Date")
        }
    meta = {
        "schema": "fireline/2",
        "collectorVersion": 1,
        "url": SOURCE,
        "id": "firms-noaa20-global-24h",
        "requestedAt": iso(requested),
        "receivedAt": iso(received),
        "availableAt": None,
        "http": headers,
        **inspect_csv(body, received),
        "credit": "NASA FIRMS, part of NASA EOSDIS LANCE. NOAA-20 VIIRS active fire / thermal anomalies.",
        "citation": "https://www.earthdata.nasa.gov/data/tools/firms",
        "limitations": "Rolling feed, gaps and overlaps possible. Reception is the earliest permitted replay time. Acquisition precision is one minute UTC. Hotspots are not verified incidents or fire perimeters.",
    }
    directory.mkdir(parents=True, exist_ok=True)
    dest = directory / received.strftime("firms-noaa20-%Y-%m-%d.tar.gz")
    with tempfile.TemporaryDirectory(dir=directory) as tmp:
        file = Path(tmp) / dest.name
        with (
            file.open("wb") as f,
            gzip.GzipFile(filename="", fileobj=f, mode="wb", mtime=0) as gz,
            tarfile.open(fileobj=gz, mode="w") as tar,
        ):
            for name, data in [
                ("manifest.json", canonical(meta)),
                ("observations.csv", body),
            ]:
                info = tarfile.TarInfo(name)
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
        inspect_archive(file)
        os.link(file, dest)  # atomic create-if-absent
    return dest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=Path("data/cache/observations"))
    parser.add_argument("--verify", type=Path)
    args = parser.parse_args()
    path = args.verify or capture(args.out)
    print(
        json.dumps(
            dict(
                archive=str(path),
                archiveSha256=sha(path.read_bytes()),
                **inspect_archive(path),
            ),
            indent=2,
        )
    )
