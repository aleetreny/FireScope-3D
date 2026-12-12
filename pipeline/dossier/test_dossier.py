"""Offline invariants and optional real-store regressions."""

import gzip
import io
import json
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np
import shapely as sh

from pipeline.contracts_v2 import SECTIONS

from . import DEFAULT_STORE, extract, shard
from .export import save
from .model import Builder, world
from .resolve import candidate, overlap
from .verify import validate
from .world import aggregate


class AnnualTest(unittest.TestCase):
    def fixture(self):
        def header(magic):
            return magic + struct.pack("<I", 2)

        points = b"".join(struct.pack("<IIHHHH", i, 127, 1, 8, 0, 0) for i in (45, 46))
        days = header(b"FLC1") + bytes([4, 1, 0, 0, 1, 254, 255])
        signals = header(b"FLH1") + bytes([1, 0]) + struct.pack("<BBHHHH", 0, 2, 30, 50, 4, 0)
        qa = header(b"FEQ1") + bytes([3, 255, 5, 255, 7, 255]) + bytes(8)
        return [json.dumps({"grid": [[-7.5, 42.5, 2]]}).encode(), points, bytes([0, 1]), days, signals, qa]

    def test_chronicle(self):
        payload = [gzip.compress(b) for b in self.fixture()]
        with np.load(io.BytesIO(aggregate(2025, payload))) as d:
            for k, v in {
                "dates": [2, 0],
                "conflicts": [1, 0],
                "unknown": [0, 1],
                "peak": [0, -1],
                "detections": [4, 0],
                "lon": [-8, -8],
                "lat": [42, 42],
            }.items():
                self.assertEqual(d[k].tolist(), v)

    def test_reject_misalignment(self):
        for i in (2, 3, 4, 5):
            payload = self.fixture()
            payload[i] = payload[i][1:]
            with self.assertRaises(ValueError):
                aggregate(2025, payload)

    def test_no_invented_zero(self):
        r = {
            "id": 14,
            "year": 2020,
            "cc": "ZZ",
            "start": "2020-01-02",
            "end": "2020-01-03",
            "lon": 2,
            "lat": 4,
            "ha": 215,
            "ghsl": 0,
            "worldpop": None,
            "cells": 10,
            "dates": 0,
            "conflicts": 10,
            "unknown": 0,
            "median": None,
            "p95": None,
            "maximum": None,
            "thermal": 0,
            "detections": 0,
            "peak": None,
        }
        doc = world(r, [])
        validate(doc)
        self.assertEqual(tuple(doc["sections"]), SECTIONS)
        self.assertEqual(doc["sections"]["exposure"]["facts"][0]["value"], 0)
        self.assertEqual(len(doc["sections"]["exposure"]["facts"]), 1)
        self.assertNotIn("peakFRP", [f["key"] for f in doc["sections"]["thermal"]["facts"]])
        self.assertEqual(doc["sections"]["response"]["status"], "unavailable")


class LinkTest(unittest.TestCase):
    def test_geometric_agreement_is_only_evidence(self):
        a = sh.box(-8, 40, -7, 41)
        other = {"shape": a, "lo": 100, "hi": 105}
        self.assertEqual(candidate(104, 110, other, a)[0], 1)
        self.assertIsNone(candidate(109, 110, other, a))
        self.assertIsNone(candidate(104, 110, other, sh.box(-7, 41, -6, 42)))
        self.assertEqual(overlap(a, sh.Point(-7.5, 40.5)), (0, 0))

    def test_year_only_requires_substantial_iou(self):
        a = sh.box(-8, 40, -7, 41)
        other = {"shape": a, "lo": 0, "hi": 0}
        self.assertIsNone(candidate(104, 105, other, sh.box(-8, 40, -7.99, 40.01)))
        self.assertIn("year only", candidate(104, 105, other, a)[1])

    def test_hole(self):
        g = sh.box(0, 0, 5, 5).difference(sh.box(1, 1, 4, 4))
        self.assertEqual(overlap(g, sh.box(2, 2, 3, 3)), (0, 0))


class StoreTest(unittest.TestCase):
    def test_key_and_integrity(self):
        self.assertEqual(shard("21391187", 2025), "world/2025/83559.json.gz")
        with self.assertRaises(ValueError):
            shard("21391187")
        with tempfile.TemporaryDirectory() as temp:
            store = Path(temp)
            b = Builder("ourense", "emsr837", [])
            b.add("identity", "id", "ourense")
            b.add("documents", "source", "EMSR837")
            b.add("quality", "period", "2025")
            name = shard("ourense")
            manifest = {name: save(store / name, {"ourense": json.dumps(b.finish()).encode()})}
            (store / "shards.json.gz").write_bytes(gzip.compress(json.dumps(manifest).encode()))
            validate(extract("ourense", store=store, verify=True))
            (store / name).write_bytes(b"incomplete")
            with self.assertRaises(ValueError):
                extract("ourense", store=store, verify=True)

    @unittest.skipUnless((DEFAULT_STORE / "index.json").exists(), "requires built store")
    def test_anchors(self):
        for key in ("ourense", "pt-081", "effis-281119", "gofer-2020-august-complex", "es-effis-281119"):
            doc = extract(key, verify=True)
            validate(doc)
            self.assertEqual(doc["id"], key)
        g = extract("21391187", 2025, verify=True)
        pair = next(e for e in g["links"] if e["id"] == "effis-278475")
        self.assertEqual(pair["relation"], "candidate")
        self.assertAlmostEqual(pair["iou"], 0.884, places=3)
        pt = extract("pt-081")
        icnf = next(e for e in pt["links"] if e["source"] == "icnf")
        self.assertEqual(icnf["relation"], "candidate")
        self.assertAlmostEqual(icnf["iou"], 0.966019, places=5)
        self.assertFalse(pt["sections"]["response"]["facts"])
        self.assertTrue(extract(icnf["id"])["sections"]["response"]["facts"])


@unittest.skipUnless((DEFAULT_STORE / "coverage.json").exists(), "requires measured store")
class MeasurementStoreTest(unittest.TestCase):
    def test_reference_evidence(self):
        for key, fwi, shots, centres in (
            ("ourense", 42.1836, 2249, 1736),
            ("pt-081", 54.3188, 3288, 1114),
            ("effis-281119", 47.1777, 0, 0),
        ):
            doc = extract(key, verify=True)
            facts = [fact for section in doc["sections"].values() for fact in section["facts"]]
            single = {r["key"]: r["value"] for r in facts}
            self.assertEqual(single["gediShots"], shots)
            self.assertEqual(single["viirsCentres"], centres)
            self.assertEqual("viirsBurnCells" in single, bool(centres))
            self.assertEqual("rh98Median" in single, bool(shots))
            self.assertEqual(single["smapAccepted"], 0)
            self.assertNotIn("smapMedian", single)
            self.assertGreater(single["sm_surface"], 0)
            self.assertGreater(single["sm_rootzone"], 0)
            self.assertGreater(single["rtcCommon"], 0)
            self.assertGreaterEqual(single["commonPixels"], 10)
            self.assertEqual([r["value"] for r in facts if r["key"] == "fwiStart"], [fwi])

    def test_russia_east_quarantine(self):
        doc = extract("feds-RussiaEast|1048.0|2025-04-05T12:00:00")
        self.assertEqual(doc["links"], [])
        self.assertFalse(doc["sections"]["exposure"]["facts"])
        self.assertFalse(doc["sections"]["weather"]["facts"])
        self.assertFalse(any(f["key"] in ("lon", "lat") for f in doc["sections"]["geometry"]["facts"]))
        self.assertTrue(any(f["key"] == "locationExcluded" for f in doc["sections"]["quality"]["facts"]))
