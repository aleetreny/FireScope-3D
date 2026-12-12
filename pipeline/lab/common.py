"""Shared locations and strict transport for historical, static assets."""

import json
import subprocess
from datetime import datetime, timezone
from hashlib import sha256

from pipeline.atlas import enrich

ROOT = enrich.ROOT
BASE = enrich.BASE
CONTEXT = enrich.OUT
dump = enrich.dump

RAW = ROOT / "data/raw/lab"
CACHE = ROOT / "data/cache/lab"
SITE = CACHE / "stage"


def read(path):
    return json.loads(path.read_bytes())


def stamp(t):
    dt = datetime.fromisoformat(t.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def request(url, dest, timeout=60):
    if dest.exists() and dest.stat().st_size:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    subprocess.run(
        [
            "curl",
            "-fsSL",
            "--retry",
            "3",
            "--max-time",
            str(timeout),
            "-A",
            "FirelineAtlas/2 (https://github.com/aleetreny/fireline-atlas)",
            url,
            "-o",
            str(tmp),
        ],
        check=True,
    )
    if dest.suffix == ".json":
        read(tmp)
    tmp.replace(dest)
    return dest


def anchor(row, side):
    from datetime import date

    if side == "before":
        zone = row.get("zoneStart")
        if zone and abs((stamp(zone) - stamp(row["start"])).days) > 90:
            zone = None
        dates = (row["start"], row.get("catalogueStart"), zone)
        return min(date.fromisoformat(t[:10]) for t in dates if t)
    return max(date.fromisoformat(t[:10]) for t in (row["end"], row.get("catalogueEnd")) if t)
