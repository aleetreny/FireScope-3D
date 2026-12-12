"""Check situation-report units, ties and satellite association semantics."""

import pandas as pd

from pipeline.us_reports.build import flags, match


def test_keep_all_reports_without_inventing_times_or_containment():
    df = pd.DataFrame(
        dict(
            REPORT_TO_DATE=["2019-12-31", "2020-01-01 10:00:00", "2020-01-01 10:00:00", "2020-01-02"],
            INCIDENT_ID=["a"] * 4,
            source_row=[1, 2, 3, 4],
            ACRES=[12, 10, 30, 31],
            TOTAL_EVACUATIONS=[-1, 0, 2, 5],
            TOTAL_PERSONNEL=[2.5, 3, 5, 6],
            PCT_CONT_COMPL_UOM_ABBREV=["MMA", "PCT", "PCT", None],
            PCT_CONTAINED_COMPLETED=[60, 80, 230, 25],
        )
    )
    rows = flags(df)
    assert rows.same_timestamp.tolist() == [False, True, True, False]
    assert rows.date_only.sum() == 2 and rows.reported_area_decrease.sum() == 1
    assert rows.contained_or_completed_pct.dropna().tolist() == [80]
    assert rows.personnel_fractional.sum() == 1
    assert rows.evacuations_to_date_nonnegative.dropna().tolist() == [0, 2, 5]
    assert rows.TOTAL_EVACUATIONS.tolist() == [-1, 0, 2, 5]


def test_association_rejects_duplicate_names_unless_spatial_and_temporal_support():
    gofer = [
        dict(id="g", name="Creek", start="2020-09-05T00:00:00Z", ha=100, bbox=[-121, 36, -119, 37])
    ]
    r = dict(
        INCIDENT_NAME="CREEK",
        POO_STATE="CA",
        POO_LONGITUDE=-120,
        POO_LATITUDE=36.5,
        DISCOVERY_DATE="2020-09-04",
        INCIDENT_ID="abc",
        FINAL_ACRES=245,
    )
    other = dict(r, INCIDENT_ID="def", POO_LATITUDE=39)
    assert match(gofer, pd.DataFrame([r, other])).incident.tolist() == ["abc"]
    other.update(POO_LATITUDE=36.4)
    assert match(gofer, pd.DataFrame([r, other])).status.tolist() == ["multiple_candidates"]
    assert match(gofer, pd.DataFrame([dict(r, DISCOVERY_DATE="2020-08-01")])).status.tolist() == [
        "no_candidate"
    ]


def test_renamed_reports_keep_raw_key_and_reject_silent_unmatched_rows():
    import pytest

    from pipeline.us_reports.build import join_reports

    old = "2015_2882088_CORNET"
    reg = pd.DataFrame(
        dict(INCIDENT_ID=[old + "-WINDY RIDGE"], INC_MGMT_NUM_SITREPS=pd.Series([1], dtype="Float64"))
    )
    r = join_reports(reg, pd.DataFrame(dict(INCIDENT_ID=[old])))
    assert r.INCIDENT_ID[0] == old and r.registry_id[0] == reg.INCIDENT_ID[0] and r.alias_used[0]
    with pytest.raises(ValueError):
        join_reports(reg, pd.DataFrame(dict(INCIDENT_ID=["unknown"])))
