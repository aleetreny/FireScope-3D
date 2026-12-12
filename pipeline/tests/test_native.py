import gzip
import json

import numpy as np
import pytest

from pipeline.chronicle.codec import quality_grid
from pipeline.chronicle.hdf_layout import fields, segments
from pipeline.chronicle.native import tile
from pipeline.chronicle.native_series import assign
from pipeline.chronicle.timeline import varints
from pipeline.chronicle.validate import INDEX


def test_native_grid_corners_and_equator():
    keys = np.array([0, 86400 * 43200 - 1, 21600 * 86400 + 43200], dtype="uint32")
    tiles, offsets = tile(keys)
    assert tiles.tolist() == [17 * 36, 35, 8 * 36 + 18]
    assert offsets.tolist() == [2399 * 2400, 2399, 2399 * 2400]


def test_native_conflicts_do_not_select_an_arbitrary_day_or_quality():
    d, u, q = np.full((3, 3), 255, dtype="uint8")
    i = np.array([0, 1])
    assign(d, u, q, i, np.array([0, 3]), np.array([1, 3]), np.array([3, 11]))
    assign(d, u, q, i, np.array([0, 4]), np.array([1, 5]), np.array([3, 7]))
    assign(d, u, q, i, np.array([0, 3]), np.array([1, 3]), np.array([3, 11]))
    assert d.tolist() == [0, 254, 255] and u.tolist() == [1, 255, 255] and q.tolist() == [3, 255, 255]
    with pytest.raises(ValueError):
        assign(d, u, q, i, np.array([1, 1]), np.array([1, 2]), np.array([1, 2]))


def test_qa_wire_format_rejects_incomplete_or_trailing_payload():
    counts = np.array([1, 128, 1])
    body = b"FLQ1" + len(counts).to_bytes(4, "little") + varints(counts) + bytes([2] * 130 + [11] * 130)
    counts_read, u, q = quality_grid(gzip.compress(body), 3)
    assert np.array_equal(counts, counts_read) and (u == 2).all() and (q == 11).all()
    for blob in (body[:-1], body + b"x"):
        with pytest.raises(ValueError):
            quality_grid(gzip.compress(blob), 3)


def test_hdf4_bad_signature_or_truncation():
    with pytest.raises(ValueError):
        segments(b"bad!")
    with pytest.raises(ValueError):
        list(fields(b"\x0e\x03\x13\x01"))


def test_frozen_geographic_vs_native():
    previous = json.loads(INDEX.with_name("v1.json").read_bytes())
    current = json.loads(INDEX.read_bytes())
    for a, b in zip(previous["years"], current["years"], strict=True):
        for key in ("year", "signals", "heat", "pointsSHA256", "shapesSHA256"):
            assert a[key] == b[key]
        na = b["native"]
        assert sum(na["uncertaintyCounts"]) == b["coverage"]["datedCells"]
        assert (
            na["previousAgrees"] + na["previousChanged"] + na["previousLost"]
            == a["coverage"]["datedCells"]
        )
        assert (
            na["previousAgrees"] + na["previousChanged"] + na["recovered"] + na["resolvedConflict"]
            == b["coverage"]["datedCells"]
        )
    assert current["coverage"]["multipleDates"] == 10607050
    assert current["coverage"]["ambiguousCells"] == 109339
