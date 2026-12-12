"""Deterministic downloadable report writers (JSON, Markdown, CSV, SHA256SUMS)."""

from __future__ import annotations

import csv
import json
from collections import Counter
from pathlib import Path
from typing import Any

from .io_utils import dump_json_deterministic, sha256_file
from .taxonomy import (
    CLASSIFICATION_META,
    CLASSIFICATIONS,
    DOMAIN_LABELS,
    DOMAINS,
    NON_ADJUDICATION_STATEMENT,
    SCHEMA_VERSION,
)


def _format_record_markdown(report: dict[str, Any]) -> str:
    """Render a standalone, publishable Markdown dossier for one audited record."""
    rid = report["recordId"]
    totals = report["totals"]
    lines: list[str] = [
        f"# Evidence Audit Report · `{rid}`",
        "",
        f"- **Name**: {report['name']} ({report['country']})",
        f"- **Collection / Source**: `{report['collection']}` · {report['source']}",
        f"- **Mapped time span (UTC)**: `{report['start']}` to `{report['end']}`",
        f"- **Steps / extents audited**: {report['stepsAudited']:,}",
        f"- **Final mapped area**: {report['finalHa']:,.2f} ha",
        f"- **Audit status**: `{report['status']}` "
        f"(checks passed: {totals['checksPassed']}/{totals['checksRun']}; "
        f"genuine errors: {totals['genuine_error']}; "
        f"review signals: {totals['source_review']}; "
        f"coverage differences: {totals['coverage_difference']}; "
        f"expected phenomena: {totals['expected_phenomenon']})",
        "",
        f"> **Scope and interpretation**: {report['disclaimer']}",
        "",
        "## Checks by domain",
        "",
        "| Domain | Status | Checks passed | Genuine errors | Review signals | Coverage differences | Expected phenomena |",
        "| --- | --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for dom in report["domains"]:
        lines.append(
            f"| {dom['label']} | `{dom['status']}` | {dom['checksPassed']}/{dom['checksRun']} | "
            f"{dom['genuineErrors']} | {dom['sourceReviews']} | {dom['coverageDifferences']} | "
            f"{dom['expectedPhenomena']} |"
        )

    signals = report["signals"]
    for cls in CLASSIFICATIONS:
        meta = CLASSIFICATION_META[cls]
        bucket = [s for s in signals if s["classification"] == cls]
        lines.extend(["", f"## {meta['label']} ({len(bucket)})", ""])
        if not bucket:
            lines.append("None.")
            continue
        for sig in bucket:
            loc = []
            if "stepIndex" in sig:
                loc.append(f"step index {sig['stepIndex']}")
            if "timestamp" in sig:
                loc.append(f"`{sig['timestamp']}`")
            prefix = f" ({', '.join(loc)})" if loc else ""
            lines.append(
                f"- **`{sig['code']}`** [{DOMAIN_LABELS[sig['domain']]}]{prefix}: {sig['summary']}"
            )

    if report["collection"] == "euro-atlas":
        steps = report.get("steps", [])
        lines.extend(
            [
                "",
                f"## Step-by-step summary ({len(steps)} dated maps)",
                "",
                "| # | UTC timestamp | Mapped ha | Delta ha | Interval h | Native diff % | Perimeter km | Retraction ha | Polygons / holes |",
                "| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
            ]
        )
        for st in steps:
            dh = f"{st['deltaHa']:+.2f}" if st["deltaHa"] is not None else "—"
            ih = f"{st['intervalH']:.2f}" if st["intervalH"] is not None else "—"
            nd = f"{st['nativeRelDiffPct']:.3f}%" if st["nativeRelDiffPct"] is not None else "—"
            pk = f"{st['perimeterKm']:.3f}" if st["perimeterKm"] is not None else "—"
            rt = f"{st['retractionHa']:.2f}" if st["retractionHa"] is not None else "—"
            lines.append(
                f"| {st['stepNumber']} | `{st['time']}` | {st['ha']:,.2f} | {dh} | {ih} | "
                f"{nd} | {pk} | {rt} | {st['polygonCount']} / {st['holeCount']} |"
            )
    else:
        ss = report.get("stepSummary", {})
        lines.extend(
            [
                "",
                "## Hourly sequence summary",
                "",
                f"- **Hourly extents verified**: {ss.get('hourlySteps', 0):,} (reversibility verified: `{ss.get('reversibilityVerified')}`)",
                f"- **Playback grid cell size**: {ss.get('cellSizeM', ['?', '?'])[0]} × {ss.get('cellSizeM', ['?', '?'])[1]} m",
                f"- **Final source vs rasterized area**: {ss.get('finalHa', 0):,.2f} ha vs {ss.get('finalRasterHa', 0):,.2f} ha (diff {ss.get('finalAreaRelDiffPct', 0):.3f}%)",
                f"- **Final reported vs grid boundary perimeter**: {ss.get('finalPerimeterKm', 0):,.2f} km vs {ss.get('finalGridPerimeterKm', 0):,.2f} km (ratio {ss.get('gridToReportedPerimeterRatio', 0):.2f})",
                f"- **Max hourly growth**: {ss.get('maxHourlyDeltaHa', 0):,.2f} ha/h",
                f"- **Static hours / longest plateau**: {ss.get('staticHours', 0):,} h / {ss.get('longestPlateauHours', 0):,} h",
                f"- **Sub-pixel area-change frames**: {ss.get('subpixelDeltaFrames', 0):,}",
                f"- **Disappearing-cell frames (`departed > 0`)**: {ss.get('departedFrames', 0):,}",
                f"- **Perimeter-decrease frames**: {ss.get('perimeterDecreaseFrames', 0):,}",
                "",
                "### Notable hourly frames",
                "",
                "| Reason | Step index | UTC timestamp | Mapped ha | Extra |",
                "| --- | ---: | --- | ---: | --- |",
            ]
        )
        for ns in report.get("notableSteps", []):
            extra_parts = [
                f"{k}={v}" for k, v in ns.items() if k not in ("reason", "stepIndex", "time", "ha")
            ]
            lines.append(
                f"| `{ns['reason']}` | {ns['stepIndex']} | `{ns['time']}` | "
                f"{ns['ha']:,.2f} | {', '.join(extra_parts)} |"
            )

    cm = report.get("contextMetrics") or {}
    if cm:
        lines.extend(["", "## Contextual metrics", ""])
        for k, v in cm.items():
            lines.append(f"- `{k}`: `{v}`")

    lines.append("")
    return "\n".join(lines)


def _build_corpus_summary(
    records: list[dict[str, Any]],
    corpus_signals: list[dict[str, Any]],
    inputs_meta: dict[str, Any],
) -> dict[str, Any]:
    euro_recs = [r for r in records if r["collection"] == "euro-atlas"]
    gofer_recs = [r for r in records if r["collection"] == "gofer"]

    all_signals = list(corpus_signals)
    for r in records:
        all_signals.extend(r["signals"])

    cls_counts = {c: sum(1 for s in all_signals if s["classification"] == c) for c in CLASSIFICATIONS}
    status_counts = Counter(r["status"] for r in records)

    # Breakdown by classification -> code -> count & sample record IDs.
    by_code: dict[str, dict[str, Any]] = {}
    for r in records:
        for s in r["signals"]:
            key = f"{s['classification']}::{s['code']}"
            entry = by_code.setdefault(
                key,
                {
                    "classification": s["classification"],
                    "domain": s["domain"],
                    "code": s["code"],
                    "occurrences": 0,
                    "records": [],
                },
            )
            entry["occurrences"] += 1
            if r["recordId"] not in entry["records"]:
                entry["records"].append(r["recordId"])

    signal_catalog = sorted(
        (
            {
                "classification": v["classification"],
                "domain": v["domain"],
                "code": v["code"],
                "occurrences": v["occurrences"],
                "recordCount": len(v["records"]),
                "sampleRecords": v["records"][:10],
            }
            for v in by_code.values()
        ),
        key=lambda x: (CLASSIFICATIONS.index(x["classification"]), -x["recordCount"], x["code"]),
    )

    # Aggregate domain check totals.
    domain_totals = []
    for dom in DOMAINS:
        dom_rows = [d for r in records for d in r["domains"] if d["domain"] == dom]
        domain_totals.append(
            {
                "domain": dom,
                "label": DOMAIN_LABELS[dom],
                "checksRun": sum(d["checksRun"] for d in dom_rows),
                "checksPassed": sum(d["checksPassed"] for d in dom_rows),
                "genuineErrors": sum(d["genuineErrors"] for d in dom_rows),
                "sourceReviews": sum(d["sourceReviews"] for d in dom_rows),
                "coverageDifferences": sum(d["coverageDifferences"] for d in dom_rows),
                "expectedPhenomena": sum(d["expectedPhenomena"] for d in dom_rows),
            }
        )

    return {
        "schemaVersion": SCHEMA_VERSION,
        "disclaimer": NON_ADJUDICATION_STATEMENT,
        "inputs": inputs_meta,
        "coverage": {
            "totalRecords": len(records),
            "euroRecords": len(euro_recs),
            "medeuRecords": sum(1 for r in euro_recs if r["source"] == "FireSpread_MedEU v2"),
            "ptRecords": sum(1 for r in euro_recs if r["source"] == "PT-FireSprd v2"),
            "euroDatedMaps": sum(r["stepsAudited"] for r in euro_recs),
            "goferRecords": len(gofer_recs),
            "goferHourlyExtents": sum(r["stepsAudited"] for r in gofer_recs),
            "totalStepsAudited": sum(r["stepsAudited"] for r in records),
        },
        "checks": {
            "totalRun": sum(r["totals"]["checksRun"] for r in records),
            "totalPassed": sum(r["totals"]["checksPassed"] for r in records),
            "totalFailed": sum(r["totals"]["checksFailed"] for r in records),
        },
        "recordStatuses": {
            "clean": status_counts.get("clean", 0),
            "review": status_counts.get("review", 0),
            "error": status_counts.get("error", 0),
        },
        "signalCounts": cls_counts,
        "corpusSignals": corpus_signals,
        "domains": domain_totals,
        "signalCatalog": signal_catalog,
    }


def _format_corpus_markdown(summary: dict[str, Any], records: list[dict[str, Any]]) -> str:
    cov = summary["coverage"]
    chk = summary["checks"]
    st = summary["recordStatuses"]
    sc = summary["signalCounts"]
    lines: list[str] = [
        "# Fireline Atlas · Offline Evidence Audit Summary",
        "",
        f"> **Non-adjudication notice**: {summary['disclaimer']}",
        "",
        "## Corpus scope",
        "",
        f"- **Records audited**: {cov['totalRecords']:,} "
        f"({cov['euroRecords']:,} European: {cov['medeuRecords']:,} MedEU + {cov['ptRecords']:,} PT; "
        f"{cov['goferRecords']:,} California GOFER)",
        f"- **Dated maps / hourly extents audited**: {cov['totalStepsAudited']:,} "
        f"({cov['euroDatedMaps']:,} European maps + {cov['goferHourlyExtents']:,} GOFER hourly extents)",
        f"- **Mechanical invariant checks**: {chk['totalPassed']:,} / {chk['totalRun']:,} passed "
        f"({chk['totalFailed']:,} failed)",
        f"- **Record statuses**: `{st['clean']}` clean · `{st['review']}` with source/cross-layer review signals · "
        f"`{st['error']}` with genuine mechanical errors",
        f"- **Signals by classification**: "
        f"`{sc['genuine_error']}` genuine errors · "
        f"`{sc['source_review']}` review signals · "
        f"`{sc['coverage_difference']}` coverage differences · "
        f"`{sc['expected_phenomenon']}` expected phenomena",
        "",
        "## Checks by domain",
        "",
        "| Domain | Checks passed | Genuine errors | Review signals | Coverage differences | Expected phenomena |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for dom in summary["domains"]:
        lines.append(
            f"| {dom['label']} | {dom['checksPassed']:,}/{dom['checksRun']:,} | "
            f"{dom['genuineErrors']:,} | {dom['sourceReviews']:,} | "
            f"{dom['coverageDifferences']:,} | {dom['expectedPhenomena']:,} |"
        )

    for cls in CLASSIFICATIONS:
        meta = CLASSIFICATION_META[cls]
        rows = [c for c in summary["signalCatalog"] if c["classification"] == cls]
        lines.extend(["", f"## {meta['label']}", "", meta["description"], ""])
        if not rows:
            lines.append("None observed.")
            continue
        lines.extend(
            [
                "| Signal code | Domain | Records | Occurrences | Sample records |",
                "| --- | --- | ---: | ---: | --- |",
            ]
        )
        for item in rows:
            samples = ", ".join(f"`{x}`" for x in item["sampleRecords"][:6])
            lines.append(
                f"| `{item['code']}` | {DOMAIN_LABELS[item['domain']]} | "
                f"{item['recordCount']} | {item['occurrences']} | {samples} |"
            )

    review_recs = [r for r in records if r["status"] in ("error", "review")]
    lines.extend(
        [
            "",
            f"## Records flagged for review or error ({len(review_recs)})",
            "",
            "| Record ID | Collection | Status | Errors | Reviews | Coverage | Expected | Report |",
            "| --- | --- | --- | ---: | ---: | ---: | ---: | --- |",
        ]
    )
    for r in review_recs:
        t = r["totals"]
        lines.append(
            f"| `{r['recordId']}` | `{r['collection']}` | `{r['status']}` | "
            f"{t['genuine_error']} | {t['source_review']} | {t['coverage_difference']} | "
            f"{t['expected_phenomenon']} | `records/{r['recordId']}.md` |"
        )

    lines.append("")
    return "\n".join(lines)


def write_audit_outputs(
    out_dir: Path,
    records: list[dict[str, Any]],
    corpus_signals: list[dict[str, Any]],
    inputs_meta: dict[str, Any],
) -> dict[str, Any]:
    """Write all downloadable per-record and corpus-level audit artefacts deterministically."""
    out_dir.mkdir(parents=True, exist_ok=True)
    records_dir = out_dir / "records"
    records_dir.mkdir(parents=True, exist_ok=True)

    ordered = sorted(
        records, key=lambda r: (0 if r["collection"] == "euro-atlas" else 1, r["recordId"])
    )
    summary = _build_corpus_summary(ordered, corpus_signals, inputs_meta)

    index_rows: list[dict[str, Any]] = []
    written_files: list[Path] = []

    for report in ordered:
        rid = report["recordId"]
        json_path = records_dir / f"{rid}.json"
        md_path = records_dir / f"{rid}.md"
        dump_json_deterministic(json_path, report, indent=2)
        md_path.write_text(_format_record_markdown(report), encoding="utf-8")
        written_files.extend([json_path, md_path])

        t = report["totals"]
        index_rows.append(
            {
                "recordId": rid,
                "collection": report["collection"],
                "source": report["source"],
                "name": report["name"],
                "country": report["country"],
                "start": report["start"],
                "end": report["end"],
                "stepsAudited": report["stepsAudited"],
                "finalHa": report["finalHa"],
                "status": report["status"],
                "checksRun": t["checksRun"],
                "checksPassed": t["checksPassed"],
                "genuineErrors": t["genuine_error"],
                "sourceReviews": t["source_review"],
                "coverageDifferences": t["coverage_difference"],
                "expectedPhenomena": t["expected_phenomenon"],
                "reviewCodes": sorted(
                    {s["code"] for s in report["signals"] if s["classification"] == "source_review"}
                ),
                "errorCodes": sorted(
                    {s["code"] for s in report["signals"] if s["classification"] == "genuine_error"}
                ),
                "reportJson": f"records/{rid}.json",
                "reportMarkdown": f"records/{rid}.md",
            }
        )

    index_path = out_dir / "index.json"
    summary_path = out_dir / "summary.json"
    report_md_path = out_dir / "REPORT.md"
    summary_csv_path = out_dir / "summary.csv"
    signals_csv_path = out_dir / "signals.csv"

    dump_json_deterministic(
        index_path,
        {
            "schemaVersion": SCHEMA_VERSION,
            "disclaimer": NON_ADJUDICATION_STATEMENT,
            "records": index_rows,
        },
        indent=2,
    )
    dump_json_deterministic(summary_path, summary, indent=2)
    report_md_path.write_text(_format_corpus_markdown(summary, ordered), encoding="utf-8")

    # Flat summary CSV (one row per record).
    csv_fields = [
        "recordId",
        "collection",
        "source",
        "name",
        "country",
        "start",
        "end",
        "stepsAudited",
        "finalHa",
        "status",
        "checksRun",
        "checksPassed",
        "genuineErrors",
        "sourceReviews",
        "coverageDifferences",
        "expectedPhenomena",
        "reviewCodes",
        "errorCodes",
        "reportJson",
        "reportMarkdown",
    ]
    with summary_csv_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=csv_fields)
        writer.writeheader()
        for row in index_rows:
            flat = dict(row)
            flat["reviewCodes"] = ";".join(row["reviewCodes"])
            flat["errorCodes"] = ";".join(row["errorCodes"])
            writer.writerow(flat)

    # Flat signals CSV (one row per signal).
    sig_fields = [
        "recordId",
        "collection",
        "classification",
        "domain",
        "code",
        "stepIndex",
        "timestamp",
        "summary",
        "evidenceJson",
    ]
    with signals_csv_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=sig_fields)
        writer.writeheader()
        for r in ordered:
            for s in r["signals"]:
                writer.writerow(
                    {
                        "recordId": r["recordId"],
                        "collection": r["collection"],
                        "classification": s["classification"],
                        "domain": s["domain"],
                        "code": s["code"],
                        "stepIndex": s.get("stepIndex", ""),
                        "timestamp": s.get("timestamp", ""),
                        "summary": s["summary"],
                        "evidenceJson": json.dumps(
                            s.get("evidence", {}), ensure_ascii=False, sort_keys=True
                        )
                        if s.get("evidence")
                        else "",
                    }
                )

    written_files.extend([index_path, summary_path, report_md_path, summary_csv_path, signals_csv_path])

    # Reproducible SHA256SUMS manifest across all written files (sorted by relative path).
    manifest_lines = []
    for fpath in sorted(written_files, key=lambda p: p.relative_to(out_dir).as_posix()):
        rel = fpath.relative_to(out_dir).as_posix()
        manifest_lines.append(f"{sha256_file(fpath)}  {rel}")
    (out_dir / "SHA256SUMS").write_text("\n".join(manifest_lines) + "\n", encoding="utf-8")

    return summary
