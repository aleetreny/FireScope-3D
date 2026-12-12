"""Prepare the public analytical release from explicitly named, reviewed products."""

import json
from hashlib import file_digest
from pathlib import Path
from shutil import copyfile

import pyarrow as pa
import pyarrow.parquet as pq

from pipeline.sources_v2.qa import public


def build(root: Path, output: Path):
    output.mkdir(parents=True, exist_ok=False)
    files = [root / "gis" / f"globfire-{year}.parquet" for year in range(2002, 2026)]
    files.extend(
        root / "gis" / f"{item}.parquet" for item in ["index", "links", "earth"]
    )
    files.append(root / "context/mapbiomas.parquet")
    files.extend(
        root / "web" / f"{name}.json" for name in ["coverage", "sources", "qa"]
    )
    inventory = {}
    for path in files:
        if path.is_symlink() or path.stat().st_size > 1_800_000_000:
            raise ValueError(path.name)
        dest = output / path.name
        copyfile(path, dest)
        with dest.open("rb") as f:
            sha = file_digest(f, "sha256").hexdigest()
        entry = {"sha256": sha, "bytes": dest.stat().st_size}
        if dest.suffix == ".parquet":
            rows = pq.ParquetFile(dest)
            entry["rows"] = rows.metadata.num_rows
            entry["columns"] = rows.schema_arrow.names
            if "properties" in entry["columns"]:
                raise ValueError("Unexpected unreviewed source properties")
            for field in rows.schema_arrow:
                if not (
                    pa.types.is_string(field.type)
                    or pa.types.is_large_string(field.type)
                ):
                    continue
                for group in rows.iter_batches(65536, columns=[field.name]):
                    public(group.column(0).buffers()[2].to_pybytes(), dest)
        else:
            public(dest.read_bytes(), dest)
        inventory[path.name] = entry
    if (
        sum(info["rows"] for k, info in inventory.items() if k.startswith("globfire-"))
        != 12567011
    ):
        raise ValueError("Incomplete global register")
    for table, n in [("index", 796228), ("earth", 398849), ("links", 88506)]:
        if inventory[table + ".parquet"]["rows"] != n:
            raise ValueError("Unexpected record count in " + table)
    (output / "inventory.json").write_text(
        json.dumps(inventory, sort_keys=True, indent=2) + "\n"
    )
    (output / "SHA256SUMS").write_text(
        "".join(
            info["sha256"] + "  " + name + "\n"
            for name, info in sorted(inventory.items())
        )
    )
    print(len(inventory), sum(i["bytes"] for i in inventory.values()), "bytes")


if __name__ == "__main__":
    build(Path("data/cache/v2"), Path("data/cache/research/atlas-science-v2"))
