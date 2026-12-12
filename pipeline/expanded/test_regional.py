"""Small, offline regression cases for the next regional export."""
import unittest

import shapely as sh

from .build import parse_temporal, simplify_geom
from .geometry import encode, simplify
from .validate import decode_rings


class RegionalTest(unittest.TestCase):
    def test_source_dates(self):
        epoch = "1899-12-30"
        self.assertEqual(parse_temporal(epoch, epoch, 1899, source="au"), ("", "", None, 0))
        self.assertEqual(parse_temporal("1899-12-29", "", 1899, source="au"), ("1899-12-29", "", 1899, 2))
        self.assertEqual(parse_temporal("", epoch, 2012, source="ca"), ("2012", "", 2012, 1))
        self.assertEqual(parse_temporal("", "2011-12-30", 2012), ("2012", "", 2012, 1))
        self.assertEqual(parse_temporal("2026-08-05", "2027-01-01T07:59:00Z", 2026,
                                        cutoff="2026-12-12T15:32:21Z"), ("2026-08-05", "", 2026, 2))
        self.assertEqual(parse_temporal("1941-01-01", "1944-12-30", 1941)[1], "1944-12-30")

    def test_tiny_footprint_and_empty_records(self):
        src = sh.box(141, -34, 141.0000002, -33.9999998)
        rings, _, scale = simplify_geom(src.wkb)
        self.assertGreater(scale, 100000)
        self.assertTrue(sh.Polygon(decode_rings(rings, scale)[0]).is_valid)
        for g in [None, sh.Polygon().wkb, sh.Point(1, 1).wkb]:
            self.assertIsNone(simplify_geom(g)[0])

    def test_large_component_below_percentage_cutoff(self):
        # An interior island well below 3.5%, away from the pin and every extreme.
        outer = sh.box(0, 0, 4, 4).difference(sh.box(1, 1, 3, 3))
        island = sh.box(2, 2, 2.01, 2.01)
        g, _ = simplify(sh.MultiPolygon([outer, island]), sh.Point(.5, .5))
        self.assertTrue(g.covers(island.centroid))

    def test_disconnected_components_holes_and_marker(self):
        main = sh.box(0, 0, 1, 1).difference(sh.box(.2, .2, .8, .8))
        parts = [sh.box(x, 0, x + .5, .5) for x in range(2, 32)]
        pin = sh.Point(5, 1)
        src = sh.MultiPolygon([main, *parts, sh.box(4.9999, .9999, 5.0001, 1.0001)])
        scale, polygons = encode(*simplify(src, pin))
        mapped = []
        for polygon in polygons:
            shell, *holes = decode_rings(polygon, scale)
            mapped.append(sh.Polygon(shell, holes))
        g = sh.MultiPolygon(mapped)
        self.assertTrue(g.is_valid and g.covers(pin))
        self.assertFalse(g.covers(sh.Point(.5, .5)))
        self.assertGreater(len(mapped), 24)
        self.assertLess(abs(g.area / src.area - 1), .08)
