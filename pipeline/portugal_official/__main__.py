"""CLI entrypoint: python -m pipeline.portugal_official [--offline | --refresh]."""

from __future__ import annotations

import argparse

from .build import CSV_INDEX_NAME, JSON_INDEX_NAME, PARQUET_NAME, build
from .sources import OUT, sha256_file


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Build reproducible Portugal official ICNF burned-area GeoParquet and index."
    )
    group = parser.add_mutually_exclusive_group()
    group.add_argument(
        "--offline",
        action="store_true",
        help="Build strictly from cached snapshots under data/raw/portugal-official/.",
    )
    group.add_argument(
        "--refresh",
        action="store_true",
        help="Re-download all live WFS layers and metadata snapshots before building.",
    )
    args = parser.parse_args()
    summary = build(offline=args.offline, refresh=args.refresh)
    counts = summary["counts"]
    print(
        f"Built Portugal official ICNF archive: {counts['total_records']} records "
        f"({summary['period']['start_year']}–{summary['period']['end_year']}, "
        f"{counts['layers_count']} layers, {counts['records_with_cod_sgif']} SGIF-linked)."
    )
    for name in (PARQUET_NAME, CSV_INDEX_NAME, JSON_INDEX_NAME):
        p = OUT / name
        print(f"  {name:52s} {p.stat().st_size:11d} bytes  {sha256_file(p)}")


if __name__ == "__main__":
    main()
