import numpy as np
import pytest

from pipeline.lab.delivery_audit import KEYS, clocks, delta


def test_pair_states_conserve_support_and_separate_new_coverage():
    a = np.repeat(np.arange(3, dtype="uint8"), 3).reshape(3, 3)
    b = a.T
    grid, counts = delta(a, b)
    np.testing.assert_array_equal(grid, np.arange(9).reshape(3, 3))
    assert counts == dict.fromkeys(KEYS, 1)
    assert grid[0, 2] == 2 and grid[1, 2] == 5 and grid[2, 1] == 7
    with pytest.raises(ValueError):
        delta(a, b[:, 1:])
    with pytest.raises(ValueError):
        delta(a, grid)


def test_new_report_can_have_earlier_imagery():
    a = dict(
        group="AOI1",
        acquiredStart="2025-01-01T21:00Z",
        acquiredEnd="2025-01-01T22:00Z",
        delivered="2025-01-02T00:00Z",
    )
    b = dict(a, acquiredEnd="2025-01-01T21:30Z", delivered="2025-01-02T02:00+01:00")
    assert clocks(a, None)["delivery_lag_min"] == 120
    assert clocks(b, a) == dict(
        acquisition_span_min=30,
        delivery_lag_min=210,
        since_last_delivery_min=60,
        vs_previous_acquisition="older_end",
    )
    assert (
        clocks(dict(b, acquiredEnd=a["acquiredEnd"]), a)["vs_previous_acquisition"]
        == "overlap_or_touch"
    )
    with pytest.raises(ValueError):
        clocks(a, b)
    with pytest.raises(ValueError):
        clocks(dict(b, group="AOI2"), a)
    with pytest.raises(ValueError):
        clocks(dict(b, delivered=b["acquiredStart"]), None)
