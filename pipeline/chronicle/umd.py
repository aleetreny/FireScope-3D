"""Read the public MCD64A1 6.1 distribution from UMD, indexed per month and window."""

import asyncio
import json
import os
from datetime import date
from pathlib import Path

import asyncssh

from .acquire import OUT, RAW, digest

SERVER = "fuoco.geog.umd.edu"
TOP = "/data/MODIS/C61/MCD64A1"
STAGE = RAW / "mcd64"
CAT = OUT / "umd"
WINDOWS = range(1, 25)


def key(win, year, month):
    return f"MCD64monthly.A{year}{date(year, month, 1):%j}.Win{win:02}.061.burndate"


async def one(channel, win, year, month):
    prefix = key(win, year, month)
    out = STAGE / str(year)
    out.mkdir(parents=True, exist_ok=True)
    shp = prefix + ".shapefiles.tar.gz"
    tif = prefix + ".tif"
    if (out / (prefix + ".json")).is_file():
        return
    # The two distributions encode the same geographic BurnDate product.
    # For dense windows a byte raster is faster than a large polygon archive.
    path = f"{TOP}/SHP/Win{win:02}/{year}/{shp}"
    try:
        size = (await channel.stat(path)).size
    except asyncssh.SFTPNoSuchFile:
        size = None
    if size is None or size > 2300000:
        path = f"{TOP}/TIFF/Win{win:02}/{year}/{tif}"
        size = (await channel.stat(path)).size
    local = out / Path(path).name
    if not local.exists() or local.stat().st_size != size:
        tmp = local.with_name(local.name + ".part")
        await channel.get(path, str(tmp), block_size=65536, max_requests=12)
        if tmp.stat().st_size != size:
            raise IOError("Size mismatch")
        tmp.replace(local)
    (out / (prefix + ".json")).write_text(
        json.dumps(
            dict(window=win, year=year, month=month, remote=path, bytes=size, sha256=digest(local)),
            separators=(",", ":"),
        )
    )


async def worker(queue):
    while not queue.empty():
        try:
            async with asyncssh.connect(
                SERVER,
                username="fire",
                known_hosts=str(Path(__file__).with_name("umd.host")),
                password=os.environ["UMD_ARCHIVE_PASS"],
                client_keys=[],
                agent_path=None,
                connect_timeout=30,
                keepalive_interval=15,
            ) as conn:
                async with conn.start_sftp_client() as channel:
                    while not queue.empty():

                        async def consume():
                            if queue.empty():
                                return
                            job = queue.get_nowait()
                            try:
                                await asyncio.wait_for(one(channel, *job), 180)
                            except Exception as exc:
                                print("retry", job, type(exc).__name__, str(exc)[:130], flush=True)

                        await asyncio.gather(*(consume() for _ in range(6)))
                        if queue.qsize() % 120 < 12:
                            print("pending", queue.qsize(), flush=True)
        except (OSError, asyncssh.Error) as exc:
            print("transport", type(exc).__name__, str(exc)[:100], flush=True)
            return


async def main():
    CAT.mkdir(parents=True, exist_ok=True)
    for _ in range(3):
        queue = asyncio.Queue()
        for year in range(2025, 2001, -1):
            for month in [8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 2, 1]:
                for win in WINDOWS:
                    if not (STAGE / str(year) / (key(win, year, month) + ".json")).exists():
                        queue.put_nowait((win, year, month))
        if queue.empty():
            break
        print("queued", queue.qsize(), flush=True)
        await asyncio.gather(worker(queue), worker(queue))
        if not queue.empty():
            raise RuntimeError("Transport interrupted")
    records = [json.loads(f.read_bytes()) for f in sorted(STAGE.glob("*/*.json"))]
    (CAT / "inventory.json").write_text(json.dumps(records, separators=(",", ":")))
    print("downloaded", len(records), sum(r["bytes"] for r in records))
    if len(records) != 24 * 24 * 12:
        raise ValueError("Incomplete source inventory")


if __name__ == "__main__":
    asyncio.run(main())
