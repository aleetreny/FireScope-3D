"""Miniature adversarial registers for the world chronology pipeline."""

import gzip
from datetime import date

import numpy as np
import pytest
from rasterio.io import MemoryFile

from pipeline.chronicle.burn import with_holes
from pipeline.chronicle.case import calendar_rows, decode_cells, image
from pipeline.chronicle.codec import POINT, RECORD, date_grid, thermal_days
from pipeline.chronicle.grid import geographic_cell, positions
from pipeline.chronicle.overlap import classify
from pipeline.chronicle.timeline import candidates, combine, varints
from pipeline.chronicle.validate import verify


def test_same_cell_reburns_and_year_boundary():
    cells = np.array([0, 1, 2, 3, 4])
    pixels = np.array([0, 0, 1, 1, 2, 2, 3, 3])
    day = np.array([1, 2, 3, 3, 1, 8, 8, 12])
    # New Year following a leap year. Event includes Dec 31 through Jan 3.
    result = candidates(cells, pixels, day, np.full(5, 365), np.full(5, 368), 365)
    assert result.tolist() == [254, 3, 1, 255, 255]
    assert combine(result, np.array([1, 255, 1, 0, 255])).tolist() == [254, 3, 1, 0, 255]
    assert combine(result, np.array([1, 2, 2, 255, 255])).tolist() == [254, 254, 254, 255, 255]


def test_orthogonal_source_preserves_holes():
    x = np.array([0, 3, 3, 0, 0, 1, 2, 2, 1, 1])
    y = np.array([0, 0, 3, 3, 0, 1, 1, 2, 2, 1])
    pix, days = with_holes(x, y, np.array([0] * 5 + [1] * 5), np.array([0, 0]), np.array([132]), 3, 3)
    assert pix.tolist() == [0, 1, 2, 3, 5, 6, 7, 8] and days.tolist() == [132] * 8


def test_seek_and_read_geometry_across_exception():
    # A raw WKB exception followed by an east/north/west/south cell.
    raw = b"FLA1" + (2).to_bytes(4, "little") + bytes([0, 2, 42, 73, 1, 0, 0, 0, 228])
    keys = decode_cells(gzip.compress(raw), 2, 1, 2002, 42)
    assert keys.tolist() == [21600 * 86400 + 43200]
    lon, lat = positions(keys)
    assert geographic_cell(lon, lat).tolist() == keys.tolist()
    with MemoryFile(image(keys, np.array([0]), date(2025, 1, 1))) as f, f.open() as ds:
        assert ds.read(1).tolist() == [[0]] and ds.nodata == 65535
        assert ds.tags()["start_date"] == "2025-01-01"


def test_gzip_count_widths_fail_closed():
    counts = np.array([1, 127, 128, 16383, 16384, 600000])
    header = b"FLC1" + len(counts).to_bytes(4, "little") + varints(counts)
    data = header + bytes(counts.sum())
    sizes, values = date_grid(gzip.compress(data), len(counts))
    assert sizes.tolist() == counts.tolist() and len(values) == counts.sum()
    for invalid in [data[:-1], data + b"x", b"FLH1" + data[4:]]:
        with pytest.raises(ValueError):
            date_grid(gzip.compress(invalid), len(counts))


def test_thermal_and_mapped_calendars_are_independent():
    values = np.array([(0, 1, 0, 0, 2, 0), (2, 12, 61, 1439, 5, 65535)], dtype=RECORD)
    raw = b"FLH1" + (2).to_bytes(4, "little") + bytes([2, 0]) + values.tobytes()
    n, thermal = thermal_days(gzip.compress(raw), 2)
    dates = np.array([1, 1, 254, 255, 255])
    rows = list(calendar_rows(date(2024, 12, 31), 3, dates[:4], thermal))
    assert [r["utc_day"] for r in rows] == ["2024-12-31", "2025-01-01", "2025-01-02"]
    assert [r["matched_detections"] for r in rows] == [2, 0, 5]
    assert rows[0]["first_utc"] == "00:00" and rows[0]["peak_pixel_mw_rounded"] == 0
    assert rows[1]["first_utc"] is None and rows[2]["peak_pixel_mw_rounded"] is None
    assert rows[2]["share_of_final_cells"] == 0.5
    records = np.zeros(2, dtype=POINT)
    records["end"] = [2, 0]
    assert verify(records, np.array([4, 1]), dates, n, thermal)["neither"] == 1
    with pytest.raises(AssertionError):
        verify(records, np.array([4, 1]), dates, n, thermal[::-1])


def test_reciprocal_duplicates_are_never_promoted():
    rows = [
        dict(
            year=2025,
            effis=e,
            event=g,
            gap_days=gap,
            iou=iou,
            effis_share=0.9,
            global_share=0.8,
            overlap_ha=10.0,
        )
        for e, g, gap, iou in [
            ("A", 1, 0, 0.6),
            ("A", 2, 0, 0.6),
            ("B", 3, 0, 0.5),
            ("C", 4, 1, 0.9),
            ("D", 5, 0, 0.7),
            ("E", 5, 0, 0.57),
        ]
    ]
    classify(rows)
    assert [r["unique_half_overlap"] for r in rows] == [0, 0, 1, 0, 0, 0]


def test_observations_at_high_latitude_go_to_their_own_grid_cell():
    from pipeline.chronicle.burn import WINDOWS
    from pipeline.chronicle.timeline import observed_cells

    # The same native cell centre can lie in a *different* geographic pixel.
    window = WINDOWS[17]
    width, _, left, top, dx = window
    samples = np.array([432 * width + 2935, 433 * width + 2935, 434 * width + 2935])
    keys = observed_cells(samples, window)
    lat = top - (samples // width + 0.5) * dx
    lon = left + (samples % width + 0.5) * dx
    assert np.array_equal(keys, geographic_cell(lon, lat))
    x, y = positions(keys)
    reverse = np.floor((top - y) / dx) * width + np.floor((x - left) / dx)
    assert (reverse != samples).any()


def test_firms_schema_and_bad_coordinates():
    from pipeline.chronicle.thermal import validate_header

    header = b"latitude,longitude,brightness,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_t31,frp,daynight,type"
    validate_header(header, "modis")
    with pytest.raises(ValueError):
        validate_header(header.replace(b"frp,daynight", b"daynight,frp"), "modis")
    with pytest.raises(ValueError):
        validate_header(header, "viirs-snpp")
    with pytest.raises(ValueError):
        geographic_cell(np.array([180.0]), np.array([0.0]))


def test_published_edition_reconciles_without_the_raw_mirror():
    import json

    from pipeline.chronicle.validate import INDEX, aggregate

    record = json.loads(INDEX.read_bytes())
    assert [m["year"] for m in record["years"]] == list(range(2002, 2026))
    totals = aggregate([m["coverage"] for m in record["years"]])
    assert totals == record["coverage"]
    assert (
        totals["datedCells"] + totals["missingCells"] + totals["ambiguousCells"]
        == totals["cells"]
        == 424565217
    )
    assert totals["anyDate"] + totals["thermalOnly"] + totals["neither"] == totals["events"] == 12567011
    assert totals["thermalMatches"] == sum(r["heat"]["records"] for r in record["years"])
    previous = json.loads(INDEX.with_name("v1.json").read_bytes())
    assert record["firms"]["files"] == 10095 and previous["mcd64"]["files"] == 6912
    assert record["mcd64"]["granules"] == 31453 and record["mcd64"]["tiles"] == 198
    assert record["thermalDownload"] == previous["download"]
    assert totals["multipleComplete"] <= totals["multipleDates"] <= totals["anyDate"]
