"""Verify expanded release assets after staging, before a Pages upload."""
import gzip
import json
from pathlib import Path

import numpy as np
from pipeline.lab.validate import validate

SITE = Path(__file__).resolve().parents[2] / "frontend/public/atlas"


def decoded(path):
    data = (SITE/path).read_bytes()
    return gzip.decompress(data) if data.startswith(b"\x1f\x8b") else data


def read(path):
    return json.loads(decoded(path))


def main():
    n = unknown = 0
    codes = read("geography/countries.json")
    for info in read("global-atlas/index.json")["years"]:
        y = str(info["year"])
        a = read(f"global-atlas/{y}.json")
        pts = np.frombuffer(decoded(f"points/{y}.bin"), dtype="<u2").reshape(-1,8)
        country = np.frombuffer(decoded(f"countries/{y}.bin"), dtype="u1")
        assert len(pts) == len(country) == info["count"] == sum(r[2] for r in a["grid"])
        assert country.max() < len(codes) and (pts[:,4] <= pts[:,5]).all()
        unknown += int((country == 0).sum())
        n += len(pts)
        ids, ha = pts[:,:4].copy().view("<u4").T
        order = ids.argsort()
        assert np.all(np.diff(ids[order]) > 0) and ha.min() > 0
        outlines = a["events"]
        wanted = [int(r["id"]) for r in outlines]
        idx = order[ids[order].searchsorted(wanted)]
        assert (ids[idx] == wanted).all() and (ha[idx] == [r["ha"] for r in outlines]).all()
        cells = np.cumsum([r[2] for r in a["grid"]]).searchsorted(idx, side="right")
        xy = np.array(a["grid"])[cells,:2] - .5 + pts[idx,6:]/65535
        assert np.abs(xy - [[r["lon"], r["lat"]] for r in outlines]).max() < .0001
    assert n == 12567011 and unknown == 10574
    rows = read("effis/index.json")
    lookup = {int(r[0]):r for r in rows}
    assert len(lookup) == len(rows) == 109675
    assert {int(r[0]) for r in rows if r[1]=="ES"} == {
        int(r["id"][9:]) for r in read("spain-atlas/index.json") if r["id"].startswith("es-effis-")}
    assert all(r["effisId"] in lookup for r in read("euro-atlas/index.json") if "effisId" in r)
    assert {r[0] for r in rows if not r[6]} == {"558947","227378"}
    current = None
    for row in rows:
        if current != row[-1]:
            current = row[-1]
            batch = read(f"effis/{current}.json")
        rings = batch[row[0]]
        assert bool(rings) == bool(row[6]) and row[4] <= row[5]
        assert all(len(r) >= 4 and r[0] == r[-1] for r in rings)
    validate(SITE/"lab",SITE/"euro-atlas")
    print(f"Verified {n:,} global records and {len(rows):,} EFFIS records")


if __name__ == "__main__":
    main()
