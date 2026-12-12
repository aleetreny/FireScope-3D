"""Pack only public Atlas files. Publish verified, content-addressed objects to private R2."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path

BUCKET = "fireline-atlas-public-v2"
SEGMENT = 64 * 1024 * 1024
ROOTS = ("atlas", "incidents", "models", "media")
CACHE = Path(__file__).resolve().parents[1] / "data/cache/distribution"


def digest(path):
    h = sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(2**20), b""):
            h.update(chunk)
    return h.hexdigest()


def encode(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()


def pack(root: Path, cache: Path = CACHE):
    """Bound peak memory and keep existing pack hashes stable when new collections arrive."""
    packs = cache / "packs"
    packs.mkdir(exist_ok=True, parents=True)
    groups = defaultdict(list)
    for folder in ROOTS:
        for path in sorted((root / folder).rglob("*")):
            if path.is_symlink():
                raise ValueError(f"Unexpected symlink {path}")
            if not path.is_file():
                continue
            name = path.relative_to(root).as_posix()
            if not re.fullmatch(
                r"(?:[A-Za-z0-9_][A-Za-z0-9_.-]*/)*[A-Za-z0-9_][A-Za-z0-9_.-]*", name
            ):
                raise ValueError(f"Unexpected public path {name}")
            if path.stat().st_size > 480 * 1024**2:
                raise ValueError(f"Split {name} before publishing")
            groups[
                tuple(name.split("/")[: 3 if name.startswith("atlas/v2/") else 2])
            ].append((name, path))
    if not groups:
        raise ValueError("No assets")
    index = {}
    for files in groups.values():
        while files:
            part = packs / ".building"
            members = {}
            with part.open("wb") as w:
                while files:
                    name, path = files[-1]
                    size = path.stat().st_size
                    if members and w.tell() + size > SEGMENT:
                        break
                    files.pop()
                    h = sha256()
                    offset = w.tell()
                    with path.open("rb") as f:
                        for chunk in iter(lambda: f.read(2**20), b""):
                            w.write(chunk)
                            h.update(chunk)
                    if w.tell() - offset != size:
                        raise ValueError(f"Size changed for {name}")
                    members[name] = [offset, size, h.hexdigest()]
            key = digest(part)
            part.replace(packs / key)
            for name, record in members.items():
                index[name] = [key, *record]
    version = sha256(encode(index)).hexdigest()
    directory = cache / "editions" / version
    directory.mkdir(exist_ok=True, parents=True)
    shards = defaultdict(dict)
    for name, record in index.items():
        shards[sha256(name.encode()).hexdigest()[0]][name] = record
    for shard, records in shards.items():
        (directory / shard).write_bytes(encode(records))
    (cache / f"{version}.json").write_bytes(encode(index))
    print(
        version,
        len(index),
        "assets,",
        sum(r[2] for r in index.values()),
        "bytes",
        flush=True,
    )
    return version


def transfer(key):
    """Only skip objects whose bytes were previously verified by a remote round trip."""
    path = CACHE / key
    local = digest(path)
    if key.startswith("packs/") and path.name != local:
        raise ValueError(f"Modified pack {key}")
    marker = CACHE / "verified" / key
    if marker.exists() and marker.read_text() == local:
        return
    marker.parent.mkdir(parents=True, exist_ok=True)
    check = marker.with_suffix(".part")
    command = [os.environ.get("WRANGLER", "wrangler"), "r2", "object"]
    remote = f"{BUCKET}/{key}"
    for attempt in range(4):
        try:
            for verb, filename in (("put", path), ("get", check)):
                result = subprocess.run(
                    [*command, verb, remote, "--remote", "--file", str(filename)],
                    cwd=Path(__file__).parent,
                    capture_output=True,
                    check=False,
                    timeout=300,
                )
                if result.returncode:
                    raise RuntimeError(
                        (result.stderr + result.stdout)[-550:].decode(errors="replace")
                    )
            if digest(check) != local:
                raise ValueError(f"Remote digest differs for {key}")
            marker.write_text(local)
            print("verified", key, path.stat().st_size, flush=True)
            return
        except (RuntimeError, subprocess.TimeoutExpired):
            if attempt == 3:
                raise
            time.sleep(2**attempt)
        finally:
            check.unlink(missing_ok=True)


def publish(version):
    if not re.fullmatch("[0-9a-f]{64}", version):
        raise ValueError("Bad edition")
    index = json.loads((CACHE / f"{version}.json").read_bytes())
    if sha256(encode(index)).hexdigest() != version:
        raise ValueError("Index digest")
    shards = defaultdict(dict)
    for name, record in index.items():
        shards[sha256(name.encode()).hexdigest()[0]][name] = record
    for shard, records in shards.items():
        if (CACHE / "editions" / version / shard).read_bytes() != encode(records):
            raise ValueError("Shard digest")
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(transfer, sorted({"packs/" + r[0] for r in index.values()})))
        list(pool.map(transfer, [f"editions/{version}/{s}" for s in sorted(shards)]))
    print("Published", version)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="mode", required=True)
    sub.add_parser("pack").add_argument("root", type=Path)
    sub.add_parser("publish").add_argument("version")
    args = parser.parse_args()
    if args.mode == "pack":
        pack(args.root)
    else:
        publish(args.version)
