"""Audit the public CPC blocks and count usable 30-day comparisons in the GIS.

Works on the release, without API requests or access to the raw NetCDF files.
"""

import gzip
import json
import struct
from datetime import date, timedelta
from hashlib import sha256

import numpy as np

from .seasonal import BASE, CUTOFF, DAYS, DEPTH, GIS, START, cell_id


def dates_lookup():
    """Matching anchors in the period 1991-2020, including leap day alignment."""
    calendar = [START + timedelta(days=i) for i in range(DAYS)]
    days = np.array([(d.replace(year=2000) - date(2000, 1, 1)).days for d in calendar])
    exclude = np.array([1991 <= d.year <= 2020 for d in calendar])
    anchors = []
    for i in range(366):
        d = date(2000, 1, 1) + timedelta(days=i)
        row = []
        for year in range(1991, 2021):
            try:
                candidate = d.replace(year=year)
            except ValueError:
                candidate = date(year, 2, 28)
            row.append((candidate - START).days)
        anchors.append(row)
    return days, exclude, np.array(anchors)


def eligible(mask, rows, slots, lookup, after):
    """mask has one row per cell and one column per daily estimate."""
    days, exclude, anchors = lookup
    cumulative = np.zeros((len(mask), DAYS + 1), dtype="i2")
    np.cumsum(mask, axis=1, out=cumulative[:, 1:])
    ok = np.zeros_like(mask)
    if after:
        ok[:, :-30] = cumulative[:, 31:] - cumulative[:, 1:-30] == 30
    else:
        ok[:, 30:] = cumulative[:, 30:-1] - cumulative[:, :-31] == 30
    n = ok[:, anchors].sum(axis=2)
    # 24 complete windows required, both for 29 and for 30 possible years.
    return (
        (slots >= 0) & ok[rows, slots] & (n[rows, days[slots]] - exclude[slots] >= 24)
    )


def records():
    import duckdb

    # Never infer a day from a bare year, or retain the sentinel or unconfirmed end.
    with duckdb.connect() as con:
        table = con.sql(f"""
            SELECT source, lon, lat,
              CASE WHEN length(start)>=10 THEN try_cast(left(start,10) AS date) END AS a,
              CASE WHEN length("end")>=10 AND id!='nifc-ca53b756-8f29-48f3-9ec9-ebf51c4b7bcc'
                THEN try_cast(left("end",10) AS date) END AS b FROM '{GIS}/index.parquet'
            UNION ALL SELECT 'globfire',lon,lat,start,"end" FROM '{GIS}/globfire-*.parquet'
        """).to_arrow_table()
    codes = table["source"].combine_chunks().dictionary_encode()
    sources = codes.dictionary.to_pylist()
    idx = codes.indices.to_numpy()
    lon, lat = (table[k].to_numpy() for k in ("lon", "lat"))
    valid = (abs(lon) <= 180) & (abs(lat) <= 90)
    cells = cell_id(lon[valid], lat[valid])
    order = np.argsort(cells, kind="stable")
    positions = np.flatnonzero(valid)[order]
    slots = []
    for k in ("a", "b"):
        days = table[k].to_numpy()[positions] - np.datetime64(START)
        offsets = days.astype(int)
        slots.append(
            np.where((offsets >= 0) & (offsets < DAYS), offsets, -1).astype("i2")
        )
    return sources, np.bincount(idx), idx[positions], cells[order], slots


def verify(cell, raw, root):
    n = 12 + 4 * DAYS
    assert len(raw) == n + DEPTH * 32
    assert struct.unpack_from("<4sII", raw) == (b"CPC1", cell, DAYS)
    node = sha256(raw[:n]).digest()
    for k in range(DEPTH):
        sibling = raw[n + k * 32 : n + (k + 1) * 32]
        node = sha256(sibling + node if cell >> k & 1 else node + sibling).digest()
    assert node.hex() == root
    u = np.frombuffer(raw, dtype="u1", count=4 * DAYS, offset=12).reshape(4, DAYS)
    return (u[0] != 0) | (u[1] != 128), (u[2] != 255) | (u[3] != 255)


def main():
    sources, counts, idx, cells, slots = records()
    folder = BASE / "public/atlas/seasonal"
    pin = json.loads((folder / "sources.json").read_text())
    assert pin["first"] == str(START) and pin["last"] == str(CUTOFF)
    ids, starts = np.unique(cells, return_index=True)
    assert len(ids) == pin["cells"]
    offsets = np.append(starts, len(cells))
    lookup = dates_lookup()
    totals = {"records": counts, "position": np.bincount(idx, minlength=len(sources))}
    for i in range(0, len(ids), 128):
        keys = ids[i : i + 128]
        cut = slice(offsets[i], offsets[i + len(keys)])
        rows = np.searchsorted(keys, cells[cut])
        t, p = np.array(
            [
                verify(
                    k, gzip.decompress((folder / f"{k}.bin").read_bytes()), pin["root"]
                )
                for k in keys
            ]
        ).transpose(1, 0, 2)
        sides = []
        for side, label in enumerate(("before", "after")):
            select = slots[side][cut]
            hot, rain = (eligible(m, rows, select, lookup, side) for m in (t, p))
            sides.append(hot & rain)
            for suffix, include in {
                "_tmax": hot,
                "_precip": rain,
                "_both": sides[-1],
            }.items():
                totals.setdefault(label + suffix, np.zeros_like(counts))[:] += (
                    np.bincount(idx[cut][include], minlength=len(sources))
                )
        totals.setdefault("paired", np.zeros_like(counts))[:] += np.bincount(
            idx[cut][sides[0] & sides[1]], minlength=len(sources)
        )
    result = {
        src: {k: int(v[i]) for k, v in totals.items()} for i, src in enumerate(sources)
    }
    result["total"] = {k: int(v.sum()) for k, v in totals.items()}
    (BASE / "coverage.json").write_text(
        json.dumps(result, indent=2, sort_keys=True) + "\n"
    )
    print(result["total"])


if __name__ == "__main__":
    main()
