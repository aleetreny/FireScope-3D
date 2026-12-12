import csv

import numpy as np
import pytest

from pipeline.lab.common import ROOT
from pipeline.lab.spectral import HARMONISED, offset, ratio
from pipeline.lab.spectral_revision import candidates


def test_exception_list_requires_both_bands_and_exact_product():
    ids = candidates()
    assert ids == ["medeu-203655", "medeu-205433", "medeu-207591", "medeu-209136"]
    with (ROOT / "docs/lab/sentinel_offsets.csv").open() as f:
        rows = list(csv.DictReader(f))
    assert sum(bool(r["band"]) for r in rows) == 448
    props = {"s2:processing_baseline": "04.00", "earthsearch:boa_offset_applied": False}
    for product in HARMONISED:
        observed = {r["band"]: float(r["median_difference"]) for r in rows if r["original"] == product}
        assert all(abs(observed[k] - 1000) <= 15 for k in ["B8A", "B12"])
        assert offset(dict(props, **{"s2:product_uri": product}), {"offset": -0.1}) == 0
    montenegro = next(r for r in rows if r["record"] == "medeu-199436" and r["side"] == "before")
    assert offset(dict(props, **{"s2:product_uri": montenegro["original"]}), {"offset": -0.1}) == -0.1
    with pytest.raises(ValueError):
        offset({"s2:processing_baseline": "04.00"}, {"offset": -0.1})


def test_denominator_and_observation_support_are_sensitive_to_double_subtraction():
    nir = np.array([0.33, 0.09])
    swir = np.array([0.13, 0.05])
    right = ratio(nir, swir)
    double = ratio(nir - 0.1, swir - 0.1)
    assert right[0] < double[0] and np.isfinite(right[1]) and np.isnan(double[1])
