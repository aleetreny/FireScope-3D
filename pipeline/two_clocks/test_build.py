"""Read every delivered display mask and check the source-grid totals."""

import json
import os
import unittest
from datetime import datetime
from pathlib import Path

import numpy as np
from PIL import Image

from pipeline.contracts_v2 import CHANGE_CLASSES
from pipeline.two_clocks.build import OUT as STAGED, utc

OUT = Path(os.environ["FIRELINE_DIST"]) / "atlas/v2/two-clocks" if "FIRELINE_DIST" in os.environ else STAGED


class ClockTest(unittest.TestCase):
    def test_timezones_and_precision(self):
        self.assertEqual(utc("2026-01-01T01:23:10.008991+01:00"), "2026-01-01T00:23:10.008991Z")
        self.assertEqual(utc("2026-01-01T01:23:10"), "2026-01-01T01:23:10Z")

    def test_release(self):
        data = json.loads((OUT / "index.json").read_text())
        self.assertEqual(len(data["areas"]), 152)
        count = changed = flipped = 0
        for group in data["areas"]:
            prior = None
            for p in group["products"]:
                count += 1
                parsed = [
                    datetime.fromisoformat(p[k]) for k in ("acquiredStart", "acquiredEnd", "delivered")
                ]
                self.assertEqual(parsed, sorted(parsed))
                w, s, e, n = p["box"]
                self.assertTrue(-180 <= w < e <= 180 and -85 < s < n < 85)
                codes = np.asarray(Image.open(OUT / p["raster"]))
                self.assertTrue((codes % 30 == 0).all())
                self.assertLessEqual(codes.max(), 240 if prior else 60)
                if not prior:
                    self.assertIsNone(p["changes"])
                    self.assertIsNone(p["previous"])
                else:
                    self.assertEqual(p["previous"], prior["product"])
                    changed += p["regridded"]
                    flipped += datetime.fromisoformat(prior["acquiredEnd"]) > parsed[1]
                    self.assertEqual(tuple(p["changes"]), CHANGE_CLASSES)
                    cells = list(p["changes"].values())
                    self.assertEqual(p["analysed"], sum(cells[i] for i in (1, 2, 4, 5, 7, 8)))
                    self.assertEqual(p["burned"], sum(cells[2::3]))
                prior = p
        self.assertEqual((count, changed, flipped), (480, 108, 1))
