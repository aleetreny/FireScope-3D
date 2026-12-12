"""Compare range decoding to reference HDF4 reads. Optional build dependency pyhdf==0.11.7."""

import json
import urllib.request
from pathlib import Path

import numpy as np
from pyhdf.SD import SD

from .acquire import digest
from .grid import YEARS
from .native import RESULT, fields, path
from .native_mirror import HOST, TOKEN


def main():
    samples = RESULT / "checks"
    samples.mkdir(parents=True, exist_ok=True)
    jobs = json.loads((RESULT / "inventory.json").read_bytes())
    checks = []
    with urllib.request.urlopen(TOKEN, timeout=25) as f:
        token = json.load(f)["token"]
    for year in YEARS:
        # Vary month and sensor tile, and include a cross-provider example in Galicia.
        expected = sorted(
            [r for r in jobs if r[0] == year],
            key=lambda r: (abs(r[1] - ((year - 2002) % 12 + 1)), -r[4]),
        )
        if year == 2025:
            expected.sort(key=lambda r: not (r[1] == 8 and r[2] == "h17v04"))
        for y, m, t, remote, size in expected:
            p = path(y, m, t)
            if not p.exists():
                continue
            name = Path(remote).name
            file = samples / name
            url = f"https://{HOST}/modis-061/MCD64A1/{t[1:3]}/{t[4:6]}/{name[9:16]}/{name}"
            if not file.exists():
                try:
                    with urllib.request.urlopen(url + "?" + token, timeout=60) as f:
                        data = f.read()
                except (OSError, TimeoutError):
                    continue
                file.write_bytes(data)
            if file.stat().st_size != size or not file.read_bytes().startswith(p.read_bytes()):
                raise ValueError("Original file mismatch " + name)
            h = SD(str(file))
            try:
                for key, a in zip(
                    ["Burn Date", "Burn Date Uncertainty", "QA"], fields(p.read_bytes()), strict=True
                ):
                    src = h.select(key)
                    if not np.array_equal(a.reshape(2400, 2400), src.get()):
                        raise ValueError(f"Data mismatch {key} {name}")
                    src.endaccess()
            finally:
                h.end()
            checks.append(
                dict(
                    year=y,
                    source=url,
                    bytes=size,
                    sha256=digest(file),
                    prefixSHA256=digest(p),
                    fieldsVerified=3,
                    pixelsPerField=2400 * 2400,
                )
            )
            print(y, name, flush=True)
            break
    if len(checks) != len(YEARS):
        print("Not yet downloaded", len(YEARS) - len(checks))
        return
    (RESULT / "reference.json").write_text(json.dumps(checks, indent=2) + "\n")


if __name__ == "__main__":
    main()
