"""Command-line entrypoint for the offline reproducible evidence auditor."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any

from .euro import audit_euro_corpus
from .gofer import audit_gofer_corpus
from .io_utils import discover_context_dir, resolve_asset, sha256_file
from .reports import write_audit_outputs

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_EURO_DIR = REPO_ROOT / "data/processed/euro-atlas"
DEFAULT_LAB_DIR = REPO_ROOT / "data/cache/lab/stage"
DEFAULT_OUT_DIR = REPO_ROOT / "data/cache/evidence-audit"


def run_audit(
    *,
    euro_dir: Path = DEFAULT_EURO_DIR,
    lab_dir: Path = DEFAULT_LAB_DIR,
    context_dir: Path | None = None,
    out_dir: Path | None = DEFAULT_OUT_DIR,
    record_ids: set[str] | None = None,
    include_all_gofer_steps: bool = False,
) -> dict[str, Any]:
    """Run the full offline audit across European and California GOFER reconstructions.

    All input directories are read strictly read-only. If out_dir is provided,
    writes deterministic downloadable reports and SHA256SUMS to out_dir.
    """
    euro_dir = Path(euro_dir)
    lab_dir = Path(lab_dir)
    resolved_ctx = discover_context_dir(euro_dir, lab_dir, explicit=context_dir)

    euro_reports, euro_corpus_signals = audit_euro_corpus(
        euro_dir,
        lab_dir,
        context_dir=resolved_ctx,
        record_ids=record_ids,
    )
    gofer_reports, gofer_corpus_signals = audit_gofer_corpus(
        lab_dir,
        record_ids=record_ids,
        include_all_steps=include_all_gofer_steps,
    )

    all_reports = euro_reports + gofer_reports
    corpus_signals = euro_corpus_signals + gofer_corpus_signals

    def _index_digest(path: Path) -> str | None:
        resolved = resolve_asset(path)
        return sha256_file(resolved) if resolved is not None else None

    inputs_meta = {
        "euroIndexSHA256": _index_digest(euro_dir / "index.json"),
        "labIndexSHA256": _index_digest(lab_dir / "index.json"),
        "goferIndexSHA256": _index_digest(lab_dir / "gofer/index.json"),
        "contextAvailable": resolved_ctx is not None,
        "filteredRecords": sorted(record_ids) if record_ids is not None else None,
    }

    if out_dir is not None:
        summary = write_audit_outputs(Path(out_dir), all_reports, corpus_signals, inputs_meta)
    else:
        from .reports import _build_corpus_summary

        summary = _build_corpus_summary(all_reports, corpus_signals, inputs_meta)

    return {
        "summary": summary,
        "records": all_reports,
        "corpusSignals": corpus_signals,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m pipeline.evidence_audit",
        description="Offline reproducible evidence auditor for Fireline Atlas (258 European + 28 GOFER reconstructions).",
    )
    parser.add_argument(
        "--euro-dir", type=Path, default=DEFAULT_EURO_DIR, help="Read-only euro-atlas directory."
    )
    parser.add_argument(
        "--lab-dir",
        type=Path,
        default=DEFAULT_LAB_DIR,
        help="Read-only lab directory (data/cache/lab/stage or frontend/public/atlas/lab).",
    )
    parser.add_argument(
        "--context-dir",
        type=Path,
        default=None,
        help="Optional read-only context directory (auto-discovered if omitted).",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=DEFAULT_OUT_DIR,
        help="Output directory for downloadable per-record and corpus reports.",
    )
    parser.add_argument(
        "--records",
        nargs="+",
        default=None,
        help="Optional subset of record IDs to audit.",
    )
    parser.add_argument(
        "--include-all-gofer-steps",
        action="store_true",
        help="Include all 20,302 per-hour GOFER rows inside per-record JSON reports.",
    )
    parser.add_argument(
        "--fail-on-error",
        action="store_true",
        help="Exit with code 1 if any genuine mechanical error is detected.",
    )
    args = parser.parse_args(argv)

    result = run_audit(
        euro_dir=args.euro_dir,
        lab_dir=args.lab_dir,
        context_dir=args.context_dir,
        out_dir=args.out_dir,
        record_ids=set(args.records) if args.records else None,
        include_all_gofer_steps=args.include_all_gofer_steps,
    )
    s = result["summary"]
    cov = s["coverage"]
    chk = s["checks"]
    sc = s["signalCounts"]
    print(
        f"Audited {cov['totalRecords']} records "
        f"({cov['euroRecords']} European / {cov['euroDatedMaps']} maps, "
        f"{cov['goferRecords']} GOFER / {cov['goferHourlyExtents']} hourly extents): "
        f"{chk['totalPassed']}/{chk['totalRun']} checks passed | "
        f"errors={sc['genuine_error']} review={sc['source_review']} "
        f"coverage={sc['coverage_difference']} expected={sc['expected_phenomenon']}"
    )
    if args.fail_on_error and (sc["genuine_error"] > 0 or chk["totalFailed"] > 0):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
