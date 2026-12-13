"""Native grid, field coding and per-cell authentication. No cloud access."""

from hashlib import sha256

import numpy as np
import pytest

from pipeline.sources_v2.seasonal import cell_id, merkle, quantize


def test_cpc_grid_and_antimeridian():
    np.testing.assert_array_equal(
        cell_id(
            np.array([0.1, -0.01, -180, 180, 0, 90]),
            np.array([89.75, 44.1, 0, 0, 90, -90]),
        ),
        [0, 91 * 720 + 719, 180 * 720 + 360, 180 * 720 + 360, 0, 359 * 720 + 180],
    )


def test_cpc_missing_zero_and_extremes():
    x = np.ma.array([0, 0.02, 25.16, 1000, 1, np.nan], mask=[0, 0, 0, 0, 1, 0])
    assert quantize("precip", x).tolist() == [0, 1, 1258, 50000, 65535, 65535]
    assert quantize("tmax", np.array([-90.0, -3.25, 0, 50, np.nan])).tolist() == [
        -9000,
        -325,
        0,
        5000,
        -32768,
    ]
    with pytest.raises(ValueError):
        quantize("precip", np.array([-2.0]))


def test_cpc_proof_position_and_missing_sibling():
    leaves = {i: sha256(bytes([i])).digest() for i in [0, 1, 2, 6, 7]}
    root, proofs = merkle(leaves, 3)
    for idx, path in proofs.items():
        node = leaves[idx]
        for level in range(3):
            mate = bytes(path[level * 32 : (level + 1) * 32])
            node = sha256(mate + node if (idx >> level) & 1 else node + mate).digest()
        assert node.hex() == root
    assert proofs[2][:32] == bytes(32)


def test_coverage_respects_inclusive_edges_and_excludes_self():
    from pipeline.sources_v2.seasonal_coverage import DAYS, dates_lookup, eligible

    mask = np.ones((1, DAYS), dtype=bool)
    lookup = dates_lookup()
    slots = np.array([0, 29, 30, DAYS - 31, DAYS - 30, DAYS - 1, -1])
    rows = np.zeros_like(slots)
    assert eligible(mask, rows, slots, lookup, False).tolist() == [
        False,
        False,
        True,
        True,
        True,
        True,
        False,
    ]
    assert eligible(mask, rows, slots, lookup, True).tolist() == [
        True,
        True,
        True,
        True,
        False,
        False,
        False,
    ]
    anchors = lookup[2][89]
    mask[0, anchors[:6] - 1] = False
    assert not eligible(mask, [0], np.array([anchors[-1]]), lookup, False)[0]
    assert eligible(mask, [0], np.array([anchors[-1]]), lookup, True)[0]
