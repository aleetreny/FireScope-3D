"""Project verified EFFIS/FIRMS associations into a small, independent on-demand map edition."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
from pathlib import Path

SHARDS = 512
SOURCE_SHA256 = "344225ae8a87e294706e072b4f71045c62457970ef3afd78657ba5e8556dff9a"


def build(source: Path, root: Path, profiles: Path) -> None:
    import duckdb

    with source.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != SOURCE_SHA256:
            raise ValueError("Expected the unmodified atlas-effis-export-v1 association table")
    target = root / "atlas" / "passes"
    target.mkdir(exist_ok=False, parents=True)
    counts = {}
    for file in profiles.glob("*.json"):
        data = file.read_bytes()
        if data.startswith(b"\x1f\x8b"):
            data = gzip.decompress(data)
        for key, profile in json.loads(data).items():
            if isinstance(profile, dict) and profile.get("firms"):
                counts[int(key)] = {day[0]: day[1] for day in profile["firms"] if day[1]}
    # Keep the original UTC minute, decimal coordinates, MW, sensor and flags.
    # Flags: 1 low confidence, 2 shared between records, 4 prior to mapping.
    rows = duckdb.connect().execute(
        """
        SELECT effis_id_int % ?, effis_id_int,
               epoch(acquired_utc)::BIGINT // 60, longitude, latitude, frp_mw, satellite,
               low_confidence::INT + 2 * (shared_perimeter_count > 1)::INT +
               4 * (day_offset < 0)::INT, acq_date
        FROM read_parquet(?)
        ORDER BY 1, 2, acquired_utc, satellite, association_id
        """,
        [SHARDS, str(source)],
    )
    total = multi = cases = 0
    contents = {}
    while batch := rows.fetchmany(16384):
        for shard, key, minute, lon, lat, power, sat, flags, day in batch:
            counts[key][day] -= 1
            contents.setdefault(shard, {}).setdefault(key, []).append(
                (minute, lon, lat, power, sat, flags)
            )
            total += 1
    if any(n for days in counts.values() for n in days.values()):
        raise ValueError("Daily counts differ from published profiles")
    if len(contents) != SHARDS or total != 656813:
        raise ValueError("Incomplete FIRMS extraction")
    for shard, records in contents.items():
        cases += len(records)
        multi += sum(len({row[0] for row in record}) > 1 for record in records.values())
        body = json.dumps(records, separators=(",", ":"), allow_nan=False).encode()
        path = target / f"{shard}.json.gz"
        path.write_bytes(gzip.compress(body, compresslevel=6, mtime=0))
        if gzip.decompress(path.read_bytes()) != body:
            raise ValueError("Map shard read-back failed")
    if cases != len(counts):
        raise ValueError("Incomplete profile coverage")
    print(f"{cases} records, {multi} with multiple UTC minutes, {total} associations")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("root", type=Path)
    cli.add_argument("profiles", type=Path)
    cli.add_argument("--source", type=Path, default=Path("data/cache/effis-export/effis-firms.parquet"))
    args = cli.parse_args()
    build(args.source, args.root, args.profiles)
