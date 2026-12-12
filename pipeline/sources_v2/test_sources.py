import unittest
from datetime import date

import numpy as np
import shapely as sh

from .context import parse
from .exposure import sample
from .fetch import validate_page
from .records import record
from .tiles import months


class TestSources(unittest.TestCase):
    def test_zero_and_nodata(self):
        from rasterio.transform import from_origin

        class Raster:
            transform = from_origin(0, 2, 1, 1)
            width = height = 2
            nodata = -200

            def read(self, *a, **kw):
                return np.array([[1, 0], [-200, 4]], dtype="float32")

        result = sample(Raster(), np.array([0.5, 1.5, 0.5, -0.01]), np.array([1.5, 1.5, 0.5, 1.5]))
        np.testing.assert_equal(result, [1, 0, np.nan, np.nan])

    def test_month_boundaries(self):
        self.assertEqual(
            list(months(date(2023, 12, 21), date(2024, 2, 29))),
            [date(2023, 12, 1), date(2024, 1, 1), date(2024, 2, 1)],
        )

    def test_nonpositive_interval(self):
        r = record("one", "ca", None, "CA", "2025-01-01", "2024-12-31", None, sh.box(1, 2, 3, 4), {})
        self.assertIsNone(r["end"])
        self.assertIn("invalidEnd", r["properties"])
        self.assertIsNone(r["ha"])

    def test_arcgis_error_is_not_empty_catalogue(self):
        with self.assertRaises((TypeError, ValueError)):
            validate_page({"error": {"code": 400}})
        validate_page({"features": []})

    def test_catalogue_coverage(self):
        doc = {
            "features": [
                {
                    "id": "a",
                    "collection": "sentinel-2-l2a",
                    "geometry": sh.geometry.mapping(sh.box(0, 0, 2, 2)),
                    "properties": {"datetime": "2025-09-06T00:00:00Z"},
                }
            ],
            "links": [{"rel": "next"}],
            "numberMatched": 1,
        }
        self.assertFalse(parse("stac", {"lat": 1, "lon": 1}, doc)["truncated"])
        self.assertFalse(parse("stac", {"lat": 0, "lon": 3}, doc)["items"])


class MeasurementsTest(unittest.TestCase):
    def test_utc_invalid_same_day(self):
        r = record(
            "test", "nifc", "name", "US", "2025-04-03T22:00:00Z", "2025-04-03T12:00:00Z", None, None, {}
        )
        self.assertIsNone(r["end"])
        self.assertIn("2025-04-03T12:00:00Z", r["properties"])

    def test_polarization_track_and_grid(self):
        from .radar import pairs

        def make(k, t, orbit, epsg):
            return {
                "id": k,
                "geometry": sh.geometry.mapping(sh.box(0, 0, 2, 2)),
                "assets": {"vv": {}},
                "properties": {
                    "platform": "s1a",
                    "sat:relative_orbit": orbit,
                    "sat:orbit_state": "ascending",
                    "sar:instrument_mode": "IW",
                    "datetime": t,
                    **epsg,
                },
            }

        x = make("a", "2023-07-01", 42, {"proj:epsg": 32630})
        y = make("b", "2023-07-13", 42, {"proj:code": "EPSG:32630"})
        z = make("c", "2023-07-12", 77, {"proj:code": "EPSG:32630"})
        scenes = [x, y, z]
        self.assertEqual(pairs(scenes, sh.Point(1, 1), "2023-07-02", "2023-07-10"), [(x, y)])
        self.assertFalse(pairs(scenes, sh.Point(3, 3), "2023-07-02", "2023-07-10"))

    def test_fwi_grid(self):
        from .fireweather import sample

        x = np.ma.array([[[0.0, 1.0], [5.0, 6.0]]], mask=[[[False, False], [False, True]]])
        ds = {"latitude": np.array([40.0, 39.75]), "longitude": np.array([353.0, 353.25]), "fwinx": x}
        rows = [
            ("a", "2023-01-01", -7.1, 40.01),
            ("b", "2023-01-01", -6.75, 39.75),
            ("c", "2023-01-02", -7, 40),
        ]
        self.assertEqual(sample(ds, [date(2023, 1, 1)], rows), [["a", "2023-01-01", -7, 40, 0.0]])
        with self.assertRaises(ValueError):
            sample(ds, [date(2023, 1, 1)], [("a", "2023-01-01", -4, 40)])

    def test_missing_retrieval_and_unique_reference(self):
        import json
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from unittest.mock import patch

        from . import measurements as m

        with (
            TemporaryDirectory() as tmp,
            patch.object(m, "ROOT", Path(tmp)),
            patch.object(m, "GIS", Path(tmp)),
        ):
            folder = Path(tmp) / "context/earth"
            folder.mkdir(parents=True)

            def case(item, src, **data):
                (folder / (item + ".json")).write_text(
                    json.dumps(dict(id="a", item=item, product=src, **data))
                )

            case(
                "a-fwi",
                "fwi",
                observations=[["2025-08-01", 0.0]],
                lon=-7,
                lat=42,
                params={"year": ["2025"], "month": ["08"], "day": ["01"]},
            )
            case("fwi-region", "fwi", observations=[["a", "2025-08-01", -7, 42, 0.001]])
            case("test", "GEDI02_A", samples=[])
            case("test2", "VNP64A1", time="2025-08-01", centres=0)
            case("test3", "SPL3SMP_E", time="2025-08-01", observations=[{"moisture": None, "raw": 0.1}])
            case("test4", "VNP64A1", time="2025-09-01", landValid=0, centres=2, days={})
            m.summarize()
            facts = m.lookup()["a"]
            self.assertEqual([r["value"] for r in facts if r["key"] == "fwiStart"], [0.0])
            self.assertEqual(
                {r["key"] for r in facts},
                {"gediShots", "viirsCentres", "smapAccepted", "fwiStart", "fwiMax"},
            )
            case("fwi-region", "fwi", observations=[["a", "2025-08-01", -7, 42, 12]])
            with self.assertRaises(ValueError):
                m.summarize()


class GeographicQualityTest(unittest.TestCase):
    def test_out_of_scope(self):
        for source, label, lon, lat in (("feds", "RussiaEast", 47, -20), ("ics209", "outside", -30, 30)):
            row = record(
                "a", source, label, None, "2019-07-08", None, None, sh.Point(lon, lat), {}, lon, lat
            )
            self.assertIsNone(row["geometry"])
            self.assertIsNone(row["lon"])
            self.assertIsNone(row["lat"])
            self.assertIn("locationExcluded", row["properties"])
        row = record("a", "feds", "CONUS", None, "2019-07-08", None, None, sh.Point(-100, 40), {})
        self.assertAlmostEqual(row["lon"], -100)

    def test_no_signed_urls(self):
        from pathlib import Path

        from .qa import public

        with self.assertRaises(ValueError):
            public(b"https://example.org/?sig=example", Path("test.json"))
        public(b"https://example.org/catalogue", Path("test.json"))

    def test_ease_2_grid(self):
        from .soil_jobs import grid

        self.assertEqual(grid(-7.05, 42.42), (263, 1852))
        self.assertEqual(grid(-7.448353, 40.422037), (284, 1848))
