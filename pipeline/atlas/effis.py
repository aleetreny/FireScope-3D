"""Publish the full EFFIS snapshot as a compact index and on-demand batches."""
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import pyogrio
import pandas as pd
from pipeline.spain_atlas.catalogue import COVER, projected
from pipeline.spain_atlas.sources import DATA, ZIP, RAW, digest, fetch
from pipeline.spain_atlas.__main__ import display, encode

CHECK = "01211e2308df1fdeeb9a292af65551ea68fb8fa7e8e003a822f20681c6bce541"
OUT = DATA / "cache/context/effis"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    path = fetch(ZIP, RAW / "effis.zip")
    if digest(path) != CHECK:
        raise ValueError("Use the archived 12 Dec 2026 snapshot, or review the new release")
    d = pyogrio.read_dataframe(f"{path}!effis_layer/modis.ba.poly.shp")
    assert len(d) == d.id.nunique() == 109675
    geometry = projected(d)
    index = []
    files = []
    max_err = 0
    for offset in range(0, len(d), 300):
        batch = {}
        for r in d.iloc[offset:offset+300].itertuples():
            geom = geometry[r.Index]
            # Exclude geometry artefacts below 1 m² from area comparisons.
            if geom.area < 1:
                print("Sub-metre remnant", r.id, r.AREA_HA, geom.area, flush=True)
                pt, rings, err = r.geometry.representative_point(), [], 0
            else:
                try:
                    pt, rings, err = display(geom)
                except ValueError:
                    pt, rings, err = display(geom, precision=10)
            max_err = max(max_err, err)
            ha = int(float(r.AREA_HA)) or (round(geom.area/10000, 6) if rings else 0)
            if (rings and not ha) or r.FIREDATE > r.FINALDATE:
                raise ValueError(r.id)
            share, cover = (max((float(getattr(r,k)), label) for k,label in COVER.items())
                            if pd.notna(r.BROADLEA) else (0, ""))
            code = r.COUNTRY if pd.notna(r.COUNTRY) else "ZZ"
            cc = {"UK":"GB","EL":"GR","KS":"XK"}.get(code, code)
            index.append([r.id,cc,r.COMMUNE,r.PROVINCE,r.FIREDATE[:10],r.FINALDATE[:10],ha,
                          round(pt.x, 7), round(pt.y, 7), cover, round(share,1),
                          round(float(r.PERCNA2K), 1), offset//300])
            batch[r.id] = rings
        dest = OUT/f"{offset//300}.json"
        dest.write_bytes(encode(batch))
        files.append(dest)
    (OUT/"index.json").write_bytes(encode(index))
    files.append(OUT/"index.json")
    archive = OUT.with_suffix(".zip")
    with ZipFile(archive,"w") as z:
        for file in files:
            z.writestr(ZipInfo(file.name,(2026,12,12,0,0,0)),file.read_bytes(),compress_type=ZIP_DEFLATED)
    print(len(index), max_err, archive.stat().st_size, digest(archive))


if __name__ == "__main__":
    main()
