"""Check original HDFs on UMD for missing Azure copies, keeping both inventories."""

import argparse
import asyncio
import json
import os
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from zipfile import ZipFile

import asyncssh

from .full_hdf import verify
from .native import BASE, RESULT
from .umd import SERVER

FALLBACK = RESULT / "world-umd"
LOCAL = BASE / "hdf"


def check_file(task):
    name = task[0]
    file = LOCAL / name
    out = FALLBACK / (name + ".json")
    # Use the existing complete file as the PyHDF input.
    data = file.read_bytes()
    result = verify(data, task, file.with_suffix(".checking"))
    file.with_suffix(".checking").unlink()
    out.with_suffix(".part").write_text(json.dumps(result, separators=(",", ":")))
    out.with_suffix(".part").replace(out)


def needed(preload):
    for y, m, t, remote, size in json.loads((RESULT / "world.json").read_bytes()):
        name = Path(remote).name
        out = FALLBACK / (name + ".json")
        pc = RESULT / "world" / out.name
        if out.exists():
            continue
        if pc.exists():
            if "unavailable" not in json.loads(pc.read_bytes()):
                continue
        elif not preload or not (
            (y == 2005 and t == "h01v08")
            or (y == 2023 and m == 9)
            or (y == 2024 and m in (7, 11))
            or (y == 2025 and m in (5, 7, 8, 9, 10))
        ):
            continue
        yield remote, name, size


async def main(preload, tail=False):
    FALLBACK.mkdir(parents=True, exist_ok=True)
    LOCAL.mkdir(parents=True, exist_ok=True)
    with ZipFile(RESULT / "native-sources.zip") as z:
        refs = {v["remote"]: v for v in json.loads(z.read("prefixes.json"))}
    queue = asyncio.Queue()
    for task in needed(preload):
        if tail and task[1][9:16] not in {"2025244", "2025274"}:
            continue
        queue.put_nowait(task)
    print("UMD verification", queue.qsize(), flush=True)
    if queue.empty():
        return
    loop = asyncio.get_running_loop()
    failed = []
    with ProcessPoolExecutor(3) as pool:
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

            async def worker():
                while not queue.empty():
                    remote, name, size = queue.get_nowait()
                    if (FALLBACK / (name + ".json")).exists():
                        continue
                    p = LOCAL / name
                    if not p.exists() or p.stat().st_size != size:
                        try:
                            await asyncio.wait_for(
                                c.get(
                                    remote,
                                    str(p.with_suffix(".part")),
                                    block_size=65536,
                                    max_requests=12,
                                ),
                                180,
                            )
                        except (TimeoutError, asyncssh.SFTPError) as e:
                            print(name, type(e).__name__, flush=True)
                            failed.append(name)
                            continue
                        p.with_suffix(".part").replace(p)
                    v = refs.get(remote, {})
                    await loop.run_in_executor(
                        pool, check_file, (name, size, v.get("bytes"), v.get("sha256"))
                    )
                    if queue.qsize() % 100 == 0:
                        print("remaining", queue.qsize(), flush=True)

            await asyncio.gather(*(worker() for _ in range(8)))
    if failed:
        raise ValueError(f"{len(failed)} unavailable on UMD")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--preload",
        action="store_true",
        help="Include previously identified gaps in the STAC inventory",
    )
    parser.add_argument("--tail", action="store_true", help="Only the two final outage months")
    args = parser.parse_args()
    asyncio.run(main(args.preload, args.tail))
