"""CLI entry point for building the PT-FireSprd v2 ↔ ICNF conservative cross-reference."""

from __future__ import annotations

import argparse
from pathlib import Path

from .build import (
    DEFAULT_EURO_ATLAS_DIR,
    DEFAULT_ICNF_PARQUET,
    DEFAULT_PT_ZIP,
    OUT_DIR,
    build_all,
)


def main() -> None:
    parser = argparse.ArgumentParser(
        description=(
            "Build reproducible equal-area (EPSG:3035) and ID cross-reference between "
            "all 155 PT-FireSprd v2 reconstructions and the local ICNF GeoParquet archive."
        )
    )
    parser.add_argument(
        "--icnf-parquet",
        type=Path,
        default=DEFAULT_ICNF_PARQUET,
        help="Path to local ICNF GeoParquet file.",
    )
    parser.add_argument(
        "--euro-atlas-dir",
        type=Path,
        default=DEFAULT_EURO_ATLAS_DIR,
        help="Path to processed euro-atlas directory (index.json + cases/).",
    )
    parser.add_argument(
        "--pt-zip",
        type=Path,
        default=DEFAULT_PT_ZIP,
        help="Optional path to raw ZENODO_PT-FireSprd_v2.0.zip for unsimplified L2 geometries.",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=OUT_DIR,
        help="Output directory for CSV tables, index.json, and SHA256SUMS.",
    )
    args = parser.parse_args()
    summary = build_all(
        icnf_parquet=args.icnf_parquet,
        euro_atlas_dir=args.euro_atlas_dir,
        pt_zip=args.pt_zip,
        out_dir=args.out_dir,
    )
    print(
        f"Wrote {summary['counts']['pt_reconstructions']} PT-FireSprd summaries and "
        f"{summary['counts']['candidate_pairs']} candidate pairs to {args.out_dir} "
        f"({summary['artifact_size_bytes']['total_bytes']:,} bytes total)."
    )


if __name__ == "__main__":
    main()
