"""Independent checks of the staged comparison assets. Run after both builds."""

import hashlib
import os
import struct
import unittest
from pathlib import Path

from pipeline.analogs.build import OUT, read, series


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

    @unittest.skipUnless(os.environ.get("ATLAS_ROOT"), "Set ATLAS_ROOT for independent annual readback")
    def test_annual_readback(self):
        import gzip

        import numpy as np

        atlas = Path(os.environ["ATLAS_ROOT"]) / "frontend/public/atlas"
        rows = read(OUT / "world.json.gz")
        for info in read(OUT / "index.json")["annual"]:
            year = info["year"]
            points = np.frombuffer(
                gzip.decompress((atlas / f"points/{year}.bin").read_bytes()),
                dtype="<u4,<u4,<u2,<u2,<u2,<u2",
            )
            dates = gzip.decompress((atlas / f"days/{year}.bin").read_bytes())
            self.assertEqual(struct.unpack("<4sI", dates[:8]), (b"FLC1", len(points)))
            # Read source sizes by locating the byte that terminates each varint.
            data = np.frombuffer(dates, dtype="u1", offset=8)
            stops = np.flatnonzero(data[: len(data) - info["cells"]] < 128)
            self.assertEqual(len(stops), len(points))
            lengths = np.diff(stops, prepend=-1)
            sizes = np.zeros(len(stops), dtype=np.int64)
            for pos in range(max(lengths)):
                mask = lengths > pos
                sizes[mask] = sizes[mask] * 128 + (data[stops[mask] - pos] & 127)
            offsets = np.cumsum(sizes)
            self.assertEqual(offsets[-1], info["cells"])
            values = data[stops[-1] + 1 :]
            selected = [r for r in rows if r["year"] == year]
            idx = np.searchsorted(
                points["f0"], [int(r["id"]) for r in selected], sorter=(order := points["f0"].argsort())
            )
            for r, i in zip(selected, order[idx], strict=True):
                self.assertEqual(int(points["f0"][i]), int(r["id"]))
                self.assertEqual(int(points["f1"][i]), r["ha"])
                cells = values[offsets[i] - sizes[i] : offsets[i]]
                bins = np.bincount(cells, minlength=256)[:254]
                cumulative = bins.cumsum()
                self.assertEqual([h for h, _ in r["curve"]], (np.flatnonzero(bins) * 24).tolist())
                for h, ha in r["curve"]:
                    self.assertAlmostEqual(ha, r["ha"] * cumulative[h // 24] / sizes[i], delta=0.000501)


if __name__ == "__main__":
    unittest.main()
