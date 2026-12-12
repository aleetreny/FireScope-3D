"""Optional HTTPS mirror for the same native files from Microsoft's Planetary Computer.

The public access signature is acquired in memory and never persisted. Missing
blobs are left for the science-team source. Require identical product granule
name, processing timestamp and byte size before accepting a range.
"""

import http.client
import json
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from threading import local

from .native import RESULT, path, segments

HOST = "modiseuwest.blob.core.windows.net"
TOKEN = "https://planetarycomputer.microsoft.com/api/sas/v1/token/modiseuwest/modis-061"
state = local()


def mirror(entry, token):
    y, m, t, remote, size = entry
    dest = path(y, m, t)
    meta = dest.with_suffix(".json")
    if meta.exists() and dest.exists():
        return "cached"
    name = Path(remote).name
    endpoint = f"/modis-061/MCD64A1/{t[1:3]}/{t[4:6]}/{name[9:16]}/{name}"
    for attempt in range(3):
        try:
            if not getattr(state, "conn", None):
                state.conn = http.client.HTTPSConnection(HOST, timeout=35)
            conn = state.conn
            buf = b""
            need = min(size, 245760)
            while len(buf) < need:
                if need > size:
                    raise ValueError("impossible extent")
                end = min(size, max(need, len(buf) + 131072)) - 1
                conn.request(
                    "GET", endpoint + "?" + token, headers={"Range": f"bytes={len(buf)}-{end}"}
                )
                r = conn.getresponse()
                data = r.read()
                if r.status == 404:
                    return "unavailable"
                if r.status != 206:
                    raise ValueError(r.status)
                if (
                    r.getheader("Content-Range") != f"bytes {len(buf)}-{end}/{size}"
                    or len(buf) + len(data) != end + 1
                ):
                    return "range_mismatch"
                buf += data
                need, parts = segments(buf)
            if not parts:
                raise ValueError("empty")
            buf = buf[:need]
            dest.parent.mkdir(exist_ok=True, parents=True)
            tmp = dest.with_suffix(".download")
            tmp.write_bytes(buf)
            tmp.replace(dest)
            temp = meta.with_suffix(".meta")
            temp.write_text(
                json.dumps(
                    dict(
                        remote=remote,
                        mirror="https://" + HOST + endpoint,
                        size=size,
                        bytes=len(buf),
                        sha256=sha256(buf).hexdigest(),
                    ),
                    separators=(",", ":"),
                )
            )
            temp.replace(meta)
            return "mirrored"
        except Exception as exc:
            if getattr(state, "conn", None):
                state.conn.close()
                state.conn = None
            if attempt == 2:
                return type(exc).__name__
            time.sleep(2**attempt)


def main():
    from collections import Counter

    with urllib.request.urlopen(TOKEN, timeout=25) as f:
        token = json.load(f)["token"]
    inventory = json.loads((RESULT / "inventory.json").read_bytes())
    jobs = [v for v in inventory if not path(*v[:3]).with_suffix(".json").exists()]
    # Start with the oldest missing month then meet the primary downloader in the middle.
    jobs.sort(key=lambda v: (v[:2] != [2002, 1], abs(v[0] - 2011), v[1]))
    counts = Counter()
    with ThreadPoolExecutor(max_workers=10) as pool:
        for i, status in enumerate(pool.map(lambda r: mirror(r, token), jobs)):
            counts[status] += 1
            if i in [9, 82] or i % 500 == 499:
                print(i + 1, counts, flush=True)
    print("Finished", counts)


if __name__ == "__main__":
    main()
