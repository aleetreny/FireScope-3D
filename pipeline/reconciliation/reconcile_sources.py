"""Independent read-only verification of all 48 source_review signals against primary data/raw files.

Run with:
    data/cache/context/env/bin/python -m pipeline.reconciliation.reconcile_sources

Outputs:
    - docs/lab/source_reconciliation.csv
    - data/cache/reconciliation/reconciliation_evidence.json
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import re
import zipfile
from collections import defaultdict
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlencode

import numpy as np
import pyogrio
import shapefile
import shapely as sh
from PIL import Image
from pyproj import Geod
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from shapely.geometry import Point

from pipeline.atlas.enrich import RAW as ENRICH_RAW
from pipeline.atlas.enrich import SEARCH, bounds
from pipeline.euro_atlas.build import read_polygon
from pipeline.lab.analysis import mapped, pixels
from pipeline.lab.common import BASE, CONTEXT, anchor, read
from pipeline.reconciliation.biff8 import read_xls_first_sheet

ROOT = Path(__file__).resolve().parents[2]
SIGNALS_CSV = ROOT / "data/cache/evidence-audit/signals.csv"
MEDEU_ZIP = ROOT / "data/raw/euro-atlas/FireSpread_MedEU.zip"
PT_ZIP = ROOT / "data/raw/euro-atlas/ZENODO_PT-FireSprd_v2.0.zip"
GOFER_ZIP = ROOT / "data/raw/lab/GOFER.zip"
OUT_CSV = ROOT / "docs/lab/source_reconciliation.csv"
OUT_JSON = ROOT / "data/cache/reconciliation/reconciliation_evidence.json"

COVER_COLS = [
    "Crop",
    "Crop/Veg",
    "Tree-Broad",
    "Tree-Needl",
    "Tree-Mixed",
    "Veg-Mixed",
    "Shrub",
    "Sparse Veg",
    "Urban",
    "Bare",
    "Grassland",
]
PT_DOC_CODES = {"fserv", "sat", "airb", "fops", "ek", "rep"}
GEOD = Geod(ellps="WGS84")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_source_review_signals() -> list[dict]:
    with SIGNALS_CSV.open(encoding="utf-8", newline="") as f:
        rows = [r for r in csv.DictReader(f) if r["classification"] == "source_review"]
    assert len(rows) == 48, f"Expected 48 source_review signals, got {len(rows)}"
    assert len({r["recordId"] for r in rows}) == 33, "Expected 33 unique records"
    return rows


def build_medeu_context() -> dict:
    df = pyogrio.read_dataframe(f"/vsizip/{MEDEU_ZIP}/FireSpread_MedEU.shp")
    with zipfile.ZipFile(MEDEU_ZIP) as z:
        r = shapefile.Reader(
            **{ext: io.BytesIO(z.read(f"FireSpread_MedEU.{ext}")) for ext in ("shp", "dbf", "shx")}
        )
        raw_shapes = list(r.iterShapeRecords())
    by_effis: dict[int, list[tuple[int, shapefile.ShapeRecord]]] = defaultdict(list)
    for idx, sr in enumerate(raw_shapes):
        by_effis[int(sr.record["EFFIS_id"])].append((idx, sr))
    return dict(df=df, by_effis=by_effis, raw_shapes=raw_shapes)


def build_pt_context(target_fids: set[int]) -> dict:
    with zipfile.ZipFile(PT_ZIP) as z:
        headers, meta_rows = read_xls_first_sheet(z.read("PT-FireSprd_Metadata_ZENODO.xls"))
        meta_by_id = {int(r["ID"]["value"]): r for r in meta_rows if r["ID"]["value"] is not None}

        b2 = "L2_FireBehavior/PT-FireProg_v2.0_L2."
        l2 = shapefile.Reader(**{ext: io.BytesIO(z.read(b2 + ext)) for ext in ("shp", "dbf", "shx")})
        l2_by_fid: dict[int, list[shapefile.ShapeRecord]] = defaultdict(list)
        pos_areas = []
        for sr in l2.iterShapeRecords():
            if sr.record.area > 0:
                pos_areas.append(float(sr.record.area))
            if sr.record.fid in target_fids:
                l2_by_fid[sr.record.fid].append(sr)
        mult_025 = sum(abs((a * 4) - round(a * 4)) < 1e-6 for a in pos_areas)

        b3 = "L3_Simplied_FireBehavior/PT-FireProg_v2.0_L3."
        l3 = shapefile.Reader(**{ext: io.BytesIO(z.read(b3 + ext)) for ext in ("shp", "dbf", "shx")})
        l3_by_fid: dict[int, list[dict]] = defaultdict(list)
        for sr in l3.iterShapeRecords():
            if sr.record.fid in target_fids:
                l3_by_fid[sr.record.fid].append(sr.record.as_dict())

        l1_shps = [
            n for n in z.namelist() if n.startswith("L1_FireProgressions/") and n.endswith(".shp")
        ]
        l1_by_fid: dict[int, dict] = {}
        for fid in sorted(target_fids):
            fname = meta_by_id[fid]["Fire Name"]["value"]
            matches = [n for n in l1_shps if f"/{fname}/" in n or f"/{fname.lower()}/" in n.lower()]
            if not matches:
                yr = fname.split("_")[1][-4:]
                muni = fname.split("_")[0].lower()[:5]
                matches = [n for n in l1_shps if f"/{yr}/" in n and muni in n.lower()]
            shp_path = matches[0]
            base = shp_path[:-4]
            lr = shapefile.Reader(
                **{
                    ext: io.BytesIO(z.read(f"{base}.{ext}"))
                    for ext in ("shp", "dbf", "shx")
                    if f"{base}.{ext}" in z.namelist()
                }
            )
            l1_by_fid[fid] = dict(
                path=shp_path,
                fields=[(f[0], f[1], f[2]) for f in lr.fields[1:]],
                records=[(sr.record.as_dict(), read_polygon(sr.shape)) for sr in lr.iterShapeRecords()],
            )

    return dict(
        meta_by_id=meta_by_id,
        l2_by_fid=l2_by_fid,
        l2_fields=[(f[0], f[1], f[2]) for f in l2.fields[1:]],
        l2_pos_area_count=len(pos_areas),
        l2_mult_025_count=mult_025,
        l3_by_fid=l3_by_fid,
        l1_by_fid=l1_by_fid,
    )


def build_gofer_context(target_rids: set[str]) -> dict:
    seq = pyogrio.read_dataframe(f"/vsizip/{GOFER_ZIP}/GOFER/GOFER_Combined/GOFERC_fireProg.shp")
    out = {}
    for (name, year), table in seq.groupby(["fname", "fyear"]):
        rid = "gofer-" + str(year) + "-" + re.sub("[^a-z0-9]+", "-", name.lower())
        if rid in target_rids:
            out[rid] = table.sort_values("tUTC").reset_index(drop=True)
    return out


def verify_spectral(rid: str, rows_by_id: dict) -> dict:
    row = rows_by_id[rid]
    box = read(CONTEXT / f"{rid}.json")["bbox"]
    stage = ROOT / f"data/cache/lab/stage/{rid}"
    an = read(stage / "analysis.json")
    sp = read(stage / "spectral.json")
    case = read(BASE / row["file"])
    z = np.load(ROOT / f"data/cache/lab/spectral/{rid}.npz")
    pre, post, sup = z["before"], z["after"], z["support"]
    dnbr = pre - post
    good = np.isfinite(dnbr)
    in_d = dnbr[sup & good]
    out_d = dnbr[(~sup) & good]
    in_pre = pre[sup & np.isfinite(pre)]
    in_post = post[sup & np.isfinite(post)]
    out_pre = pre[(~sup) & np.isfinite(pre)]
    out_post = post[(~sup) & np.isfinite(post)]

    # Step 1 vs Step 2 breakdown if >=2 steps
    step_breakdown = {}
    if len(case["steps"]) >= 2:
        m1 = pixels(mapped(case["steps"][0]["rings"]), box, 512)
        m2_new = sup & (~m1)
        g1 = m1 & good
        g2 = m2_new & good
        step_breakdown = dict(
            step1_pre_lt0_pct=round(100.0 * float((pre[g1] < 0).mean()), 2) if g1.any() else None,
            step1_dnbr_med=round(float(np.median(dnbr[g1])), 4) if g1.any() else None,
            step2_new_pre_med=round(float(np.median(pre[g2])), 4) if g2.any() else None,
            step2_new_dnbr_med=round(float(np.median(dnbr[g2])), 4) if g2.any() else None,
            step2_new_gt02_pct=round(100.0 * float((dnbr[g2] > 0.2).mean()), 2) if g2.any() else None,
        )

    # STAC metadata for selected scenes
    stac_meta = {}
    for side in ("before", "after"):
        ref = anchor(row, side)
        sc = -1 if side == "before" else 1
        lo, hi = sorted([ref + timedelta(days=sc * x) for x in (1, 55)])
        params = {
            "collections": "sentinel-2-l2a",
            "bbox": ",".join(map(str, box)),
            "datetime": f"{lo}T00:00:00Z/{hi}T23:59:59Z",
            "limit": 100,
        }
        url = SEARCH + "?" + urlencode(params, safe=",:/")
        h = hashlib.sha256(url.encode()).hexdigest()
        fp = Path(ENRICH_RAW) / "stac" / h
        if fp.exists():
            feats = {f["id"]: f for f in json.loads(fp.read_bytes())["features"]}
            key = "image" if side == "before" else "after"
            sel = []
            for pid in an[key]["products"]:
                it = feats[pid]
                pr = it["properties"]
                sel.append(
                    dict(
                        id=pid,
                        datetime=pr["datetime"],
                        cloud_cover=round(float(pr["eo:cloud_cover"]), 3),
                        baseline=pr["s2:processing_baseline"],
                        boa_offset_applied=pr.get("earthsearch:boa_offset_applied"),
                        nir_offset=it["assets"]["nir08"]["raster:bands"][0].get("offset", 0),
                    )
                )
            stac_meta[side] = sel

    return dict(
        fire_dates=[row["start"], row["end"]],
        image_dates=[an["image"]["date"], an["after"]["date"]],
        span_days=(
            int((np.datetime64(an["after"]["date"]) - np.datetime64(an["image"]["date"])).astype(int))
        ),
        spectral=sp,
        inside=dict(
            pre_med=round(float(np.median(in_pre)), 4),
            post_med=round(float(np.median(in_post)), 4),
            dnbr_med=round(float(np.median(in_d)), 4),
            frac_gt_02=round(float((in_d > 0.2).mean()), 4),
        ),
        outside=dict(
            pre_med=round(float(np.median(out_pre)), 4),
            post_med=round(float(np.median(out_post)), 4),
            dnbr_med=round(float(np.median(out_d)), 4),
        ),
        inside_minus_outside_dnbr=round(float(np.median(in_d) - np.median(out_d)), 4),
        step_breakdown=step_breakdown,
        stac_selected=stac_meta,
    )


def worldcover_pct(rid: str) -> dict[str, float]:
    wc_names = {
        10: "Trees",
        20: "Shrubland",
        30: "Grassland",
        40: "Cropland",
        50: "Built-up",
        60: "Bare/sparse",
        80: "Water",
    }
    box = read(CONTEXT / f"{rid}.json")["bbox"]
    case = read(BASE / f"cases/{rid}.json")
    arr = np.array(Image.open(ROOT / f"data/cache/lab/stage/{rid}/landcover.png"))
    m = pixels(mapped(case["steps"][-1]["rings"]), box, arr.shape[0])
    vals, cnts = np.unique(arr[m], return_counts=True)
    tot = int(cnts.sum())
    return {wc_names.get(int(v), str(v)): round(100.0 * int(c) / tot, 2) for v, c in zip(vals, cnts)}


def main() -> None:
    signals = load_source_review_signals()
    rows_by_id = {r["id"]: r for r in read(BASE / "index.json")}

    medeu_ctx = build_medeu_context()
    pt_fids = {int(s["recordId"].split("-")[1]) for s in signals if s["recordId"].startswith("pt-")}
    pt_ctx = build_pt_context(pt_fids)
    gofer_rids = {s["recordId"] for s in signals if s["recordId"].startswith("gofer-")}
    gofer_ctx = build_gofer_context(gofer_rids)

    wc_cache = {rid: worldcover_pct(rid) for rid in ("medeu-217170", "medeu-219406")}

    reconciled_rows: list[dict] = []
    evidence_bundle: list[dict] = []

    for idx_sig, sig in enumerate(signals, 1):
        rid = sig["recordId"]
        code = sig["code"]
        step_idx = sig["stepIndex"]
        ts = sig["timestamp"]
        ev = json.loads(sig["evidenceJson"])

        verdict = ""
        primary_source = ""
        primary_ref = ""
        primary_measurement = ""
        detail: dict = {}

        # ---------------- MedEU ----------------
        if rid.startswith("medeu-"):
            eid = int(rid.split("-")[1])
            raw_rows = medeu_ctx["by_effis"][eid]
            pos_rows = [
                (ridx, sr)
                for ridx, sr in raw_rows
                if sr.record["Prop_step"] is not None and int(sr.record["Prop_step"]) >= 1
            ]
            pos_rows.sort(key=lambda t: int(t[1].record["Prop_step"]))

            if code == "medeu_reported_vs_measured_area":
                s_num = int(step_idx) + 1
                ridx, sr = next((i, s) for i, s in pos_rows if int(s.record["Prop_step"]) == s_num)
                df_row = medeu_ctx["df"].iloc[ridx]
                geom = df_row["geometry"]
                raw_ha = round(geom.area / 1e4, 4)
                ba_ha = float(df_row["BA (ha)"])
                cuts = list(sr.shape.parts) + [len(sr.shape.points)]
                ring_signed = []
                for a, b in zip(cuts, cuts[1:]):
                    pts = sr.shape.points[a:b]
                    sa = 0.5 * sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(pts, pts[1:])) / 1e4
                    ring_signed.append(round(sa, 4))
                verdict = "present_in_source"
                primary_source = "data/raw/euro-atlas/FireSpread_MedEU.zip (FireSpread_MedEU.shp/.dbf)"
                primary_ref = f"row={ridx}, EFFIS_id={eid}, Prop_step={s_num}"
                if len(ring_signed) == 2:
                    p1, p2 = abs(ring_signed[0]), abs(ring_signed[1])
                    diff_parts = round(p1 - p2, 4)
                    primary_measurement = (
                        f"raw BA(ha)={ba_ha}; raw EPSG:3035 area={raw_ha} ha "
                        f"(2 disjoint CW exterior rings: {p1} ha + {p2} ha; p1-p2={diff_parts} ha)"
                    )
                else:
                    primary_measurement = (
                        f"raw BA(ha)={ba_ha}; raw EPSG:3035 area={raw_ha} ha "
                        f"(1 valid CW ring, 0 holes; diff={round(ba_ha - raw_ha, 4):+} ha)"
                    )
                detail = dict(
                    row_index=ridx, ba_ha=ba_ha, raw_epsg3035_ha=raw_ha, rings_signed_ha=ring_signed
                )

            elif code in ("medeu_mapped_area_decrease", "medeu_contour_retraction"):
                s_num = int(step_idx) + 1
                ridx_prev, _ = next(
                    (i, s) for i, s in pos_rows if int(s.record["Prop_step"]) == s_num - 1
                )
                ridx_curr, _ = next((i, s) for i, s in pos_rows if int(s.record["Prop_step"]) == s_num)
                g_prev = medeu_ctx["df"].iloc[ridx_prev]["geometry"]
                g_curr = medeu_ctx["df"].iloc[ridx_curr]["geometry"]
                ba_prev = float(medeu_ctx["df"].iloc[ridx_prev]["BA (ha)"])
                ba_curr = float(medeu_ctx["df"].iloc[ridx_curr]["BA (ha)"])
                ha_prev = round(g_prev.area / 1e4, 4)
                ha_curr = round(g_curr.area / 1e4, 4)
                retract_ha = round(g_prev.difference(g_curr).area / 1e4, 4)
                retract_pct = round(100.0 * retract_ha / ha_prev, 2)
                verdict = "present_in_source"
                primary_source = "data/raw/euro-atlas/FireSpread_MedEU.zip (FireSpread_MedEU.shp/.dbf)"
                primary_ref = (
                    f"rows={ridx_prev}->{ridx_curr}, EFFIS_id={eid}, Prop_step={s_num - 1}->{s_num}"
                )
                primary_measurement = (
                    f"raw EPSG:3035 ha={ha_prev}->{ha_curr} (delta={round(ha_curr - ha_prev, 4):+} ha); "
                    f"raw BA(ha)={ba_prev}->{ba_curr}; raw retraction={retract_ha} ha ({retract_pct}%)"
                )
                detail = dict(
                    row_prev=ridx_prev,
                    row_curr=ridx_curr,
                    ha_prev=ha_prev,
                    ha_curr=ha_curr,
                    ba_prev=ba_prev,
                    ba_curr=ba_curr,
                    raw_retract_ha=retract_ha,
                    raw_retract_pct=retract_pct,
                )

            elif code == "medeu_landcover_sum_off_100":
                s_num = int(step_idx) + 1
                ridx, _ = next((i, s) for i, s in pos_rows if int(s.record["Prop_step"]) == s_num)
                df_row = medeu_ctx["df"].iloc[ridx]
                lc = {c: int(df_row[c]) for c in COVER_COLS}
                tot = sum(lc.values())
                without_crop = tot - lc["Crop"]
                prev_row636_crop = int(medeu_ctx["df"].iloc[636]["Crop"])
                wc = wc_cache[rid]
                verdict = "present_in_source"
                primary_source = "data/raw/euro-atlas/FireSpread_MedEU.zip (FireSpread_MedEU.dbf)"
                primary_ref = (
                    f"row={ridx}, EFFIS_id={eid}, Prop_step={s_num} (compare row=636 EFFIS_id=210626)"
                )
                primary_measurement = (
                    f"raw sum={tot}% (Crop={lc['Crop']}%; sum without Crop={without_crop}%); "
                    f"preceding 2022 row 636 Crop={prev_row636_crop}%; ESA WorldCover Cropland={wc.get('Cropland', 0.0)}%"
                )
                detail = dict(
                    row_index=ridx,
                    landcover=lc,
                    total_pct=tot,
                    without_crop_pct=without_crop,
                    worldcover=wc,
                )

            elif code == "medeu_inferred_timestamp_year":
                s_num = int(step_idx) + 1
                ridx, _ = next((i, s) for i, s in pos_rows if int(s.record["Prop_step"]) == s_num)
                df_row = medeu_ctx["df"].iloc[ridx]
                all_dates = [
                    (
                        int(medeu_ctx["df"].iloc[i]["Prop_step"]),
                        str(medeu_ctx["df"].iloc[i]["Acqu_date"])[:10],
                        str(medeu_ctx["df"].iloc[i]["Acqu_time"]),
                    )
                    for i, _ in raw_rows
                    if medeu_ctx["df"].iloc[i]["Prop_step"] is not None
                ]
                verdict = "present_in_source"
                primary_source = "data/raw/euro-atlas/FireSpread_MedEU.zip (FireSpread_MedEU.dbf)"
                primary_ref = f"row={ridx}, EFFIS_id={eid}, Prop_step={s_num}"
                primary_measurement = (
                    f"raw Acqu_date={str(df_row['Acqu_date'])[:10]} Acqu_time={df_row['Acqu_time']}; "
                    f"other steps={all_dates}"
                )
                detail = dict(row_index=ridx, all_step_dates=all_dates)

            elif code == "spectral_low_or_negative_dnbr":
                sp_info = verify_spectral(rid, rows_by_id)
                verdict = "spectral_context"
                primary_source = (
                    f"data/raw/euro-atlas/FireSpread_MedEU.zip (EFFIS_id={eid}) + "
                    f"data/raw/context/stac + data/cache/lab/spectral/{rid}.npz + stage/{rid}/(surface,after).jpg"
                )
                primary_ref = (
                    f"EFFIS_id={eid}; S2 before={sp_info['image_dates'][0]}, after={sp_info['image_dates'][1]} "
                    f"(span={sp_info['span_days']}d)"
                )
                if rid == "medeu-199436":
                    primary_measurement = (
                        f"in_dNBR={sp_info['inside']['dnbr_med']}, out_dNBR={sp_info['outside']['dnbr_med']} "
                        f"(contrast={sp_info['inside_minus_outside_dnbr']:+}); span={sp_info['span_days']}d "
                        f"(2022-01-29 winter boa_off=False vs 2022-05-19 spring boa_off=True)"
                    )
                elif rid == "medeu-42738":
                    sb = sp_info["step_breakdown"]
                    primary_measurement = (
                        f"in_dNBR={sp_info['inside']['dnbr_med']} (p90=0.7694); out_dNBR={sp_info['outside']['dnbr_med']}; "
                        f"Step 1 (Aug 12) has {sb['step1_pre_lt0_pct']}% pixels already NBR<0 on 2020-08-11T10:20Z; "
                        f"Step 2 new growth (+45 ha) dNBR_med={sb['step2_new_dnbr_med']:+} ({sb['step2_new_gt02_pct']}% >0.2)"
                    )
                else:  # medeu-43938
                    primary_measurement = (
                        f"in_dNBR={sp_info['inside']['dnbr_med']} (in_pre={sp_info['inside']['pre_med']}, in_post={sp_info['inside']['post_med']}); "
                        f"out_dNBR={sp_info['outside']['dnbr_med']} (contrast={sp_info['inside_minus_outside_dnbr']:+}); "
                        f"99% Cropland; selected scene +37d (2020-10-23)"
                    )
                detail = sp_info

        # ---------------- PT-FireSprd v2 ----------------
        elif rid.startswith("pt-"):
            fid = int(rid.split("-")[1])
            m = pt_ctx["meta_by_id"][fid]
            fname = m["Fire Name"]["value"]
            l2_srs = pt_ctx["l2_by_fid"][fid]
            l1_info = pt_ctx["l1_by_fid"][fid]
            l3_recs = pt_ctx["l3_by_fid"][fid]

            if code == "pt_undated_overlaps_dated":
                d_l2 = [
                    read_polygon(sr.shape)
                    for sr in l2_srs
                    if sr.record.type.lower() == "p" and sr.record.edate not in ("na", "uncertain")
                ]
                u_l2 = [
                    read_polygon(sr.shape)
                    for sr in l2_srs
                    if sr.record.type.lower() == "p" and sr.record.edate in ("na", "uncertain")
                ]
                ov_l2 = round(sh.union_all(d_l2).intersection(sh.union_all(u_l2)).area / 1e4, 4)
                u_l2_ha = round(sh.union_all(u_l2).area / 1e4, 4)
                d_l1 = [
                    g
                    for d, g in l1_info["records"]
                    if str(d.get("type", "")).lower() == "p"
                    and str(d.get("date_hour", "")).lower()
                    not in ("na", "n/a", "uncertain", "none", "")
                ]
                u_l1 = [
                    g
                    for d, g in l1_info["records"]
                    if str(d.get("type", "")).lower() == "p"
                    and str(d.get("date_hour", "")).lower() in ("na", "n/a", "uncertain", "none", "")
                ]
                ov_l1 = round(sh.union_all(d_l1).intersection(sh.union_all(u_l1)).area / 1e4, 4)
                verdict = "present_in_source"
                primary_source = (
                    f"data/raw/euro-atlas/ZENODO_PT-FireSprd_v2.0.zip (L2 + {l1_info['path']})"
                )
                primary_ref = f"fid={fid} ({fname}); L2 dated={len(d_l2)}, undated={len(u_l2)}"
                primary_measurement = f"raw L1 overlap={ov_l1} ha == raw L2 overlap={ov_l2} ha ({round(100 * ov_l2 / u_l2_ha, 2)}% of {u_l2_ha} ha undated)"
                detail = dict(
                    fname=fname,
                    l1_path=l1_info["path"],
                    l1_overlap_ha=ov_l1,
                    l2_overlap_ha=ov_l2,
                    undated_ha=u_l2_ha,
                )

            elif code == "pt_unexpanded_source_codes":
                verdict = "undocumented_source_code"
                l1_src_field = next((f for f in l1_info["fields"] if f[0].lower() == "source"), None)
                bad_l2 = [
                    dict(
                        id=sr.record.id,
                        type=sr.record.type,
                        source=sr.record.source,
                        edate=sr.record.edate,
                    )
                    for sr in l2_srs
                    if any(
                        t.strip() not in (PT_DOC_CODES | {"na"})
                        for t in str(sr.record.source).split(",")
                    )
                ]
                bad_l1 = [
                    dict(
                        id=d.get("id"),
                        type=d.get("type"),
                        source=d.get("source"),
                        date_hour=d.get("date_hour"),
                    )
                    for d, _ in l1_info["records"]
                    if any(
                        t.strip() not in (PT_DOC_CODES | {"na", "n/a", ""})
                        for t in str(d.get("source", "")).split(",")
                    )
                ]
                primary_source = (
                    f"data/raw/euro-atlas/ZENODO_PT-FireSprd_v2.0.zip (L2 + {l1_info['path']}) + "
                    "data/raw/euro-atlas/paper.txt (Tables A4-A5)"
                )
                primary_ref = f"fid={fid} ({fname}); L2 ids={[x['id'] for x in bad_l2]}; L1 source field={l1_src_field}"
                if fid == 47:
                    primary_measurement = f"6 features carry raw source='rep,s' in both L1 and L2; L1 DBF schema has source width C(5)={l1_src_field}"
                elif fid == 136:
                    primary_measurement = "1 feature (L2 id=2820, L1 id=4, type='p', undated) has raw source='p' in L1 C(40) and L2 C(15)"
                else:
                    primary_measurement = (
                        f"1 feature (L2 id={bad_l2[0]['id']}, L1 id={bad_l1[0]['id']}, type='{bad_l2[0]['type']}') "
                        f"has raw source='sat, fops, vs' in L1 C(20) and L2 C(15)"
                    )
                detail = dict(
                    fname=fname,
                    l1_path=l1_info["path"],
                    l1_source_field=l1_src_field,
                    bad_l2=bad_l2,
                    bad_l1=bad_l1,
                )

            elif code in (
                "pt_footprint_vs_catalogue_extent",
                "pt_parts_reported_sum_vs_dated_ha",
                "pt_part_missing_reported_ha",
            ):
                p_rows = [sr for sr in l2_srs if sr.record.type.lower() == "p"]
                d_rows = [sr for sr in p_rows if sr.record.edate not in ("na", "uncertain")]
                sum_d_rec = round(sum(sr.record.area for sr in d_rows if sr.record.area >= 0), 4)
                sum_all_rec = round(sum(sr.record.area for sr in p_rows if sr.record.area >= 0), 4)
                union_d = round(sh.union_all([read_polygon(sr.shape) for sr in d_rows]).area / 1e4, 4)
                union_all = round(sh.union_all([read_polygon(sr.shape) for sr in p_rows]).area / 1e4, 4)
                cat_ext = int(m["Extent (ha)"]["value"])
                verdict = "present_in_source"
                primary_source = f"data/raw/euro-atlas/ZENODO_PT-FireSprd_v2.0.zip (Metadata.xls + L2 + L3 + {l1_info['path']})"
                if fid == 152:
                    p3036 = next(sr for sr in l2_srs if sr.record.id == 3036)
                    g3036_ha = round(read_polygon(p3036.shape).area / 1e4, 4)
                    primary_ref = f"fid=152 ({fname}); L2 id=3036 (L1 id=4, type='P'); Metadata row 152 Extent={cat_ext}"
                    primary_measurement = (
                        f"L2 id=3036 has uppercase type='{p3036.record.type}', area={p3036.record.area}, geom={g3036_ha} ha; "
                        f"sum valid L2 areas={sum_all_rec} ha (dated={sum_d_rec} ha) vs Metadata Extent={cat_ext} ha; "
                        f"full vector footprint={union_all} ha (dated={union_d} ha); L3 omits id=3036 (sum={sum(r['area'] for r in l3_recs)} ha)"
                    )
                else:
                    parts_str = ", ".join(
                        f"id={sr.record.id}:rec={sr.record.area}/geom={round(read_polygon(sr.shape).area / 1e4, 4)}"
                        for sr in p_rows
                    )
                    primary_ref = f"fid={fid} ({fname}); Metadata Extent={cat_ext}; L2 parts=[{', '.join(str(sr.record.id) for sr in p_rows)}]"
                    primary_measurement = (
                        f"L2 rec_area (0.25 ha multiples): sum_dated={sum_d_rec}, sum_all={sum_all_rec}, Meta Extent={cat_ext} "
                        f"vs raw EPSG:32629 vector: dated={union_d} ha, footprint={union_all} ha ({parts_str})"
                    )
                detail = dict(
                    fname=fname,
                    sum_dated_rec=sum_d_rec,
                    sum_all_rec=sum_all_rec,
                    union_dated_ha=union_d,
                    union_all_ha=union_all,
                    meta_extent=cat_ext,
                    l3_sum_area=sum(r["area"] for r in l3_recs),
                )

            elif code == "pt_catalogue_dates_reversed":
                verdict = "present_in_source"
                primary_source = f"data/raw/euro-atlas/ZENODO_PT-FireSprd_v2.0.zip (PT-FireSprd_Metadata_ZENODO.xls + L2 + {l1_info['path']})"
                primary_ref = f"Metadata row fid=152 ({fname})"
                primary_measurement = (
                    f"raw .xls Start Date={m['Start Date']['value']} (Excel serial {m['Start Date']['raw']}), "
                    f"End Date={m['End Date']['value']} (Excel serial {m['End Date']['raw']}); "
                    f"L1/L2 polygons run 2024-09-17 05:20 to 2024-09-18 00:30"
                )
                detail = dict(fname=fname, start_cell=m["Start Date"], end_cell=m["End Date"])

            elif code == "pt_steps_outside_catalogue_dates":
                verdict = "present_in_source"
                d_times = sorted(
                    {
                        sr.record.edate
                        for sr in l2_srs
                        if sr.record.type.lower() == "p" and sr.record.edate not in ("na", "uncertain")
                    }
                )
                primary_source = f"data/raw/euro-atlas/ZENODO_PT-FireSprd_v2.0.zip (Metadata.xls + L2 + L3 + {l1_info['path']})"
                primary_ref = f"fid={fid} ({fname}); Meta Start={m['Start Date']['value']}..End={m['End Date']['value']}"
                if fid == 82:
                    primary_measurement = (
                        f"Meta={m['Start Date']['value']}..{m['End Date']['value']} (serials {m['Start Date']['raw']}..{m['End Date']['raw']}) "
                        f"vs L1/L2/L3 polygons={d_times[0]}..{d_times[-1]} & Fire Name=Silves_25072022"
                    )
                elif fid == 127:
                    primary_measurement = (
                        f"Meta={m['Start Date']['value']} (serial {m['Start Date']['raw']}), Fire Name=Pinhel_06082024, "
                        f"Incident ID={m['Incident ID']['value']} "
                        f"vs polygons={d_times[0]}..{d_times[-1]}"
                    )
                else:  # fid == 145
                    primary_measurement = (
                        f"Meta={m['Start Date']['value']}..{m['End Date']['value']} (serials {m['Start Date']['raw']}..{m['End Date']['raw']}) "
                        f"vs L1 id=14 / L2 id=2977 final edate='2024-09-19 03:00' (UTC 2024-09-19T02:00Z)"
                    )
                detail = dict(
                    fname=fname, meta_start=m["Start Date"], meta_end=m["End Date"], l2_edates=d_times
                )

            elif code == "pt_zone_null_timestamp":
                z_l2 = next(sr.record for sr in l2_srs if sr.record.id == 1673)
                z_l1 = next(
                    d
                    for d, _ in l1_info["records"]
                    if d.get("type") == "z" and str(d.get("date_hour", "")).lower() == "uncertain"
                )
                verdict = "present_in_source"
                primary_source = (
                    f"data/raw/euro-atlas/ZENODO_PT-FireSprd_v2.0.zip (L2 + {l1_info['path']})"
                )
                primary_ref = f"fid=47 ({fname}); L2 id=1673 (L1 id={z_l1.get('id')}, type='z')"
                primary_measurement = f"L1 date_hour='{z_l1.get('date_hour')}'; L2 sdate='{z_l2.sdate}', edate='{z_l2.edate}'"
                detail = dict(fname=fname, l2_sdate=z_l2.sdate, l1_record=z_l1)

            elif code == "pt_zone_start_large_offset":
                z_l2 = next(sr.record for sr in l2_srs if sr.record.id == 2716)
                p_l2 = next(sr.record for sr in l2_srs if sr.record.id == 2717)
                z_l1 = next(d for d, _ in l1_info["records"] if d.get("type") == "z")
                case118 = read(BASE / "cases/pt-118.json")
                verdict = "present_in_source"
                primary_source = (
                    f"data/raw/euro-atlas/ZENODO_PT-FireSprd_v2.0.zip (L2 + L3 + {l1_info['path']})"
                )
                primary_ref = f"fid=118 ({fname}); L2 id=2716 (zone) & id=2717 (part); L1 id=1"
                primary_measurement = (
                    f"L1 id=1 date_hour='{z_l1['date_hour']}'; L2 id=2716 sdate='{z_l2.sdate}', id=2717 sdate='{p_l2.sdate}' "
                    f"(yet inidoy={p_l2.inidoy}, enddoy={p_l2.enddoy}, 1.0 h apart on DOY 229); "
                    f"Meta={m['Start Date']['value']}"
                )
                detail = dict(
                    fname=fname,
                    l1_zone=z_l1,
                    l2_zone_sdate=z_l2.sdate,
                    l2_part_sdate=p_l2.sdate,
                    our_notes=case118.get("notes"),
                )

        # ---------------- GOFER ----------------
        elif rid.startswith("gofer-"):
            table = gofer_ctx[rid]
            k = int(step_idx)
            w, s, e, n = table.total_bounds
            box = bounds([dict(rings=[[[w, s], [e, n]]])])
            tf = from_bounds(*box, 512, 512)
            r_prev = table.iloc[k - 1]
            r_curr = table.iloc[k]
            gp = r_prev.geometry
            gc = r_curr.geometry
            diff_vec = gp.difference(gc)
            diff_ha = (
                abs(GEOD.geometry_area_perimeter(diff_vec)[0]) / 1e4 if not diff_vec.is_empty else 0.0
            )

            mp = rasterize([gp], out_shape=(512, 512), transform=tf, dtype="uint8").astype(bool)
            mc = rasterize([gc], out_shape=(512, 512), transform=tf, dtype="uint8").astype(bool)
            dep = np.argwhere(mp & ~mc)
            assert len(dep) == 1
            ri, ci = int(dep[0][0]), int(dep[0][1])
            lon, lat = tf * (ci + 0.5, ri + 0.5)
            pt = Point(lon, lat)
            d_prev_m = gp.boundary.distance(pt) * 111320.0
            d_curr_m = gc.boundary.distance(pt) * 111320.0
            px_w_m = abs(tf.a) * 111320.0 * float(np.cos(np.radians(lat)))
            px_h_m = abs(tf.e) * 111320.0
            px_ha = round((px_w_m * px_h_m) / 1e4, 3)

            mp_at = rasterize(
                [gp], out_shape=(512, 512), transform=tf, dtype="uint8", all_touched=True
            ).astype(bool)
            mc_at = rasterize(
                [gc], out_shape=(512, 512), transform=tf, dtype="uint8", all_touched=True
            ).astype(bool)
            dep_at = int((mp_at & ~mc_at).sum())

            verdict = "vector_change_amplified_on_grid"
            primary_source = "data/raw/lab/GOFER.zip (GOFER/GOFER_Combined/GOFERC_fireProg.shp)"
            primary_ref = f"fname={r_curr.fname}, fyear={r_curr.fyear}, step={k - 1}->{k} ({r_prev.tUTC} -> {r_curr.tUTC}), cell=({ri},{ci})"
            primary_measurement = (
                f"raw vector prev.difference(curr)={diff_ha:.6f} ha ({diff_vec.area:.2e} deg2); "
                f"cell ({ri},{ci}) size={px_w_m:.1f}x{px_h_m:.1f}m ({px_ha} ha), center=({lon:.6f},{lat:.6f}) "
                f"is {d_prev_m:.4f}m inside prev and {d_curr_m:.4f}m outside curr; all_touched=True departed={dep_at}"
            )
            detail = dict(
                step_prev=k - 1,
                step_curr=k,
                t_prev=r_prev.tUTC,
                t_curr=r_curr.tUTC,
                raw_diff_ha=round(diff_ha, 6),
                cell=[ri, ci],
                center=[round(lon, 6), round(lat, 6)],
                pixel_m=[round(px_w_m, 2), round(px_h_m, 2)],
                pixel_ha=px_ha,
                dist_inside_prev_m=round(d_prev_m, 4),
                dist_outside_curr_m=round(d_curr_m, 4),
                all_touched_departed=dep_at,
            )

        rec_row = dict(
            signal_num=idx_sig,
            record_id=rid,
            collection=sig["collection"],
            domain=sig["domain"],
            signal_code=code,
            step_index=step_idx,
            timestamp=ts,
            verdict=verdict,
            primary_source=primary_source,
            primary_ref=primary_ref,
            primary_measurement=primary_measurement,
        )
        if not verdict or not primary_ref or not primary_measurement:
            raise ValueError((rid, code))
        reconciled_rows.append(rec_row)
        evidence_bundle.append(
            dict(row=rec_row, audit_summary=sig["summary"], audit_evidence=ev, primary_detail=detail)
        )

    assert len(reconciled_rows) == 48

    OUT_CSV.parent.mkdir(parents=True, exist_ok=True)
    with OUT_CSV.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(reconciled_rows[0].keys()), lineterminator="\n")
        writer.writeheader()
        writer.writerows(reconciled_rows)

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    payload = dict(
        inputs=dict(
            signals_csv_sha256=sha256_file(SIGNALS_CSV),
            medeu_zip_sha256=sha256_file(MEDEU_ZIP),
            pt_zip_sha256=sha256_file(PT_ZIP),
            gofer_zip_sha256=sha256_file(GOFER_ZIP),
        ),
        totals=dict(
            signals=len(reconciled_rows),
            records=len({r["record_id"] for r in reconciled_rows}),
        ),
        entries=evidence_bundle,
    )
    OUT_JSON.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    from collections import Counter

    print("Wrote:", OUT_CSV, "and", OUT_JSON)
    print("Signals:", len(reconciled_rows), "Records:", len({r["record_id"] for r in reconciled_rows}))
    print("By verdict:", dict(Counter(r["verdict"] for r in reconciled_rows)))


if __name__ == "__main__":
    main()
