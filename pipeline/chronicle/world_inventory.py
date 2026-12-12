"""Capture the science team's complete native HDF inventory for the 24 source years."""

import asyncio
import json
import os
import re
from datetime import datetime
from pathlib import Path

import asyncssh

from .native import RESULT
from .umd import SERVER, TOP


async def main():
    async with (
        asyncssh.connect(
            SERVER,
            username="fire",
            password=os.environ["UMD_ARCHIVE_PASS"],
            known_hosts=str(Path(__file__).with_name("umd.host")),
            client_keys=[],
            agent_path=None,
            connect_timeout=35,
            keepalive_interval=15,
        ) as conn,
        conn.start_sftp_client() as c,
    ):
        root = TOP + "/HDF"
        tiles = sorted(t for t in await c.listdir(root) if re.fullmatch(r"h\d\dv\d\d", t))
        if len(tiles) != 268:
            raise ValueError("Unexpected land grid")
        all_tiles = {}

        async def scan(tile):
            p = root + "/" + tile
            for file in await c.readdir(p):
                name = file.filename
                if not re.fullmatch(r"MCD64A1\.A\d{7}\." + tile + r"\.061\.\d{13}\.hdf", name):
                    continue
                d = datetime.strptime(name.split(".")[1], "A%Y%j")
                if 2002 <= d.year <= 2025:
                    key = (d.year, d.month, tile)
                    if d.day != 1 or key in all_tiles:
                        raise ValueError(key)
                    all_tiles[key] = (*key, p + "/" + name, file.attrs.size)

        for i in range(0, len(tiles), 8):
            await asyncio.gather(*(scan(t) for t in tiles[i : i + 8]))
        if len(all_tiles) != 77184:
            raise ValueError(len(all_tiles))
        for item in json.loads((RESULT / "inventory.json").read_bytes()):
            if tuple(item) != all_tiles[tuple(item[:3])]:
                raise ValueError(item)
        (RESULT / "world.json").write_text(
            json.dumps(sorted(all_tiles.values()), separators=(",", ":"))
        )
        print(len(all_tiles), sum(r[-1] for r in all_tiles.values()))


if __name__ == "__main__":
    asyncio.run(main())
