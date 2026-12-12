"""Integration tests for a complete release created by infra.release pack."""

import json
import os
from pathlib import Path
from unittest import TestCase

import geopandas as gpd
import rasterio
from fireline_atlas import MANIFEST, Atlas, sha

from .release import gate, index


class TestIntegration(TestCase):
    def test_full_staging(self):
        root = Path(os.getenv("STAGE", "data/cache/staged"))
        dist = Path(os.getenv("LOCAL_DIST", "frontend/dist"))
        self.assertTrue((dist / "index.html").exists())
        digest = sha((root / MANIFEST).read_bytes())
        self.assertEqual(digest, index(root)["manifestSha256"])
        atlas = Atlas(root, digest)
        coverage = atlas.coverage()
        if "atlas/v2/dossier/source-index.json" in atlas.assets:
            for key in ("pt-081", "effis-281119", "ourense"):
                self.assertEqual(atlas.dossier(key)["id"], key)
            self.assertEqual(atlas.dossier(21391187, 2025)["id"], "21391187")
            with self.assertRaises(ValueError):
                atlas.dossier(21391187)
        rows = atlas.cases()
        self.assertEqual(rows.num_rows, coverage["casePoints"])
        self.assertEqual(
            json.loads(rows.schema.metadata[b"geo"])["columns"]["geometry"]["encoding"],
            "WKB",
        )
        frame = gpd.read_parquet(root / "atlas/open/cases.parquet")
        self.assertTrue(
            (frame.geometry.x == frame.lon).all()
            and (frame.geometry.y == frame.lat).all()
        )
        self.assertEqual(
            atlas.cases(country="PT").num_rows, int((frame.country == "PT").sum())
        )
        self.assertTrue(atlas.tile(0, 0, 0))
        a = coverage["arrival"]
        with rasterio.open(root / "atlas/open/larouco.tif") as ds:
            self.assertEqual(
                atlas.arrival(*ds.xy(a["y"], a["x"]))["minutes"], a["minutes"]
            )

        def fetch(path, byte_range=None, size=None):
            data = (root / path).read_bytes()
            return data if not byte_range else data[byte_range[0] : byte_range[1] + 1]

        config = {"base": "", "manifestSha256": digest}
        self.assertEqual(gate(dist, config, fetch)["verified"], len(atlas.assets))
