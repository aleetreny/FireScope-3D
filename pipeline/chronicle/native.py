"""Acquire original MCD64A1.061 burn dates, date uncertainty and QA at event cells.

Only reads the HDF4 prefix through the twelfth compressed chunk. This layout is
specific to this product and fails closed on an unexpected descriptor table.
"""

import asyncio
import calendar
import json
import os
import re
from datetime import datetime
from hashlib import sha256
from pathlib import Path

import numpy as np

from .acquire import OUT, RAW
from .grid import GRID, YEARS, registry
from .hdf_layout import fields as fields
from .hdf_layout import segments

BASE = RAW / "native"
RESULT = OUT / "native"


def tile(keys):
    x = keys % 86400
    y = 43199 - keys // 86400
    return ((y // 2400) * 36 + x // 2400).astype(np.uint16), (y % 2400) * 2400 + x % 2400


def demand(year):
    rows = registry(year)
    counts = np.fromfile(GRID / f"{year}.counts", "<u4")
    keys = np.fromfile(GRID / f"{year}.keys", "<u4")
    assert counts.sum() == len(keys)
    tiles = tile(keys)[0]
    bounds = np.cumsum([calendar.monthrange(year + i // 12, i % 12 + 1)[1] for i in range(24)])
    first = np.searchsorted(bounds, rows["start"], side="right")
    last = np.searchsorted(bounds, rows["end"], side="right")
    if last.max() >= 24:
        raise ValueError("unexpected time range")
    ids = np.repeat(first, counts) * 648 + tiles
    result = set(np.unique(ids).tolist())
    ii = np.flatnonzero(first != last)
    starts = np.cumsum(counts, dtype=np.int64) - counts
    for i in ii:
        region = tiles[starts[i] : starts[i] + counts[i]]
        for j in range(first[i] + 1, last[i] + 1):
            result.update((np.unique(region).astype(int) + j * 648).tolist())
    return sorted(
        (year + m // 12, m % 12 + 1, f"h{t % 36:02d}v{t // 36:02d}")
        for m, t in (divmod(v, 648) for v in result)
    )


def path(y, m, t):
    return BASE / str(y) / f"{m:02}-{t}.prefix"


async def read_file(channel, entry):
    year, month, t, remote, size = entry
    dest = path(year, month, t)
    meta = dest.with_suffix(".json")
    if meta.exists() and dest.exists():
        return
    async with channel.open(remote, "rb", block_size=65536, max_requests=16) as f:
        buf = b""
        need = min(196608, size)
        while len(buf) < need:
            if need > size:
                raise ValueError("invalid file size")
            extra = await f.read(min(max(need - len(buf), 98304), size - len(buf)), offset=len(buf))
            if not extra:
                raise ValueError("empty data")
            buf += extra
            need, chunks = segments(buf)
    if not chunks:
        raise ValueError("unexpected layout")
    buf = buf[:need]
    dest.parent.mkdir(exist_ok=True, parents=True)
    dest.write_bytes(buf)
    meta.write_text(
        json.dumps(
            dict(remote=remote, size=size, bytes=len(buf), sha256=sha256(buf).hexdigest()),
            separators=(",", ":"),
        )
    )


async def acquire(inventory_only=False):
    import asyncssh

    from .umd import SERVER, TOP

    RESULT.mkdir(parents=True, exist_ok=True)

    def connect():
        return asyncssh.connect(
            SERVER,
            username="fire",
            password=os.environ["UMD_ARCHIVE_PASS"],
            known_hosts=str(Path(__file__).with_name("umd.host")),
            client_keys=[],
            agent_path=None,
            connect_timeout=35,
            keepalive_interval=15,
        )

    jobs = set()
    index = RESULT / "inventory.json"
    if not index.exists():
        for year in reversed(YEARS):
            cache = RESULT / f"{year}-demand.json"
            if not cache.exists():
                cache.write_text(json.dumps(demand(year)))
            jobs.update(tuple(x) for x in json.loads(cache.read_bytes()))
            print(year, len(jobs), flush=True)
        catalogue = {}
        tiles = sorted({t for y, m, t in jobs})
        async with connect() as conn, conn.start_sftp_client() as c:

            async def listing(t):
                p = f"{TOP}/HDF/{t}"
                for file in await c.readdir(p):
                    name = file.filename
                    if not re.fullmatch(r"MCD64A1\.A\d{7}\." + t + r"\.061\.\d{13}\.hdf", name):
                        continue
                    d = datetime.strptime(name.split(".")[1], "A%Y%j")
                    key = (d.year, d.month, t)
                    if d.day != 1 or key in catalogue:
                        raise ValueError(name)
                    catalogue[key] = (*key, p + "/" + name, file.attrs.size)

            for i in range(0, len(tiles), 8):
                await asyncio.gather(*(listing(t) for t in tiles[i : i + 8]))
        order = sorted(jobs, key=lambda a: (-a[0], abs(a[1] - 8), a[2] != "h17v04", a[2]))
        index.write_text(json.dumps([catalogue[k] for k in order], separators=(",", ":")))
    if inventory_only:
        return
    inventory = json.loads(index.read_bytes())

    async def worker(queue):
        async with connect() as conn, conn.start_sftp_client() as c:

            async def consume():
                while not queue.empty():
                    i = queue.get_nowait()
                    try:
                        await asyncio.wait_for(read_file(c, i), 90)
                    except Exception as e:
                        print("retry", i[:3], type(e).__name__, str(e)[:96], flush=True)
                    if queue.qsize() % 300 == 0:
                        print(datetime.now(), queue.qsize(), flush=True)

            await asyncio.gather(*(consume() for _ in range(8)))

    for attempt in range(4):
        queue = asyncio.Queue()
        for row in inventory:
            p = path(*row[:3])
            if not p.exists() or not p.with_suffix(".json").exists():
                queue.put_nowait(row)
        print("total", len(inventory), "queued", queue.qsize(), flush=True)
        if queue.empty():
            return
        if attempt == 3:
            raise ValueError("incomplete")
        await asyncio.gather(worker(queue), worker(queue))


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inventory-only", action="store_true")
    asyncio.run(acquire(parser.parse_args().inventory_only))
