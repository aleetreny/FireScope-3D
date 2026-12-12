"""Checks on the compact assets only. Never requires Modal or network access."""
import hashlib
import json
from pathlib import Path
import unittest

from pipeline.vision_v2.prepare import site

OUT = Path("data/cache/v2/vision")


class Sites(unittest.TestCase):
    def test_unknown_site(self):
        with self.assertRaises(ValueError):
            site("DJI_0001_frame2")

    def test_location_is_not_clip_id(self):
        self.assertEqual(site("evoDJI_0001_frame18"), site("evoDJI_0007_frame20"))
        self.assertNotEqual(site("heinola_DJI_0001_frame18"), site("evoDJI_0001_frame18"))


@unittest.skipUnless((OUT / "evaluation.json").exists(), "Build vision assets first")
class Assets(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads((OUT / "evaluation.json").read_text())

    def test_no_site_leakage(self):
        folds = self.data["folds"]
        sites = {f["site"] for f in folds}
        self.assertEqual(len(sites), 4)
        names = set()
        for i, fold in enumerate(folds):
            self.assertEqual(sites, set([fold["site"], fold["calibration"], *fold["train"]]))
            self.assertEqual(fold["frames"], len(fold["tests"]))
            self.assertTrue(all(site(n) == i for n in fold["tests"]))
            names.update(fold["tests"])
            self.assertAlmostEqual(fold["iou"], fold["tp"] / (fold["tp"] + fold["fp"] + fold["fn"]))
        self.assertEqual(len(names), 40)

    def test_bundled_weights_and_examples(self):
        d = self.data
        self.assertEqual(d["smokeSha256"], hashlib.sha256((OUT / "smoke.onnx").read_bytes()).hexdigest())
        self.assertLess(abs(d["folds"][0]["iou"] - d["onnx"]["iou"]), .002)
        self.assertEqual(d["folds"][0]["tests"], [r["name"] for r in d["examples"]])
        for i in range(len(d["examples"])):
            self.assertTrue((OUT / f"evo-{i}.png").exists())
        self.assertEqual(len(set(d["negative"]["names"])), d["negative"]["frames"])
        self.assertEqual(d["pinhao"]["frames"], 23)
        self.assertEqual(d["stabilized"]["frames"], 23)
        self.assertGreater(d["stabilized"]["accepted"], 0)
