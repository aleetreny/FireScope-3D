"""Reading the produced dossier store needs only the standard library."""

import gzip
import hashlib
import json
from pathlib import Path

DEFAULT_STORE = Path("data/cache/v2/web")


def shard(key, year=None):
    if year is not None:
        if not key.isdecimal() or not 2002 <= year <= 2025:
            raise ValueError("GlobFire requires its numeric id and register year")
        return f"world/{year}/{int(key) // 256}.json.gz"
    if key.isdecimal():
        raise ValueError("Supply --year for a GlobFire id")
    return "records/" + hashlib.sha256(key.encode()).hexdigest()[:3] + ".json.gz"


def extract(key: str, year: int | None = None, store: Path = DEFAULT_STORE, verify: bool = False):
    name = shard(key, year)
    path = store / name
    if not path.exists():
        raise KeyError(key)
    packed = path.read_bytes()
    if verify:
        manifest = json.loads(gzip.decompress((store / "shards.json.gz").read_bytes()))
        if hashlib.sha256(packed).hexdigest() != manifest[name][2]:
            raise ValueError("shard digest mismatch")
    obj = json.loads(gzip.decompress(packed))[key]
    if obj["id"] != key:
        raise ValueError("dossier id mismatch")
    return obj
