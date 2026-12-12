"""Synthetic invariants and optional independent checks of the real cached edition."""

import hashlib
import json
import os
import unittest
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from pipeline.chronicle.hdf_layout import fields

from .evaluate import SITE, aggregate, calibrate, measure, minimum, status
from .issue import LATE, OUT, digest, validate
from .models import NAMES, SHAPE, W, codes, physics, rothermel
from .prepare import STRIDE, R, independent, packed, patch, split


class DesignTests(unittest.TestCase):
    def test_chronology(self):
        self.assertEqual(
            [split(i) for i in range(2002, 2026)],
            ["train"] * 14 + ["calibration"] * 3 + ["test"] * 7,
        )
        with self.assertRaises(ValueError):
            split(2026)

    def test_fixed_grid_and_future_invariance(self):
        # Extra pixels in the future cannot resize, recenter, or change either input.
        start = packed([100], 2000000000)
        before = np.sort(np.r_[start, start + STRIDE - 1, start + (1 << 32) + 3])
        future = np.r_[
            before,
            start + (2 << 32),
            start + (2 << 32) + 4 * STRIDE,
            start + (8 << 32) + 500,
        ]
        for lag in (0, 1):
            np.testing.assert_array_equal(
                patch(before, start + (lag << 32)), patch(future, start + (lag << 32))
            )
        observed = patch(future, start)[0]
        self.assertEqual(observed.shape, (11, 11))
        self.assertTrue(observed[R, R] and observed[R - 1, R - 1])
        self.assertEqual(observed.sum(), 2)
        self.assertEqual(patch(future, start + (2 << 32)).sum(), 2)

    def test_no_shared_cell_day(self):
        a = 2000000000
        for dx, dy, lag, expected in [
            (10, 10, 2, False),
            (11, 0, 1, True),
            (0, 11, 2, True),
            (0, 0, 3, True),
            (1, 0, 0, False),
        ]:
            s = packed([100, 100 + lag], np.array([a, a + dx + dy * STRIDE]))
            self.assertEqual(independent(s).tolist(), [True, expected])
        with self.assertRaises(ValueError):
            independent(np.array([9, 9]))

    def test_lookup_matches_direct_geometry(self):
        rng = np.random.default_rng(89)
        masks = rng.integers(0, 10, (17, W, W)) == 0
        masks[:, R, R] = True
        first = masks.copy()
        masks[:, 2, :] = True
        x = np.unravel_index(codes(first.astype("u1"), masks.astype("u1"), True), SHAPE)
        for j, scar in enumerate(masks):
            cells = np.argwhere(scar)
            for y, z in np.ndindex(W, W):
                expected = ((cells - [y, z]) ** 2).sum(1).min()
                self.assertEqual(x[0][j, y, z], expected)
                area = np.s_[max(0, y - 1) : y + 2, max(0, z - 1) : z + 2]
                self.assertEqual(x[1][j, y, z], scar[area].sum())
                self.assertEqual(x[2][j, y, z], (scar & ~first[j])[area].sum())

    def test_physics(self):
        self.assertEqual(rothermel(0.12), 0)
        self.assertGreater(rothermel(0.03), rothermel(0.09))
        self.assertTrue((np.diff(physics()) <= 0).all())
        self.assertEqual(physics()[0], 1)
        self.assertEqual(physics()[-1], 0)

    def test_calibration_and_abstention(self):
        self.assertEqual(calibrate(np.array([0.2, 0.5, 0.6])), (4, None))
        self.assertEqual(calibrate(np.array([0.2, 0.5, 0.6, 0.7])), (4, 0.2))
        self.assertEqual(status(None, None), "insufficient")
        self.assertEqual(status(0, 1), "whole")
        self.assertEqual(status(0.5, 0.799), "below")
        self.assertEqual(status(0.5, 0.8), "historical")

    def test_per_episode_scores_ignore_empty_growth_domains(self):
        maps = np.zeros((2, 3, W, W), dtype="u1")
        maps[0, :, :, :] = 1
        maps[1, :, R, R] = 1
        maps[1, 2, R, R + 1] = 1
        p = np.repeat(maps[:, 1:2].astype("f"), len(NAMES) + len(LATE), 1)
        threshold = np.full(len(NAMES), 0.5)
        scores = aggregate([measure(maps, p, threshold)], threshold)
        self.assertEqual(scores["growthEpisodes"], 1)
        self.assertAlmostEqual(scores["scores"]["trees"]["growth"], 1 / 120)
        self.assertAlmostEqual(scores["scores"]["trees"]["brier"], 1 / 242)
        self.assertEqual(scores["scores"]["trees"]["coverage"], 0.5)
        self.assertEqual(minimum(maps, p)[:, 0].tolist(), [1, 0])
        p[1, :, R, R + 1] = 0.5
        self.assertEqual(measure(maps, p, threshold)["scores"]["trees"]["covered"], 2)


@unittest.skipUnless(
    (SITE / "benchmark.json").is_file(), "Generate the real edition first"
)
class FrozenEdition(unittest.TestCase):
    def test_no_reused_ids_or_overlapping_windows(self):
        meta, reports = validate()
        self.assertEqual(sum(r["positives"] for r in meta["years"]), 445483242)
        self.assertEqual(sum(r["records"] for r in meta["years"]), 12567011)
        for r in meta["years"]:
            year = r["year"]
            data = np.load(OUT / f"{year}.npz")
            length = (date(year + 1, 1, 1) - date(year, 1, 1)).days
            self.assertLess(int(data["start"].max()) + 2, length)
            self.assertTrue(independent(packed(data["start"], data["keys"])).all())
        self.assertTrue(all(r["episodes"] == 1820335 for r in reports))

    @unittest.skipUnless(
        os.environ.get("ATLAS_DATA"), "Set ATLAS_DATA to verify raw HDFs"
    )
    def test_every_modis_example_against_native_hdf(self):
        # Reconstruct the 42 displayed maps directly from source rasters.
        base = Path(os.environ["ATLAS_DATA"]) / "raw/chronicle/native"
        panel = json.loads((SITE / "benchmark.json").read_bytes())
        for example in panel["modis"]["examples"]:
            y, x = divmod(example["key"], 86400)
            X, Y = np.meshgrid(
                x + np.arange(-R, R + 1), 43199 - y + np.arange(-R, R + 1)
            )
            tile = (Y // 2400) * 36 + X // 2400
            pixel = (Y % 2400) * 2400 + X % 2400
            cumulative = np.zeros_like(X, dtype=bool)
            for lag, mask in enumerate(example["masks"]):
                d = date.fromisoformat(example["date"]) + timedelta(days=lag)
                for t in np.unique(tile):
                    file = (
                        base
                        / str(d.year)
                        / f"{d.month:02}-h{t % 36:02}v{t // 36:02}.prefix"
                    )
                    data = file.read_bytes()
                    meta = json.loads(file.with_suffix(".json").read_bytes())
                    self.assertEqual(hashlib.sha256(data).hexdigest(), meta["sha256"])
                    values = next(fields(data))
                    cumulative[tile == t] |= (
                        values[pixel[tile == t]] == d.timetuple().tm_yday
                    )
                self.assertEqual(
                    "".join(map(str, cumulative.astype(int).ravel())), mask
                )

    def test_saved_scores_and_hashes(self):
        b = json.loads((SITE / "benchmark.json").read_bytes())
        ev = json.loads((SITE / "evidence.json").read_bytes())
        self.assertEqual([r["testActivations"] for r in b["cems"]], [13, 9])
        for h in b["cems"]:
            for model, diff in h["versusPersistence"].items():
                self.assertAlmostEqual(
                    h["scores"][model]["brier"] - h["scores"]["persistence"]["brier"],
                    diff["observed"],
                )
            self.assertGreater(h["delay"]["observed"], h["delay"]["upper"])
        self.assertEqual(b["modis"]["episodes"], 820182)
        self.assertEqual(b["gofer"]["episodes"], 25)
        self.assertEqual(b["gofer"]["scores"]["ensemble"]["status"], "below")
        for group in ("modis", "gofer"):
            for model, v in b[group]["scores"].items():
                self.assertEqual(
                    v["threshold"], b["modis"]["scores"][model]["threshold"]
                )
                self.assertEqual(sum(s["covered"] for s in v["strata"]), v["covered"])
                self.assertAlmostEqual(
                    v["covered"] / b[group]["episodes"], v["coverage"]
                )
        for y, sha in ev["issued"]["predictions"].items():
            self.assertEqual(digest(OUT / f"issued/{y}.npy"), sha)

    def test_growth_calibration_uses_only_growing_calibration_rows(self):
        b = json.loads((SITE / "benchmark.json").read_bytes())
        audit = b["growthSensitivity"]
        scores = []
        for year in (2016, 2017, 2018):
            bits = np.load(OUT / f"{year}.npz")["bits"]
            raw = np.unpackbits(bits, axis=1, count=3 * W * W).reshape(-1, 3, W * W)
            growth = ~raw[:, :2].any(1) & raw[:, 2].astype(bool)
            p = np.load(OUT / f"issued/{year}.npy", mmap_mode="r")
            scores.append(np.stack([
                np.where(growth, p[:, i].reshape(growth.shape), 1).min(1)[growth.any(1)]
                for i in range(len(NAMES))
            ], 1))
        scores = np.concatenate(scores)
        self.assertEqual(len(scores), audit["eligibleCalibration"])
        for i, model in enumerate(NAMES):
            threshold = np.sort(scores[:, i])[-int(np.ceil(0.8 * (len(scores) + 1)))]
            for key in ("modis", "gofer"):
                self.assertEqual(threshold, audit[key][model]["threshold"])
                self.assertGreaterEqual(audit[key][model]["addedKm2"], b[key]["scores"][model]["addedKm2"])

    def test_recompute_against_saved_maps(self):
        # Recompute from episode rows without evaluate.measure or aggregation helpers.
        b = json.loads((SITE / "benchmark.json").read_bytes())
        for y in (2025, "gofer"):
            panel = (
                b["gofer"]
                if y == "gofer"
                else json.loads((SITE / "evidence.json").read_bytes())["annual"][str(y)]
            )
            bits = np.load(OUT / f"{y}.npz")["bits"]
            raw = np.unpackbits(bits, axis=1, count=3 * W * W).reshape(-1, 3, W * W)
            target = raw.any(1)
            fresh = ~raw[:, :2].any(1)
            p = np.load(OUT / f"issued/{y}.npy", mmap_mode="r")
            for i, model in enumerate(NAMES):
                v = panel["scores"][model]
                prob = p[:, i].reshape(len(raw), -1).astype(float)
                advances = (fresh & target).any(1)
                hits = ~(target & (prob < v["threshold"])).any(1)
                self.assertEqual(v["additionCovered"], int(hits[advances].sum()))
                self.assertAlmostEqual(v["additionCoverage"], float(hits[advances].mean()))
                sq = (target - prob) ** 2
                self.assertAlmostEqual(sq.mean(), v["brier"])
                has = fresh.any(1)
                self.assertAlmostEqual(
                    ((sq * fresh).sum(1)[has] / fresh.sum(1)[has]).mean(), v["growth"]
                )
                self.assertEqual(
                    int((~(target & (prob < v["threshold"])).any(1)).sum()),
                    v["covered"],
                )


if __name__ == "__main__":
    unittest.main()
