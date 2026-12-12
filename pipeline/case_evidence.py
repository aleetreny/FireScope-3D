"""Offline, per-case derivatives of the public register crosswalks and quality review."""
from collections import defaultdict
import csv
from hashlib import sha256
from io import TextIOWrapper
import json
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[1]
RECORDS = ROOT / "data/processed"


def read(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def series(row):
    def number(key):
        return float(row[key]) if row[key] else None

    return {
        "row": int(row["source_row"]),
        "stamp": row["REPORT_TO_DATE"],
        "zone": row["LOCAL_TIMEZONE"] or None,
        "areaHa": number("area_ha"),
        "contained": number("contained_or_completed_pct"),
        "personnel": number("TOTAL_PERSONNEL"),
        "aircraft": number("TOTAL_AERIAL"),
        "destroyed": number("STR_DESTROYED"),
        "flags": [name for name in ("date_only", "same_timestamp", "personnel_fractional", "reported_area_decrease")
                  if row[name] == "True"],
    }


def build(archive, out):
    meta = json.loads((RECORDS / "us-reports/index.json").read_text())
    if sha256(archive.read_bytes()).hexdigest() != meta["sha256"]:
        raise ValueError("Unexpected ICS-209-PLUS release")
    links = defaultdict(dict)
    reports = {}
    with zipfile.ZipFile(archive) as z:
        for item in read(RECORDS / "us-reports/gofer.csv"):
            key = item["gofer"]
            if item["status"] == "outside_edition":
                continue
            with z.open(f"cases/{key}.csv") as f:
                group = list(csv.DictReader(TextIOWrapper(f, encoding="utf-8-sig")))
            if not group or any(r["registry_id"] != item["incident"] for r in group):
                raise ValueError(key)
            reports[key] = [series(row) for row in group]
            links[key]["reports"] = {
                "id": item["incident"], "name": item["source_name"], "status": item["status"],
                "count": len(group), "credit": meta["credit"],
            }
    if len(reports) != 17 or sum(map(len, reports.values())) != meta["linkedReports"]:
        raise ValueError("Missing situation report")
    for pt in read(RECORDS / "portugal-links/pt_firesprd_icnf_summary.csv"):
        if pt["is_identity_claim"] != "False":
            raise ValueError("Unexpected identity claim")
        links[pt["pt_id"]]["icnf"] = {
            "id": pt["best_icnf_record_id"], "source": pt["best_icnf_source_layer"],
            "url": pt["best_icnf_wfs_url"], "status": pt["link_class"],
            "start": pt["best_icnf_start_utc"] or None, "end": pt["best_icnf_end_utc"] or None,
            "review": pt["date_discrepancy_flags"] or None, "iou": float(pt["best_iou_epsg3035"]),
            "area": float(pt["best_icnf_area_ha_epsg3035"]), "count": int(pt["same_year_intersecting_count"]),
        }
    for finding in read(ROOT / "docs/lab/source_reconciliation.csv"):
        links[finding["record_id"]].setdefault("review", []).append({
            "code": finding["signal_code"], "verdict": finding["verdict"],
            "step": int(finding["step_index"]) + 1 if finding["step_index"] else None,
            "ref": finding["primary_ref"], "evidence": finding["primary_measurement"],
        })
    out.mkdir(exist_ok=True, parents=True)
    for name, data in [("catalogue", links), *reports.items()]:
        encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True, allow_nan=False)
        (out / (name + ".json")).write_text(encoded + "\n", encoding="utf-8")
    return links


if __name__ == "__main__":
    build(ROOT / "data/cache/us-reports/us-reports.zip", RECORDS / "case-evidence")
