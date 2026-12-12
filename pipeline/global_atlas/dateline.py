"""Unwrap the 13 exceptional source perimeters around their indexed point."""

from datetime import date, timedelta
import gzip
import json
from pathlib import Path
import subprocess
import tempfile

import numpy as np
import shapely as sh
from .build import OUT, CACHE
from .chains import HERE


def main():
    # Also verify that the compressed register matches the public point order.
    with tempfile.TemporaryDirectory(dir=HERE) as tmp:
        parent = Path(tmp)
        (parent / "shapes").symlink_to(HERE)
        (parent / "points").symlink_to(CACHE / "points")
        data = subprocess.check_output(
            ["node", str(Path(__file__).with_name("verify_chains.mjs")), str(parent), "--exceptions"],
            text=True,
        )
    exceptions = {}
    current = None
    for line in data.splitlines():
        year, key, offset, length = map(int, line.split())
        if current != year:
            current = year
            info = json.loads((OUT / f"{year}.json").read_bytes())
            cells = np.array(info["grid"])
            counts = np.cumsum(cells[:, 2])
            points = np.fromfile(CACHE / "points" / f"{year}.bin", dtype="<u2").reshape(-1, 8)
            headers = points[:, :4].copy().view("<u4")
            decoded = gzip.decompress((HERE / f"{year}.bin").read_bytes())
        (idx,) = np.flatnonzero(headers[:, 0] == key)
        lon, lat = cells[np.searchsorted(counts, idx, side="right"), :2] - 0.5 + points[idx, 6:] / 65535

        def local(xy):
            xy[:, 0] += np.rint((lon - xy[:, 0]) / 360) * 360
            return xy

        geom = sh.transform(sh.from_wkb(decoded[offset : offset + length]), local)
        if not geom.is_valid:
            geom = sh.make_valid(geom, method="structure", keep_collapsed=False)
        if not geom.is_valid or geom.is_empty or geom.bounds[2] - geom.bounds[0] > 1:
            raise ValueError(f"{key} unwrapping failed")
        rings = [
            sh.get_coordinates(ring).round(7).tolist() for ring in sh.get_rings(sh.get_parts(geom))
        ]
        start, end = [(date(year, 1, 1) + timedelta(days=int(n))).isoformat() for n in points[idx, 4:6]]
        exceptions.setdefault(year, []).append(
            dict(
                id=str(key),
                lon=float(lon),
                lat=float(lat),
                start=start,
                end=end,
                ha=int(headers[idx, 1]),
                rings=rings,
            )
        )
    (OUT.parent / "dateline.json").write_text(json.dumps(exceptions, separators=(",", ":")))


if __name__ == "__main__":
    main()
