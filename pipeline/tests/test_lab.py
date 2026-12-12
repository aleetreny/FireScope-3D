"""Offline checks for availability, georeferencing, scoring and calibration."""

import itertools
from datetime import date

import numpy as np
import pytest

from pipeline.lab import models
from pipeline.lab.analysis import mapped, pixels, topography, weather_at
from pipeline.lab.common import anchor
from pipeline.lab.evaluate import envelope, maxima, mean, paired
from pipeline.lab.inventory import delayed, pairs
from pipeline.lab.spectral import ratio


def record(oid, start, end, delivered):
    return dict(
        id=oid,
        group="A",
        excluded=None,
        delivered="2025-01-01T" + delivered + "Z",
        acquiredStart="2025-01-01T" + start + "Z",
        acquiredEnd="2025-01-01T" + end + "Z",
    )


def test_clock_window_and_delivery_not_acquisition():
    previous = record("prev", "00:00", "00:05", "01:00")
    origin = record("a", "03:00", "04:00", "07:00")
    future = record("future", "07:00", "19:00", "20:00")
    eligible = record("t", "18:30", "18:40", "23:00")
    revised = dict(eligible, id="rev", excluded="later version")
    items = [future, revised, previous, origin, eligible]
    choices = [p for p in pairs(items) if p["origin"] == "a" and p["horizon"] == 12]
    assert [r["target"] for r in choices] == ["t"]
    assert delayed(origin, items) == previous
    assert delayed(origin, items, 7) is None


def test_origin_only_forecasts_survive_replacement_of_future(monkeypatch):
    class Radial:
        def predict(self, x):
            return 1 - x / 10

    class Trees:
        def predict_proba(self, x):
            return np.column_stack([1 - np.exp(-x[:, 0]), np.exp(-x[:, 0])])

    maps = {"origin": np.eye(10, dtype=bool), "future": np.ones((10, 10), dtype=bool)}
    reads = []

    def grid(a, b):
        reads.append((a, b))
        return np.ones_like(maps[b]), maps[b], {}

    monkeypatch.setattr(models, "grid", grid)
    o = record("origin", "01:00", "02:00", "05:00")

    def emit():
        return models.fingerprint(models.issue_forecast(o, None, (Radial(), Trees())))

    before = emit()
    maps["future"][:] = False
    assert emit() == before
    del maps["future"]
    assert emit() == before
    assert reads == [("origin", "origin")] * 3
    with pytest.raises(ValueError, match="Undelivered"):
        models.prediction(o, "2025-01-01T04:59Z", None)


def test_hidden_label_bounds_are_sharp_and_collapse_on_agreement():
    a = np.array([0.3, 0.5, 0.8, 0.4])
    b = np.array([0.2, 0.5, 0.1, 0.7])
    visible = np.array([True, False, False, False])
    y = np.array([True, False, True, False])
    bounds = paired(a, b, y, visible)
    possibilities = []
    for state in itertools.product([False, True], repeat=3):
        truth = np.array([True, *state])
        possibilities.append(np.mean((a - truth) ** 2 - (b - truth) ** 2))
    assert bounds["lower"] == pytest.approx(min(possibilities))
    assert bounds["upper"] == pytest.approx(max(possibilities))
    assert bounds["upper"] - bounds["lower"] == pytest.approx(2 * abs(a - b)[~visible].sum() / 4)
    assert paired(a, a, y, visible) == dict(lower=0, upper=0, observed=0)


def test_equal_weight_per_activation_and_finite_rank():
    rows = [dict(activation=a, outerM=r) for a, r in [("a", 1), ("a", 3), ("b", 10)]]
    assert mean(rows, "outerM") == 6
    assert maxima(rows) == [3, 10]
    assert envelope([1, 2, 3, 4], [3, 5], 0.8)["covered"] == 1
    assert "radiusM" not in envelope([1, 2, 3, 4], [3, 5], 0.9)


def test_no_lookahead_in_context_indexing():
    data = dict(start="2022-09-10T00:00Z", rows=[[1] * 5, [2] * 5])
    assert weather_at(data, "2022-09-10T00:59Z") == [1] * 5
    assert weather_at(data, "2022-09-09T23:55Z") == [None] * 5
    assert weather_at(data, "2022-09-10T02:00Z") == [None] * 5
    row = dict(start="2024-08-16T11:00Z", zoneStart="2016-08-16T10:00Z", catalogueStart="2024-08-15")
    assert anchor(row, "before") == date(2024, 8, 15)


def test_holes_geographic_scale_and_no_data():
    geom = mapped([[(0, 0), (4, 0), (4, 4), (0, 4), (0, 0)], [(1, 1), (1, 3), (3, 3), (3, 1), (1, 1)]])
    assert pixels(geom, [0, 0, 4, 4], 4).sum() == 12
    grid = np.array([[0.0, 0.0], [111.195, 111.195]])
    _, slope = topography(grid, [0, 0, 0.001, 0.001], 12)
    assert np.allclose(slope, 45)
    assert np.allclose(ratio(np.array([3.0, 0.0]), np.array([1.0, 0.0])), [0.5, np.nan], equal_nan=True)
