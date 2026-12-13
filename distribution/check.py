"""Validate all pack offsets locally and exercise the immutable public range endpoint."""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import urllib.error
import urllib.request

CACHE = Path(__file__).resolve().parents[1] / "data/cache/distribution"


def verify(data, path, url):
    _, _, size, digest = data
    if size == 0:
        return

    def request(method, status, **headers):
        req = urllib.request.Request(url + path, method=method, headers={
            "User-Agent": "FirelineAtlasQA/2.0", "Origin": "https://fireline-atlas.pages.dev", "Accept-Encoding": "identity", **headers})
        try:
            res = urllib.request.urlopen(req, timeout=60)
        except urllib.error.HTTPError as err:
            if err.code != status:
                raise RuntimeError((path, method, err.code, err.read(100))) from err
            res = err
        with res:
            assert res.status == status and res.headers["Access-Control-Allow-Origin"] == "*", path
            if status in (200, 206):
                assert res.headers["ETag"].strip('"') == digest and res.headers["Accept-Ranges"] == "bytes", path
                assert not res.headers.get("Content-Encoding"), path
                assert "content-range" in res.headers["Access-Control-Expose-Headers"].lower(), path
            if method == "HEAD":
                assert int(res.headers["Content-Length"]) == size, path
            if status == 206:
                assert res.headers["Content-Range"] == f"bytes {a}-{b}/{size}", path
            return res.read()

    request("HEAD", 200)
    a, b = size // 5, min(size - 1, size // 5 + 96)
    block = request("GET", 206, Range=f"bytes={a}-{b}", **{"If-Match": f'"{digest}"'})
    with (CACHE / "packs" / data[0]).open("rb") as f:
        f.seek(data[1] + a)
        assert f.read(b - a + 1) == block, path
    if size < 15_000_000:
        assert sha256(request("GET", 200)).hexdigest() == digest, path
    return path


def main(base):
    index = json.loads((CACHE / (base.rstrip("/").split("/")[-1] + ".json")).read_text())
    packed = defaultdict(list)
    samples = {}
    for path, record in index.items():
        packed[record[0]].append((path, record))
        group = tuple(path.split("/")[:2]), path.split(".")[-1]
        if group not in samples or record[2] > index[samples[group]][2]:
            samples[group] = path
    for key, items in packed.items():
        with (CACHE / "packs" / key).open("rb") as f:
            for path, (_, offset, size, digest) in sorted(items, key=lambda item: item[1][1]):
                assert f.tell() == offset and sha256(f.read(size)).hexdigest() == digest, path
            assert not f.read(1)
    print(f"{len(index)} offsets and digests, {len(packed)} objects", flush=True)
    with ThreadPoolExecutor(4) as pool:
        checked = list(pool.map(lambda path: verify(index[path], path, base), samples.values()))
    print(f"{len(checked)} remote families verified by type and collection", flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("base")
    main(p.parse_args().base)
