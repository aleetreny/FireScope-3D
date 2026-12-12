"""CLI entry point for building, verifying, and extracting EFFIS + NASA FIRMS scientific exports."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from .build import build_all
from .extract import extract_case
from .schema import (
    EFFIS_PROFILES_DIR,
    EFFIS_SCENES_DIR,
    EFFIS_ZIP,
    FIRMS_MANIFEST_PATH,
    FIRMS_TABLES_DIR,
    OUT_DIR,
)
from .verify import verify_all


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m pipeline.effis_export",
        description="Reproducible EFFIS (109,675 perimeters) + NASA FIRMS (656,813 associations) scientific export and single-ID case extractor.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_build = sub.add_parser("build", help="Build full GeoPackage, GeoParquet companions, effis-281119.zip, manifest, licences, and SHA256SUMS.")
    p_build.add_argument("--out-dir", type=Path, default=OUT_DIR)
    p_build.add_argument("--effis-zip", type=Path, default=EFFIS_ZIP)
    p_build.add_argument("--firms-tables", type=Path, default=FIRMS_TABLES_DIR)
    p_build.add_argument("--firms-manifest", type=Path, default=FIRMS_MANIFEST_PATH)
    p_build.add_argument("--scenes-dir", type=Path, default=EFFIS_SCENES_DIR)

    p_extract = sub.add_parser("extract", help="Extract one EFFIS perimeter by ID (geometry, full daily CSV incl. zero days, FIRMS observations, local scene, metadata, and caveats).")
    p_extract.add_argument("effis_id", help="Numeric EFFIS perimeter ID (e.g. 281119 or 278475).")
    p_extract.add_argument("--source", type=Path, default=OUT_DIR, help="Path to export directory, GeoPackage (.gpkg), or perimeters GeoParquet (.parquet).")
    p_extract.add_argument("--out", type=Path, default=None, help="Output ZIP file or directory path.")
    p_extract.add_argument("--format", dest="output_format", choices=["zip", "dir"], default="zip")
    p_extract.add_argument("--scenes-dir", type=Path, default=EFFIS_SCENES_DIR, help="Directory containing optional local per-ID scenes.")
    p_extract.add_argument("--no-scenes", action="store_true", help="Do not bundle local scene imagery/weather even if present.")

    p_verify = sub.add_parser("verify", help="Cross-check built export against effis_profiles, raw EFFIS geometries, SHA256SUMS, and effis-281119.zip.")
    p_verify.add_argument("--dir", dest="out_dir", type=Path, default=OUT_DIR)
    p_verify.add_argument("--profiles-dir", type=Path, default=EFFIS_PROFILES_DIR)
    p_verify.add_argument("--effis-zip", type=Path, default=EFFIS_ZIP)
    p_verify.add_argument("--scenes-dir", type=Path, default=EFFIS_SCENES_DIR)
    p_verify.add_argument("--skip-raw-geometries", action="store_true")

    args = parser.parse_args(argv)

    if args.command == "build":
        manifest = build_all(
            out_dir=args.out_dir,
            effis_zip=args.effis_zip,
            firms_tables_dir=args.firms_tables,
            firms_manifest_path=args.firms_manifest,
            scenes_dir=args.scenes_dir,
        )
        print(json.dumps(manifest["summary"], indent=2, ensure_ascii=False))
        return 0

    if args.command == "extract":
        meta = extract_case(
            args.effis_id,
            source=args.source,
            output=args.out,
            output_format=args.output_format,
            scenes_dir=args.scenes_dir,
            include_scenes=not args.no_scenes,
        )
        print(
            json.dumps(
                {
                    "effis_id": meta["effis_id"],
                    "commune": meta["perimeter"]["commune"],
                    "province": meta["perimeter"]["province"],
                    "country_iso2": meta["perimeter"]["country_iso2"],
                    "firms_status": meta["firms_linkage"]["firms_status"],
                    "detections_total": meta["firms_linkage"]["detections_total"],
                    "daily_calendar_rows": meta["firms_linkage"]["daily_calendar_rows"],
                    "local_scene": meta["local_scene"] is not None,
                    "files": meta["files"],
                },
                indent=2,
                ensure_ascii=False,
            )
        )
        return 0

    if args.command == "verify":
        report = verify_all(
            out_dir=args.out_dir,
            profiles_dir=args.profiles_dir,
            effis_zip=args.effis_zip,
            scenes_dir=args.scenes_dir,
            check_raw_geometries=not args.skip_raw_geometries,
        )
        print(json.dumps(report, indent=2, ensure_ascii=False))
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
