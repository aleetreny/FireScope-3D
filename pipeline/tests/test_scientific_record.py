"""Dossier reference tables. No remote data or credentials are needed."""

from datetime import date

import duckdb
import pytest

from pipeline.sources_v2.area_reference import summarize
from pipeline.sources_v2.burn_window import partition


def test_land_mask_and_inclusive_leap_day():
    before = {
        "qa": {"3": 4, "2": 2},
        "centres": 6,
        "landValid": 4,
        "days": {"58": 1, "59": 1, "60": 2},
    }
    adjacent = {"qa": {"7": 2}, "centres": 2, "dates": {"59": 1}}
    assert partition(
        "2024-02", date(2024, 2, 28), date(2024, 2, 28), [before, adjacent]
    ) == [8, 6, 1, 2, 2]
    assert partition("2024-02", date(2024, 2, 29), date(2024, 3, 2), [before]) == [
        6,
        4,
        2,
        2,
        0,
    ]


@pytest.mark.parametrize(
    "change",
    [
        {"landValid": 0},
        {"days": {"60": 2}},
        {"days": {"61": 1}},
        {"days": {"60": -1}},
        {"qa": {"2": 1}},
        {"days": {"367": 1}},
        {"centres": 3},
    ],
)
def test_reject_invalid_dates_and_mask(change):
    data = {"qa": {"3": 1}, "days": {"60": 1}, "centres": 1, "landValid": 1, **change}
    with pytest.raises(ValueError):
        partition("2024-02", date(2024, 2, 1), date(2024, 2, 29), [data])


def test_quartiles_keep_observations_ties_and_source_boundaries():
    with duckdb.connect() as con:
        con.execute(
            "CREATE TABLE sample(source VARCHAR, cc VARCHAR, year INTEGER, start VARCHAR, ha DOUBLE)"
        )
        con.execute(
            "INSERT INTO sample SELECT 'ca','CA',2020,NULL,i FROM range(1,31) r(i)"
        )
        con.execute("""INSERT INTO sample VALUES
            ('ca','CA',2020,NULL,0), ('ca','CA',2020,NULL,-5), ('ca','CA',2020,NULL,'NaN'),
            ('ca','CA',2020,'1899-12-30',75), ('ca','ZZ',2020,NULL,3),
            ('ca','CA',2021,NULL,2), ('ca','CA',2021,NULL,2), ('ca','CA',2021,NULL,9),
            ('nbac','CA',2020,NULL,1000), ('nbac','CA',NULL,NULL,1)
        """)
        assert summarize(con, "SELECT * FROM sample") == [
            ("ca", "CA", 2020, 30, [8, 15, 23]),
            ("ca", "CA", 2021, 3, [2, 2, 9]),
            ("nbac", "CA", 2020, 1, [1000] * 3),
        ]
