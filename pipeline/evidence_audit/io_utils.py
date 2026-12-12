"""Read-only asset loaders (with transparent gzip support) and deterministic output helpers."""

from __future__ import annotations

import gzip
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

GZIP_MAGIC = b"\x1f\x8b"


def resolve_asset(path: Path) -> Path | None:
    """Return path if it exists, else its .gz counterpart if present, else None."""
    if path.exists():
        return path
    gz = Path(str(path) + ".gz")
    if gz.exists():
        return gz
    return None


def read_bytes_maybe_gz(path: Path) -> tuple[bytes, Path, bool]:
    """Read raw bytes from path or path.gz, transparently decompressing gzip payloads.

    Returns (decompressed_bytes, resolved_path, was_gzipped).
    """
    resolved = resolve_asset(path)
    if resolved is None:
        raise FileNotFoundError(f"Asset not found (plain or .gz): {path}")
    raw = resolved.read_bytes()
    if raw.startswith(GZIP_MAGIC):
        return gzip.decompress(raw), resolved, True
    return raw, resolved, False


def load_json(path: Path) -> Any:
    """Load JSON from a plain or gzipped file (by magic bytes or .gz suffix)."""
    data, _, _ = read_bytes_maybe_gz(path)
    return json.loads(data.decode("utf-8"))


def load_binary_u32(path: Path) -> np.ndarray:
    """Load little-endian uint32 array from a plain or gzipped binary file."""
    data, _, _ = read_bytes_maybe_gz(path)
    if len(data) % 4 != 0:
        raise ValueError(f"Binary uint32 stream length {len(data)} is not a multiple of 4: {path}")
    return np.frombuffer(data, dtype="<u4").copy()


def verify_image_metadata(path: Path) -> tuple[str, tuple[int, int]]:
    """Verify image integrity read-only and return (mode, (width, height)) without full RGB decode."""
    with Image.open(path) as img:
        mode = img.mode
        size = img.size
        img.verify()
    return mode, size


def load_image_array(path: Path) -> tuple[np.ndarray, str, tuple[int, int]]:
    """Open an image read-only, verify integrity, and return (ndarray, mode, (w, h))."""
    with Image.open(path) as img:
        img.verify()
    with Image.open(path) as img:
        mode = img.mode
        size = img.size
        arr = np.asarray(img)
    return arr, mode, size


def sha256_file(path: Path) -> str:
    """Compute SHA-256 hex digest of a file without modifying it."""
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def parse_utc(value: str) -> datetime:
    """Parse an ISO-8601 UTC timestamp ending in 'Z' or '+00:00'."""
    if not isinstance(value, str) or not (value.endswith("Z") or value.endswith("+00:00")):
        raise ValueError(f"Timestamp is not explicit UTC: {value!r}")
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        raise ValueError(f"Naive timestamp: {value!r}")
    return dt.astimezone(timezone.utc)


def dump_json_deterministic(path: Path, payload: Any, *, indent: int | None = 2) -> None:
    """Write deterministic UTF-8 JSON without NaN/Infinity."""
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(
        payload,
        ensure_ascii=False,
        allow_nan=False,
        indent=indent,
        sort_keys=False,
    )
    path.write_text(text + "\n", encoding="utf-8")


def discover_context_dir(euro_dir: Path, lab_dir: Path, explicit: Path | None = None) -> Path | None:
    """Locate read-only context directory matching euro_dir/lab_dir if available."""
    if explicit is not None:
        return explicit if explicit.exists() else None
    candidates = [
        lab_dir.parent / "context",
        euro_dir.parent / "context",
    ]
    for cand in candidates:
        if cand.is_dir():
            return cand
    return None
