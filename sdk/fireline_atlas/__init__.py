"""Small, dependency-free reader for Fireline Atlas v2."""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
import tempfile
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

MANIFEST = "atlas/open/manifest.json.gz"


def canonical(data):
    return json.dumps(
        data, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    ).encode()


def read_json(blob):
    return json.loads(gzip.decompress(blob) if blob.startswith(b"\x1f\x8b") else blob)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def relative(path):
    if not re.fullmatch(r"[a-zA-Z0-9_+./-]+", path) or any(
        p in ("", ".", "..") for p in path.split("/")
    ):
        raise ValueError(f"Invalid path: {path!r}")
    return path


def verify(data, digest):
    if sha(data) != digest:
        raise ValueError(f"SHA-256 mismatch, expected {digest}")
    return data


def validate_manifest(blob, digest):
    manifest = read_json(verify(blob, digest))
    if manifest["schema"] != "fireline/2":
        raise ValueError("Unexpected release schema")
    assets = {}
    for entry in manifest["assets"]:
        path = relative(entry["path"])
        if (
            path in assets
            or path != entry["url"]
            or not re.fullmatch("[a-f0-9]{64}", entry["sha256"])
            or not isinstance(entry["bytes"], int)
            or entry["bytes"] < 0
        ):
            raise ValueError(f"Invalid manifest entry {path}")
        assets[path] = entry
    if not assets:
        raise ValueError("Empty manifest")
    return assets


class Atlas:
    """A local directory or immutable HTTPS directory and independently pinned manifest digest."""

    def __init__(self, base: str | Path, manifest_sha256: str):
        if isinstance(base, Path):
            self.base = base
        else:
            parts = urlsplit(base)
            if (
                not parts.hostname
                or parts.scheme != "https"
                or parts.username is not None
                or parts.query
                or parts.fragment
            ):
                raise ValueError("Expected a public HTTPS directory or pathlib.Path")
            self.base = base.rstrip("/") + "/"
        self.assets = validate_manifest(self._read(MANIFEST), manifest_sha256)

    @classmethod
    def from_pin(cls, pin):
        return cls(pin["base"], pin["manifestSha256"])

    def _read(self, path):
        if isinstance(self.base, Path):
            return (self.base / path).read_bytes()
        url = self.base + path
        request = urllib.request.Request(url, headers={"User-Agent": "FirelineAtlas/2"})
        with urllib.request.urlopen(request, timeout=90) as r:
            if (
                r.url != url
                or r.status != 200
                or r.headers.get("Content-Encoding", "identity") != "identity"
            ):
                raise ValueError(
                    "Expected original bytes directly from the pinned host"
                )
            return r.read()

    def get(self, path: str) -> bytes:
        entry = self.assets[path]
        data = verify(self._read(path), entry["sha256"])
        if len(data) != entry["bytes"]:
            raise ValueError("Size mismatch")
        return data

    def json(self, path: str):
        return read_json(self.get(path))

    def coverage(self):
        return self.json("atlas/open/coverage.json")

    def _part(self, path: str, offset: int, size: int, digest: str):
        total = self.assets[path]["bytes"]
        if not (0 < size <= total and 0 <= offset <= total - size):
            raise ValueError("Invalid byte range")
        if isinstance(self.base, Path):
            with (self.base / path).open("rb") as src:
                src.seek(offset)
                blob = src.read(size)
        else:
            url = self.base + path
            interval = f"{offset}-{offset + size - 1}"
            request = urllib.request.Request(
                url,
                headers={
                    "Range": f"bytes={interval}",
                    "User-Agent": "FirelineAtlas/2",
                    "Accept-Encoding": "identity",
                },
            )
            with urllib.request.urlopen(request, timeout=90) as r:
                if (
                    r.url != url
                    or r.status != 206
                    or r.headers.get("Content-Range") != f"bytes {interval}/{total}"
                    or r.headers.get("Content-Encoding", "identity") != "identity"
                ):
                    raise ValueError("Unexpected range response")
                blob = r.read(size + 1)
        if len(blob) != size:
            raise ValueError("Truncated or oversized range")
        return verify(blob, digest)

    def dossier(self, record_id: str | int, year: int | None = None):
        """Return a verified source dossier. Numeric GlobFire IDs require a year."""
        key = str(record_id)
        if re.fullmatch("[0-9]+", key):
            if not re.fullmatch("20[0-9]{2}", str(year)):
                raise ValueError("Supply the GlobFire year")
            group, member = str(year), str(int(key) // 256)
        else:
            group, member = "records", sha(key.encode("utf-8"))[:3]
        base = "atlas/v2/dossier/" + group
        directory = self.json(base + ".json.gz")
        row = read_json(self._part(base + ".bin", *directory[member]))[key]
        if (
            row["schema"] != "fireline/2"
            or row["id"] not in (key, re.sub("^es-effis-", "effis-", key))
            or len(row["sections"]) != 14
        ):
            raise ValueError("Unexpected dossier")
        return row

    def cases(self, collection=None, country=None):
        import pyarrow as pa
        import pyarrow.parquet as pq

        filters = [
            (k, "=", v)
            for k, v in (("collection", collection), ("country", country))
            if v is not None
        ]
        return pq.read_table(
            pa.BufferReader(self.get("atlas/open/cases.parquet")),
            filters=filters or None,
        )

    def download(self, path: str, destination: Path):
        data = self.get(path)
        destination = Path(destination)
        destination.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as f:
            tmp = Path(f.name)
            try:
                f.write(data)
                f.close()
                os.replace(tmp, destination)
            finally:
                tmp.unlink(missing_ok=True)
        return destination

    def tile(self, z: int, x: int, y: int):
        from pmtiles.reader import MemorySource, Reader

        tile = Reader(MemorySource(self.get("atlas/open/cases.pmtiles"))).get(z, x, y)
        return gzip.decompress(tile) if tile else None

    def arrival(self, lon: float, lat: float):
        from rasterio.io import MemoryFile

        with MemoryFile(self.get("atlas/open/larouco.tif")) as mem, mem.open() as ds:
            row, col = ds.index(lon, lat)
            if not (0 <= row < ds.height and 0 <= col < ds.width):
                raise ValueError("Outside Larouco raster")
            value = int(next(ds.sample([(lon, lat)]))[0])
            return {
                "minutes": None if value == ds.nodata else value,
                "origin": ds.tags()["origin_utc"],
            }
