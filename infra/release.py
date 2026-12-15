"""Deterministic staging, public verification and Pages size/route gates. No uploads."""

from __future__ import annotations

import argparse
import concurrent.futures
import gzip
import hashlib
import json
import re
import shutil
import threading
from pathlib import Path
from urllib.parse import urlsplit

from sdk.fireline_atlas import (
    MANIFEST,
    canonical,
    read_json,
    relative,
    sha,
    validate_manifest,
)

TREES = {"atlas", "incidents", "models", "media"}
REQUIRED = {
    "atlas/global-atlas/index.json",
    "atlas/lab/index.json",
    "incidents/index.json",
    "models/mobileclip_s0/LICENSE",
    "models/mobileclip_s0/onnx/text_model_quantized.onnx",
    "models/burned-lraspp-mnv3.onnx",
    "atlas/open/larouco.tif",
    "atlas/open/cases.pmtiles",
    "atlas/open/cases.parquet",
    "atlas/open/coverage.json",
    "atlas/open/credits/ATLAS_DATA.md",
}
MAX_BYTES = 50_000_000
ORIGIN = "https://fireline-atlas.pages.dev"
PIN = Path("infra/data-base.json")
FORMATS = {
    ".parquet": "geoparquet",
    ".pmtiles": "pmtiles",
    ".tif": "cog",
    ".tiff": "cog",
    ".json": "json",
    ".wasm": "wasm",
    **{
        ext: "media"
        for ext in (".png", ".jpg", ".mp4", ".webp", ".jpeg", ".webm", ".avif")
    },
}


def pin(path=PIN):
    if not path.is_file():
        raise ValueError(f"Missing verified edition pin at {path}. See infra/README.md")
    config = json.loads(path.read_bytes())
    url = config["base"]
    host = urlsplit(url)
    if (
        host.scheme != "https"
        or not host.hostname
        or host.username is not None
        or host.query
        or host.fragment
        or not re.fullmatch(
            r"https://[a-zA-Z0-9.-]+/(?:[a-zA-Z0-9_-]+/)*[a-f0-9]{64}/", url
        )
        or not re.fullmatch("[a-f0-9]{64}", config["manifestSha256"])
    ):
        raise ValueError(
            "Expected a public HTTPS digest directory and an independent manifest SHA-256"
        )
    return {"base": url, "manifestSha256": config["manifestSha256"]}


def files(root):
    for p in sorted(root.rglob("*")):
        if p.is_symlink() or not (p.is_file() or p.is_dir()):
            raise ValueError(f"Unsafe object: {p}")
        if p.is_file():
            path = relative(p.relative_to(root).as_posix())
            if any(
                part.startswith(".") for part in path.split("/")
            ) or p.suffix.lower() in {".key", ".pem", ".p12", ".env"}:
                raise ValueError(f"Private path: {path}")
            yield path, p


def remote(path):
    return path.split("/", 1)[0] in TREES


def entry(path, p):
    with p.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    fmt = FORMATS.get(p.suffix.lower(), "binary")
    return {
        "path": path,
        "url": path,
        "bytes": p.stat().st_size,
        "sha256": digest,
        "format": fmt,
        "range": fmt in {"geoparquet", "pmtiles", "cog"}
        or (
            path.startswith(("atlas/v2/dossier/", "atlas/v2/relief/"))
            and p.suffix == ".bin"
        )
        or p.suffix in {".mp4", ".webm", ".onnx", ".wasm"},
    }


def index(root):
    entries = [
        entry(path, p) for path, p in files(root) if remote(path) and path != MANIFEST
    ]
    for record in entries:
        if any(
            not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]*", part)
            for part in record["path"].split("/")
        ):
            raise ValueError(f"Gateway cannot serve {record['path']}")
    if missing := REQUIRED - {e["path"] for e in entries}:
        raise ValueError(f"Missing release files: {sorted(missing)}")
    blob = gzip.compress(
        canonical({"schema": "fireline/2", "assets": entries}), compresslevel=9, mtime=0
    )
    # gzip OS byte can vary by zlib platform on Python 3.11/3.12.
    blob = blob[:9] + b"\xff" + blob[10:]
    (root / MANIFEST).write_bytes(blob)
    return {
        "manifestSha256": sha(blob),
        "manifestBytes": len(blob),
        "objects": len(entries),
        "dataBytes": len(blob) + sum(e["bytes"] for e in entries),
    }


def copy_tree(root, destination, select):
    if root.resolve() in destination.resolve().parents or destination.exists():
        raise ValueError("Use a new staging directory outside the source")
    destination.mkdir(parents=True)
    for path, p in files(root):
        if select(path):
            dest = destination / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(p, dest)


def pack(root, out):
    from .formats import derive

    copy_tree(root, out, remote)
    derive(out)
    return index(out)


def shell(root, out, config=None):
    copy_tree(root, out, lambda path: not remote(path))
    if not (out / "index.html").is_file():
        raise ValueError("Missing entry page")
    if config:
        if not any(
            config["base"].encode() in p.read_bytes()
            for p in (out / "assets").rglob("*.js")
        ):
            raise ValueError("Data base missing in compiled client")
        (out / "data-base.json").write_bytes(canonical(config))
    size = sum(p.stat().st_size for _, p in files(out))
    if size >= MAX_BYTES:
        raise ValueError(f"Pages budget exceeded: {size}")
    return {"pagesBytes": size}


def equivalent(path, local, public):
    # Prebuild regenerates the incident packaging time and gzip headers vary by OS.
    if re.fullmatch(r"incidents/[^/]+/manifest.json", path):
        a, b = read_json(local), read_json(public)
        if "packaged" in a and "packaged" in b:
            del a["packaged"], b["packaged"]
            return a == b
    if all(b.startswith(b"\x1f\x8b") for b in (local, public)):
        return gzip.decompress(local) == gzip.decompress(public)
    return False


_local = threading.local()


def request(url, *, byte_range=None, size=None):
    import requests

    if not hasattr(_local, "session"):
        from urllib3.util.retry import Retry

        _local.session = requests.Session()
        _local.session.trust_env = False
        retry = Retry(
            total=3,
            backoff_factor=0.5,
            status_forcelist=[502, 503, 504],
            allowed_methods={"GET"},
        )
        _local.session.mount(
            "https://", requests.adapters.HTTPAdapter(max_retries=retry)
        )
    headers = {"Origin": ORIGIN, "Accept-Encoding": "identity"}
    if byte_range:
        headers["Range"] = f"bytes={byte_range[0]}-{byte_range[1]}"
    with _local.session.get(
        url, headers=headers, timeout=(10, 90), allow_redirects=False
    ) as r:
        h = r.headers
        if (
            r.status_code != (206 if byte_range else 200)
            or h.get("Access-Control-Allow-Origin") not in ("*", ORIGIN)
            or h.get("Content-Encoding", "identity") != "identity"
        ):
            raise ValueError(f"HTTP {r.status_code}, CORS or encoding: {url}")
        if byte_range:
            exposed = {
                k.strip().lower()
                for k in h.get("Access-Control-Expose-Headers", "").split(",")
            }
            if (
                h.get("Content-Range")
                != f"bytes {byte_range[0]}-{byte_range[1]}/{size}"
                or not exposed.intersection({"*", "content-range"})
            ):
                raise ValueError(f"Bad or inaccessible Content-Range: {url}")
        return r.content


def gate(root, config, fetch=request):
    base = config["base"]
    assets = validate_manifest(fetch(base + MANIFEST), config["manifestSha256"])
    local = {path: p for path, p in files(root) if remote(path) and path != MANIFEST}
    if missing := (set(local) | REQUIRED) - assets.keys():
        raise ValueError(f"Unpublished paths: {sorted(missing)[:10]}")

    def check(path):
        record = assets[path]
        if not remote(path):
            raise ValueError(path)
        data = fetch(base + path)
        if len(data) != record["bytes"] or sha(data) != record["sha256"]:
            raise ValueError(f"Corrupt object: {path}")
        if path in local:
            original = local[path].read_bytes()
            if data != original and not equivalent(path, original, data):
                raise ValueError(f"Stale object: {path}")
        if record["range"]:
            start = max(0, len(data) - 32)
            part = fetch(base + path, byte_range=(start, len(data) - 1), size=len(data))
            if part != data[start:]:
                raise ValueError(f"Invalid range: {path}")

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        # Keep the queue bounded so one bad object promptly halts network activity.
        paths = list(assets)
        for start in range(0, len(paths), 128):
            list(pool.map(check, paths[start : start + 128]))
            if start % 1024 == 0:
                print(
                    f"Verified {min(start + 128, len(paths))}/{len(assets)}", flush=True
                )
    return {"verified": len(assets), "release": base}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)
    for cmd in ("index", "pack", "shell", "gate", "base"):
        p = sub.add_parser(cmd)
        if cmd != "base":
            p.add_argument("dist", type=Path)
        if cmd in {"pack", "shell"}:
            p.add_argument("out", type=Path)
        if cmd in {"base", "gate", "shell"}:
            p.add_argument("--pin", type=Path, default=PIN)
    args = parser.parse_args()
    if args.cmd == "base":
        print(pin(args.pin)["base"])
        return
    if args.cmd == "pack":
        report = pack(args.dist, args.out)
    if args.cmd == "index":
        report = index(args.dist)
    if args.cmd == "gate":
        report = gate(args.dist, pin(args.pin))
    if args.cmd == "shell":
        report = shell(args.dist, args.out, pin(args.pin))
    print(json.dumps(report, sort_keys=True))


if __name__ == "__main__":
    main()
