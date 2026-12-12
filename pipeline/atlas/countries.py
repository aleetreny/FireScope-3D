"""Natural Earth statistical context for all GlobFire representative points."""
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from hashlib import sha256
import json
import numpy as np
import shapely as sh

from pipeline.atlas.geography import borders, OUT
from pipeline.atlas.points import DEST, YEARS, OUT as WORLD


def main():
    borders_by_area = sorted(((g, p["ISO_A2_EH"]) for p,g in borders() if len(p["ISO_A2_EH"]) == 2),
                             key=lambda a: -a[0].area)
    codes = ["ZZ"] + sorted(set(c for _,c in borders_by_area))
    assert len(codes) <= 256
    for geom, _ in borders_by_area:
        sh.prepare(geom)
    (OUT/"countries.json").write_text(json.dumps(codes))
    archive = DEST.parent/"countries.zip"
    target = DEST.parent/"countries"
    target.mkdir(exist_ok=True)
    with ZipFile(archive, "w") as z:
        for y in YEARS:
            raw = np.fromfile(DEST/f"{y}.bin", dtype="<u2").reshape(-1,8)
            grid = np.array(json.loads((WORLD/f"{y}.json").read_text())["grid"])
            lng, lat, count = grid.T
            x, y0 = np.repeat(grid[:,:2]-.5,count.astype(int),axis=0).T + raw[:,6:8].T/65535
            offsets = np.cumsum(count.astype(int))
            result = np.zeros(len(raw), dtype="u1")
            for geom,code in borders_by_area:
                w,s,e,n = geom.bounds
                bins = np.flatnonzero((lng>=w-.5)&(lng<=e+.5)&(lat>=s-.5)&(lat<=n+.5))
                if not len(bins):
                    continue
                starts = offsets[bins]-count[bins].astype(int)
                candidates = np.concatenate([np.arange(i,j) for i,j in zip(starts,offsets[bins])])
                idx = candidates[sh.contains_xy(geom, x[candidates], y0[candidates])]
                result[idx] = codes.index(code)
            name = f"{y}.bin"
            (target/name).write_bytes(result.tobytes())
            z.writestr(ZipInfo(name,(2026,12,12,0,0,0)),result.tobytes(),compress_type=ZIP_DEFLATED)
            print(y, len(raw), np.count_nonzero(result==0), flush=True)
    print(archive.stat().st_size, sha256(archive.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
