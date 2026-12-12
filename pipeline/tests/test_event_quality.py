"""Offline FEQ1 contract and scientific invariants, independent of the large archive."""

import gzip
from hashlib import sha256
from statistics import median

import numpy as np
import pytest

from pipeline.chronicle.event_quality import (
    decode,
    encode,
    summarize,
    verify_ranks,
    year_summary,
)


def test_exact_median_nearest_rank_and_overlapping_flags():
    rng = np.random.default_rng(21391187)
    groups = [[], [5], [1, 8], [1, 3, 10], [0, 0, 1, 60], list(range(1, 21)), list(range(1, 22))]
    groups += [rng.integers(1, 61, n).tolist() for n in range(1, 120)]
    # A conflicting cell in each record must never contribute a QA count or a date.
    counts = np.array([len(g) + 1 for g in groups])
    dates = np.array([x for group in groups for x in [254] + [0] * len(group)], dtype="u1")
    u = np.array([x for group in groups for x in [255] + group], dtype="u1")
    qa = np.where(dates == 254, 255, 15).astype("u1")
    dated, columns = summarize(counts, dates, u, qa)
    assert dated.tolist() == [len(g) for g in groups]
    data = encode(columns)
    raw = gzip.decompress(data)
    assert raw[:4] == b"FEQ1"
    n = len(groups)
    assert len(raw) == 8 + 7 * n and int.from_bytes(raw[4:8], "little") == n
    assert [int(x[0]) for x in decode(data, n)] == [255, 255, 255, 65535, 65535]
    for i, g in enumerate(groups[1:], 1):
        expected = [median(g) * 2, sorted(g)[(95 * len(g) - 1) // 100], max(g), len(g), len(g)]
        pos = 8 + 3 * n + 2 * i
        assert [
            raw[8 + i],
            raw[8 + n + i],
            raw[8 + 2 * n + i],
            int.from_bytes(raw[pos : pos + 2], "little"),
            int.from_bytes(raw[pos + 2 * n : pos + 2 * n + 2], "little"),
        ] == expected


def test_missing_date_and_conflict_cannot_become_zero_uncertainty():
    counts = np.array([2, 3])
    dates = np.array([254, 255, 2, 1, 254], dtype="u1")
    u = np.array([255, 255, 3, 4, 255], dtype="u1")
    qa = np.array([255, 255, 11, 7, 255], dtype="u1")
    _, columns = summarize(counts, dates, u, qa)
    assert [a.tolist() for a in columns] == [[255, 7], [255, 4], [255, 4], [65535, 1], [65535, 1]]
    for bad in (2, 255):
        broken = qa.copy()
        broken[2] = bad
        with pytest.raises(ValueError, match="alignment"):
            summarize(counts, dates, u, broken)
    u[2] = 61
    with pytest.raises(ValueError, match="alignment"):
        summarize(counts, dates, u, qa)


def test_qa_counts_are_little_endian_and_never_wrap():
    def build(n):
        return summarize(np.array([n]), np.zeros(n, "u1"), np.ones(n, "u1"), np.full(n, 11, "u1"))

    _, cols = build(513)
    assert gzip.decompress(encode(cols))[11:] == b"\x01\x02\x00\x00"
    with pytest.raises(ValueError, match="overflow"):
        build(65535)


def test_refuse_damaged_or_wrong_annual_register():
    raw = b"FEQ1" + (1).to_bytes(4, "little") + bytes([7, 4, 5, 0, 0, 0, 0])
    for bad in (
        raw[:-1],
        raw + b"x",
        b"FLQ1" + raw[4:],
        raw[:8] + bytes([255]) + raw[9:],
        raw[:10] + bytes([3]) + raw[11:],
    ):
        with pytest.raises(ValueError):
            decode(gzip.compress(bad), 1)
    with pytest.raises(ValueError):
        decode(gzip.compress(raw), 2)


def test_annual_sha256_run_lengths_and_coverage_are_checked():
    header = (2).to_bytes(4, "little")
    days = gzip.compress(b"FLC1" + header + bytes([1, 2, 254, 0, 1]))
    qa = gzip.compress(b"FLQ1" + header + bytes([1, 2, 255, 1, 3, 255, 3, 15]))
    meta = dict(
        year=2002,
        coverage=dict(events=2, anyDate=1, datedCells=2, cells=3, ambiguousCells=1, missingCells=0),
        days=dict(sha256=sha256(days).hexdigest()),
        flags=dict(sha256=sha256(qa).hexdigest()),
        pointsSHA256="x",
        native=dict(relabeled=1, shortened=1, uncertaintyCounts=[0, 1, 0, 1]),
    )
    data, report = year_summary(meta, days, qa)
    assert report["coverage"]["eventsWithoutDate"] == 1
    assert decode(data, 2)[0].tolist() == [255, 4]
    with pytest.raises(ValueError, match="SHA-256"):
        year_summary(meta, days, qa + b"extra")
    meta["native"]["shortened"] = 0
    with pytest.raises(ValueError, match="totals"):
        year_summary(meta, days, qa)
    bad = gzip.compress(b"FLQ1" + header + bytes([2, 1, 255, 1, 3, 255, 3, 15]))
    meta["flags"]["sha256"] = sha256(bad).hexdigest()
    with pytest.raises(ValueError, match="Run lengths"):
        year_summary(meta, days, bad)


def test_independent_rank_checks_reject_wrong_even_midpoint_or_p95():
    counts = np.array([3, 2, 1])
    days = np.array([2, 2, 3, 1, 9, 255], dtype="u1")
    dated = np.array([3, 2, 0])
    med = np.array([4, 10, 255], dtype="u1")
    p95 = np.array([3, 9, 255], dtype="u1")
    verify_ranks(counts, days, dated, med, p95)
    with pytest.raises(ValueError, match="midpoint"):
        verify_ranks(counts, days, dated, np.array([4, 9, 255], dtype="u1"), p95)
    with pytest.raises(ValueError, match="median"):
        verify_ranks(counts, days, dated, np.array([4, 2, 255], dtype="u1"), p95)
    with pytest.raises(ValueError, match="p95"):
        verify_ranks(counts, days, dated, med, np.array([3, 8, 255], dtype="u1"))
