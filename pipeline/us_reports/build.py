"""Build the complete ICS-209-PLUS v3 wildfire reporting register, separate from satellite observations."""

import io
import json
import subprocess
from datetime import date
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq
import shapely as sh

from pipeline.chronicle.acquire import ROOT, digest
from pipeline.chronicle.publish import META, encode, member

RAW = ROOT / "data/raw/us-reports"
OUT = ROOT / "data/cache/us-reports"
DOI = "https://doi.org/10.6084/m9.figshare.19858927.v3"
SOURCES = {
    "wildfire": (38766504, "a17c08ede2824e9002fcda112301793c9e59ce1f7ed7eb1e16a762be85ade30f"),
    "reference": (38766492, "62fca120a613eab592829c45f2a54b305e8953ba06f482fd0c792a13a70a2ece"),
}
HA = 0.40468564224
CREDIT = (
    "Modified from St. Denis et al. (2022), ICS-209-PLUS v3, "
    + DOI
    + ", CC BY 4.0 https://creativecommons.org/licenses/by/4.0/. Fireline Atlas selected structured fields and added conversions, flags and candidate GOFER links."
)
INCIDENT = """INCIDENT_ID INCIDENT_NUMBER INCIDENT_NAME INCTYP_ABBREVIATION START_YEAR CAUSE COMPLEX DISCOVERY_DATE FINAL_REPORT_DATE LOCAL_TIMEZONE
POO_STATE POO_COUNTY POO_CITY LL_CONFIDENCE LL_UPDATE FUEL_MODEL SUPPRESSION_METHOD WF_PEAK_PERSONNEL_DATE WF_PEAK_AERIAL_DATE WF_MAX_GROWTH_DATE
WF_CESSATION_DATE EVACUATION_REPORTED"""
INC_VALUES = """POO_LATITUDE POO_LONGITUDE FINAL_ACRES INC_MGMT_NUM_SITREPS INJURIES_TOTAL FATALITIES STR_DESTROYED_TOTAL STR_DAMAGED_TOTAL
STR_DESTROYED_RES_TOTAL STR_DESTROYED_COMM_TOTAL STR_THREATENED_MAX PEAK_EVACUATIONS WF_PEAK_PERSONNEL WF_PEAK_AERIAL PROJECTED_FINAL_IM_COST"""
SIT = """INCIDENT_ID FIRE_EVENT_ID INCIDENT_NUMBER INCIDENT_NAME REPORT_FROM_DATE REPORT_TO_DATE DISCOVERY_DATE LOCAL_TIMEZONE
POO_STATE STATUS CAUSE FUEL_MODEL GROWTH_POTENTIAL SUPPRESSION_METHOD PCT_CONT_COMPL_UOM_ABBREV COMPLEX
EVACUATION_IN_PROGRESS AREA_CLOSURE_FLAG ROAD_CLOSURE_FLAG TRAIL_CLOSURE_FLAG INCTYP_ABBREVIATION FB_BACKING FB_CREEPING FB_CROWNING FB_EXTREME
FB_FLANKING FB_MINIMAL FB_MODERATE FB_RUNNING FB_SMOLDERING FB_SPOTTING FB_TORCHING FB_WIND_DRIVEN"""
SIT_VALUES = """ACRES NEW_ACRES REPORT_DAY_SPAN PCT_CONTAINED_COMPLETED TOTAL_PERSONNEL TOTAL_AERIAL STR_DAMAGED STR_DESTROYED STR_DESTROYED_RES
STR_DESTROYED_COMM STR_THREATENED STR_THREATENED_RES STR_THREATENED_COMM RPT_EVACUATIONS TOTAL_EVACUATIONS FATALITIES INJURIES_TO_DATE EST_IM_COST_TO_DATE"""
ASSOC = """FIRE_YEAR ICS_COMPLEX_NAME FIRE_NAME MEMBER_INC_IDENTIFIER CPLX_INC_IDENTIFIER CPLX_INCIDENT_ID MEMBER_INCIDENT_ID FODJ_INCIDENT_ID"""
ALIASES = {"CZU LIGHTNING COMPLEX": "CZU AUG LIGHTNING", "SLATER AND DEVIL": "SLATER"}


def acquire(name):
    ident, sha = SOURCES[name]
    path = RAW / (name + ".zip")
    RAW.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        tmp = path.with_suffix(".part")
        subprocess.run(
            [
                "curl",
                "-fsSL",
                "--retry",
                "4",
                "-o",
                str(tmp),
                "https://ndownloader.figshare.com/files/" + str(ident),
            ],
            check=True,
        )
        if digest(tmp) != sha:
            raise ValueError("Upstream artifact differs")
        tmp.replace(path)
    if digest(path) != sha:
        raise ValueError("Archive differs")
    return path


def read(z, table, fields, values=""):
    cols = (fields + " " + values).split()
    with z.open("ics209plus-wildfire/ics209-plus-wf_" + table + "_1999to2020.csv") as src:
        df = pd.read_csv(
            src, usecols=cols, dtype="string", na_values=[""], keep_default_na=False, low_memory=False
        )[cols]
    for col in values.split():
        df[col] = pd.to_numeric(df[col], errors="raise").astype("Float64")
    df.insert(0, "source_row", np.arange(1, len(df) + 1, dtype="int32"))
    return df


def flags(r):
    r["date_only"] = r.REPORT_TO_DATE.str.len() == 10
    # Source times have varying precision and zones. Do not impute midnight or UTC.
    pd.to_datetime(r.REPORT_TO_DATE, format="ISO8601", errors="raise")
    r["same_timestamp"] = r.duplicated(["INCIDENT_ID", "REPORT_TO_DATE"], keep=False)
    r["area_ha"] = r.ACRES * HA
    r["negative_evacuation"] = (r.TOTAL_EVACUATIONS < 0).fillna(False)
    r["percent_outside_range"] = (~r.PCT_CONTAINED_COMPLETED.between(0, 100)).fillna(False)
    pct = r.PCT_CONT_COMPL_UOM_ABBREV.eq("PCT").fillna(False)
    r["contained_or_completed_pct"] = r.PCT_CONTAINED_COMPLETED.where(pct & ~r.percent_outside_range)
    r["evacuations_to_date_nonnegative"] = r.TOTAL_EVACUATIONS.where(~r.negative_evacuation)
    r["personnel_fractional"] = (r.TOTAL_PERSONNEL % 1 != 0).fillna(False)
    r = r.sort_values(["INCIDENT_ID", "REPORT_TO_DATE", "source_row"])
    r["reported_area_decrease"] = (r.groupby("INCIDENT_ID").ACRES.diff() < 0).fillna(False)
    return r


def match(gofer, incidents):
    names = incidents.INCIDENT_NAME.str.strip().str.upper()
    result = []
    for r in gofer:
        name = r["name"].upper()
        start = date.fromisoformat(r["start"][:10])
        record = dict(
            gofer=r["id"],
            start_utc=r["start"],
            gofer_ha=r["ha"],
            status="outside_edition" if start.year > 2020 else "no_candidate",
        )
        pool = incidents[(names == ALIASES.get(name, name)) & (incidents.POO_STATE == "CA")]
        west, south, east, north = r["bbox"]
        pool = pool[pool.POO_LONGITUDE.between(west, east) & pool.POO_LATITUDE.between(south, north)]
        nearby = [
            (i, (date.fromisoformat(i.DISCOVERY_DATE[:10]) - start).days) for i in pool.itertuples()
        ]
        eligible = [(i, days) for i, days in nearby if abs(days) <= 7]
        if len(eligible) == 1:
            i, days = eligible[0]
            ratio = float(i.FINAL_ACRES) * HA / r["ha"]
            record.update(
                incident=i.INCIDENT_ID,
                source_name=i.INCIDENT_NAME,
                discovery=i.DISCOVERY_DATE,
                calendar_difference=days,
                reported_ha=float(i.FINAL_ACRES) * HA,
                reported_to_satellite_ratio=ratio,
                status="review"
                if name in ALIASES or abs(days) > 2 or abs(ratio - 1) > 0.25
                else "candidate",
            )
        elif eligible:
            record["status"] = "multiple_candidates"
        result.append(record)
    return pd.DataFrame.from_records(result)


def parquet(df, geo=False):
    out = io.BytesIO()
    tbl = pa.Table.from_pandas(df, preserve_index=False)
    metadata = {b"credit": CREDIT.encode()}
    if geo:
        valid = (
            df.POO_LATITUDE.between(-90, 90)
            & df.POO_LONGITUDE.between(-180, 180)
            & (df.POO_LATITUDE != 0)
            & (df.POO_LONGITUDE != 0)
        ).fillna(False)
        coords = sh.points(
            df.POO_LONGITUDE.to_numpy(dtype=float, na_value=np.nan),
            df.POO_LATITUDE.to_numpy(dtype=float, na_value=np.nan),
            handle_nan="skip",
        )
        points = pa.array(
            sh.to_wkb(coords, byte_order=1), mask=~valid.to_numpy(dtype=bool), type=pa.binary()
        )
        tbl = tbl.append_column("geometry", points)
        metadata[b"geo"] = encode(META)
    pq.write_table(tbl.replace_schema_metadata(metadata), out, compression="zstd")
    assert pq.ParquetFile(io.BytesIO(out.getvalue())).metadata.num_rows == len(df)
    return out.getvalue()


REPORT_ALIASES = {
    "2015_2882088_CORNET": "2015_2882088_CORNET-WINDY RIDGE",
    "2015_2920368_CLEARWATER/MUNICIPAL COMPLEX": "2015_2920368_CLEARWATER/MUNICIPAL/MOTORWAY NORTH COMPLEX",
}


def join_reports(inc, reports):
    reports["registry_id"] = reports.INCIDENT_ID.replace(REPORT_ALIASES)
    reports["alias_used"] = reports.registry_id != reports.INCIDENT_ID
    sizes = reports.groupby("registry_id").size()
    actual = inc.INCIDENT_ID.map(sizes)
    if (
        len(sizes) != len(inc)
        or actual.isna().any()
        or reports.registry_id.isna().any()
        or inc.INC_MGMT_NUM_SITREPS.isna().any()
        or not (actual == inc.INC_MGMT_NUM_SITREPS).all()
    ):
        raise ValueError("Incomplete incident/report crosswalk")
    return reports


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    with ZipFile(acquire("wildfire")) as z:
        inc = read(z, "incidents", INCIDENT, INC_VALUES)
        reports = flags(read(z, "sitreps", SIT, SIT_VALUES))
        complexes = read(z, "complex_associations", ASSOC)
    assert len(inc) == inc.INCIDENT_ID.nunique() == 34622
    assert len(reports) == 182826 and len(complexes) == 4764
    reports = join_reports(inc, reports)
    assert reports.alias_used.sum() == 84
    for old, new in REPORT_ALIASES.items():
        group = reports[reports.INCIDENT_ID == old]
        row = inc[inc.INCIDENT_ID == new].iloc[0]
        assert old.split("_")[:2] == new.split("_")[:2] and row.INCIDENT_NUMBER in set(
            group.INCIDENT_NUMBER
        )
        assert row.DISCOVERY_DATE in set(group.DISCOVERY_DATE) and row.FINAL_ACRES == group.ACRES.max()
    inc["final_ha"] = inc.FINAL_ACRES * HA
    archive = ROOT / "data/cache/lab/lab.zip"
    if digest(archive) != "ac72ff875c8eb4a73b69d1d9878dde4bcbad001d5e049ae710bdc779bee1b857":
        raise ValueError("Use the published lab v2 edition")
    with ZipFile(archive) as z:
        gofer = json.loads(z.read("gofer/index.json"))["records"]
    pairs = match(gofer, inc)
    linked = pairs.incident.dropna().to_list()
    assert len(pairs) == 28 and len(set(linked)) == len(linked)
    valid = (
        inc.POO_LATITUDE.between(-90, 90)
        & inc.POO_LONGITUDE.between(-180, 180)
        & (inc.POO_LATITUDE != 0)
        & (inc.POO_LONGITUDE != 0)
    ).fillna(False)
    summary = dict(
        credit=CREDIT,
        sources={
            k: dict(url="https://ndownloader.figshare.com/files/" + str(n), sha256=h)
            for k, (n, h) in SOURCES.items()
        },
        incidents=len(inc),
        reports=len(reports),
        complexRows=len(complexes),
        pointLocations=int(valid.sum()),
        types={str(k): int(v) for k, v in inc.INCTYP_ABBREVIATION.value_counts().items()},
        dateOnly=int(reports.date_only.sum()),
        missingTimeZone=int(reports.LOCAL_TIMEZONE.isna().sum()),
        tiedRows=int(reports.same_timestamp.sum()),
        areaDecreases=int(reports.reported_area_decrease.sum()),
        outsidePercentRange=int(reports.percent_outside_range.sum()),
        validDeclaredPercent=int(reports.contained_or_completed_pct.notna().sum()),
        invalidDeclaredPercent=int(
            (
                reports.percent_outside_range
                & reports.PCT_CONT_COMPL_UOM_ABBREV.eq("PCT").fillna(False)
            ).sum()
        ),
        personnelFractional=int(reports.personnel_fractional.sum()),
        negativeEvacuation=int(reports.negative_evacuation.sum()),
        gofer={str(k): int(v) for k, v in pairs.status.value_counts().items()},
        reportAliases=REPORT_ALIASES,
        aliasRows=int(reports.alias_used.sum()),
        linkedReports=int(reports.registry_id.isin(linked).sum()),
    )
    output = OUT / "us-reports.zip"
    with ZipFile(output, "w") as z:
        member(z, "incidents.parquet", parquet(inc, True))
        member(z, "reports.parquet", parquet(reports))
        member(z, "complexes.parquet", parquet(complexes))
        member(z, "gofer.csv", pairs.to_csv(index=False).encode(), True)
        for r in pairs.dropna(subset=["incident"]).itertuples():
            series = reports[reports.registry_id == r.incident]
            member(z, f"cases/{r.gofer}.csv", series.to_csv(index=False).encode(), True)
        with ZipFile(acquire("reference")) as ref:
            for file in ref.namelist():
                if file.startswith("ics209plus-reference/") and file.endswith(".csv"):
                    member(z, "reference/" + Path(file).name, ref.read(file), True)
        member(z, "index.json", json.dumps(summary, indent=2).encode(), True)
        member(z, "README.md", (ROOT / "docs/US_REPORTS.md").read_bytes(), True)
    with ZipFile(output) as z:
        assert z.testzip() is None
    (OUT / "index.json").write_bytes(
        encode(dict(**summary, sha256=digest(output), bytes=output.stat().st_size))
    )
    published = ROOT / "data/processed/us-reports"
    published.mkdir(parents=True, exist_ok=True)
    (published / "index.json").write_bytes((OUT / "index.json").read_bytes() + b"\n")
    (published / "gofer.csv").write_text(pairs.to_csv(index=False))
    print(summary, flush=True)


if __name__ == "__main__":
    main()
