"""Independent checks of the staged comparison assets and annual GlobFire binaries."""

import gzip
import hashlib
import json
import os
import struct
import unittest
from collections import Counter
from datetime import date, timedelta
from pathlib import Path

from pipeline.analogs.build import OUT as STAGED, read, series

OUT = Path(os.environ["FIRELINE_DIST"]) / "atlas/v2/analogs" if "FIRELINE_DIST" in os.environ else STAGED


def _unpack(path: Path) -> bytes:
    blob = path.read_bytes()
    return gzip.decompress(blob) if blob[:2] == b"\x1f\x8b" else blob


class ComparisonTest(unittest.TestCase):
    def test_sequences_can_revise(self):
        points = [{"time": "2024-05-20T01:00Z", "ha": 20}, {"time": "2024-05-20T01:30Z", "ha": 17}]
        self.assertEqual(series(points), [[0, 20], [0.5, 17]])

    def test_four_pools(self):
        index = read(OUT / "index.json")
        self.assertEqual(index["schema"], "fireline/2")
        for pool, count in {"studies": 286, "regional": 1399, "effis": 109675, "world": 49102}.items():
            path = OUT / (pool + ".json.gz")
            self.assertEqual(
                hashlib.sha256(path.read_bytes()).hexdigest(), index["pools"][pool]["sha256"]
            )
            rows = read(path)
            self.assertEqual(len(rows), count)
            self.assertFalse(any(r["id"].startswith("es-effis-") for r in rows))
            self.assertTrue(all(r["ha"] is None or r["ha"] > 0 for r in rows))
            if pool == "effis":
                self.assertEqual(sum(r["ha"] is None for r in rows), 2)
            if pool == "world":
                self.assertEqual(sum(len(r["curve"]) > 1 for r in rows), 41489)
        self.assertEqual(sum(x["total"] for x in index["annual"]), 12567011)
        self.assertEqual(sum(x["cells"] for x in index["annual"]), 424565217)
        for info in index["annual"]:
            self.assertEqual(sum(info["areaBins"]), info["total"])
            self.assertEqual(info["sample"], (info["total"] + 255) // 256)

    @unittest.skipUnless(os.environ.get("ATLAS_ROOT") or os.environ.get("FIRELINE_DIST"), "Set ATLAS_ROOT or FIRELINE_DIST for independent annual readback")
    def test_annual_readback(self):
        atlas = Path(os.environ["FIRELINE_DIST"]) / "atlas" if "FIRELINE_DIST" in os.environ else Path(os.environ["ATLAS_ROOT"]) / "frontend/public/atlas"
        rows = read(OUT / "world.json.gz")
        by_year = {}
        for r in rows:
            by_year.setdefault(r["year"], []).append(r)

        codes = json.loads(_unpack(atlas / "geography/countries.json"))
        global_index = json.loads(_unpack(atlas / "global-atlas/index.json"))
        index_counts = {item["year"]: item["count"] for item in global_index["years"]}
        self.assertEqual(sum(index_counts.values()), 12567011)

        total_records = 0
        total_cells = 0
        for info in read(OUT / "index.json")["annual"]:
            year = info["year"]
            pts = _unpack(atlas / f"points/{year}.bin")
            cc = _unpack(atlas / f"countries/{year}.bin")
            grid = json.loads(_unpack(atlas / f"global-atlas/{year}.json"))["grid"]
            dates = _unpack(atlas / f"days/{year}.bin")

            n = len(cc)
            self.assertEqual(n, info["total"])
            self.assertEqual(n, index_counts[year])
            self.assertEqual(len(pts), 16 * n)
            self.assertEqual(sum(cell[2] for cell in grid), n)
            self.assertEqual(struct.unpack("<4sI", dates[:8]), (b"FLC1", n))
            total_records += n

            # Map sampled IDs for this year to verify point coordinates, dates, country and FLC1 curve.
            selected_map = {int(r["id"]): r for r in by_year[year]}
            wanted_indices = {}
            epoch = date(year, 1, 1)
            i = 0
            for gx, gy, cell_count in grid:
                for _ in range(cell_count):
                    key, ha, first, last, dx, dy = struct.unpack_from("<IIHHHH", pts, i * 16)
                    self.assertGreater(ha, 0)
                    self.assertGreaterEqual(last, first)
                    self.assertLess(cc[i], len(codes))
                    if key in selected_map:
                        r = selected_map[key]
                        self.assertEqual(r["ha"], ha)
                        self.assertEqual(r["country"], codes[cc[i]])
                        self.assertAlmostEqual(r["lon"], round(gx - 0.5 + dx / 65535, 6), places=6)
                        self.assertAlmostEqual(r["lat"], round(gy - 0.5 + dy / 65535, 6), places=6)
                        self.assertEqual(r["start"], str(epoch + timedelta(days=first)))
                        self.assertEqual(r["end"], str(epoch + timedelta(days=last)))
                        wanted_indices[i] = r
                    i += 1
            self.assertEqual(i, n)
            self.assertEqual(len(wanted_indices), len(selected_map))

            # Independent FLC1 varint decode for all n events and exact curve check on all sampled events.
            p = 8
            offset = 0
            ranges = {}
            for idx in range(n):
                size = 0
                shift = 0
                while True:
                    b = dates[p]
                    p += 1
                    size |= (b & 127) << shift
                    if b < 128:
                        break
                    shift += 7
                if idx in wanted_indices:
                    ranges[idx] = (offset, size)
                offset += size
            self.assertEqual(offset, info["cells"])
            self.assertEqual(p + offset, len(dates))
            total_cells += offset

            for idx, (rel_off, size) in ranges.items():
                r = wanted_indices[idx]
                hist = Counter(dates[p + rel_off : p + rel_off + size])
                expected_curve = []
                known = 0
                for day in sorted(k for k in hist if k < 254):
                    known += hist[day]
                    expected_curve.append([day * 24, round(r["ha"] * known / size, 3)])
                self.assertEqual(r["curve"], expected_curve)
                self.assertAlmostEqual(r["dated"], known / size if size else None, places=9)

        self.assertEqual(total_records, 12567011)
        self.assertEqual(total_cells, 424565217)


if __name__ == "__main__":
    unittest.main()
