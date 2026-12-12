"""Compress the event/date summaries. All individual matches stay in the Parquet releases."""

import argparse
import gzip
import json

import numpy as np

from .acquire import OUT, digest
from .codec import RECORD
from .grid import registry
from .thermal import HEAT, connect

SIGNALS = OUT / "signals"


def run(year):
    SIGNALS.mkdir(exist_ok=True, parents=True)
    with connect(f"{year}-aggregate") as db:
        grouped = db.execute(f"""
            SELECT event,day_offset,
              bit_or(case satellite when 'Terra' then 1 when 'Aqua' then 2 when 'N' then 4 when 'N20' then 8 else 16 end) platforms,
              min(hour(acquired_utc)*60+minute(acquired_utc)) first_minute,
              max(hour(acquired_utc)*60+minute(acquired_utc)) last_minute,
              count(*) matches, coalesce(round(max(frp) filter (where frp>=0)),65535) peak,
              countif(frp<0) flagged
            FROM read_parquet('{HEAT}/{year}.parquet')
            GROUP BY event,day_offset ORDER BY event,day_offset""").fetchnumpy()
    rows = registry(year)
    indices = rows["id"].argsort()
    ordinal = indices[np.searchsorted(rows["id"][indices], grouped["event"])]
    assert np.array_equal(rows["id"][ordinal], grouped["event"])
    counts = np.bincount(ordinal, minlength=len(rows))
    if (
        counts.max() >= 256
        or grouped["day_offset"].min() < 0
        or grouped["day_offset"].max() > 255
        or grouped["matches"].max() > 65535
    ):
        raise ValueError("FLH1 row exceeds storage range")
    assert (grouped["day_offset"] <= rows["end"][ordinal] - rows["start"][ordinal]).all()
    assert grouped["matches"].max() <= 65535 and grouped["peak"].max() <= 65535
    assert grouped["platforms"].max() < 16 and grouped["last_minute"].max() < 1440
    order = np.argsort(ordinal, kind="stable")
    values = np.empty(len(order), dtype=RECORD)
    for col, key in zip(
        RECORD.names, ["day_offset", "platforms", "first_minute", "last_minute", "matches", "peak"]
    ):
        values[col] = grouped[key][order]
    data = b"FLH1" + len(rows).to_bytes(4, "little") + counts.astype("u1").tobytes() + values.tobytes()
    target = SIGNALS / f"{year}.bin"
    tmp = target.with_suffix(".part")
    tmp.write_bytes(gzip.compress(data, compresslevel=8, mtime=0))
    assert gzip.decompress(tmp.read_bytes()) == data
    result = json.loads((HEAT / f"{year}.json").read_bytes())
    assert int(values["count"].sum()) == result["records"] and len(values) == result["eventDays"]
    assert np.count_nonzero(counts) == result["events"]
    tmp.replace(target)
    details = dict(
        year=year,
        negativeFRP=int(grouped["flagged"].sum()),
        noValidPeak=int((values["peak"] == 65535).sum()),
        bytes=target.stat().st_size,
        sha256=digest(target),
        maxCount=int(values["count"].max()),
    )
    (SIGNALS / f"{year}.json").write_text(json.dumps(details, separators=(",", ":")))
    print(year, details["bytes"], details["negativeFRP"], details["maxCount"], flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("years", nargs="+", type=int)
    for year in parser.parse_args().years:
        run(year)
