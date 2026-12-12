"""Read the version's vector files from official ZIPs, checking each member's CRC."""

import re
import subprocess
import threading
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from io import RawIOBase

from .common import CACHE, RAW, digest, dump, read

LOCK = threading.Lock()
last = 0
LAYERS = ["areaOfInterestA", "imageFootprintA", "observedEventA", "notAnalysedA"]


class RemoteZip(RawIOBase):
    def __init__(self, url):
        global last
        if not url.startswith("https://rapidmapping.emergency.copernicus.eu/backend/"):
            raise ValueError("unsupported asset host")
        with LOCK:
            time.sleep(max(0, last + 0.82 - time.monotonic()))
            last = time.monotonic()
        r = subprocess.run(
            [
                "curl",
                "-fsSL",
                "--retry",
                "3",
                "-m",
                "60",
                "--range",
                "-82000",
                "-D",
                "-",
                "-w",
                "%{url_effective}",
                url,
            ],
            capture_output=True,
            check=True,
        ).stdout
        parts = re.search(rb"(?i)content-range: bytes (\d+)-(\d+)/(\d+)", r)
        if not parts:
            raise ValueError("HTTP range unsupported")
        self.offset, _, self.size = map(int, parts.groups())
        start = r.index(b"\r\n\r\n", parts.end()) + 4
        self.tail = r[start : start + self.size - self.offset]
        self.url = r[start + len(self.tail) :].decode()
        if not self.url.startswith("https://"):
            raise ValueError("insecure redirection")
        self.pos = 0
        self.chunk = b""
        self.begin = -1

    def seek(self, pos, whence=0):
        self.pos = (0, self.pos, self.size)[whence] + pos
        if self.pos < 0:
            raise OSError("before file")
        return self.pos

    def tell(self):
        return self.pos

    def seekable(self):
        return True

    def read(self, n=-1):
        lo = self.pos
        end = self.size if n < 0 else min(self.size, lo + n)
        if lo >= end:
            return b""
        if lo >= self.offset:
            buf = self.tail[lo - self.offset : end - self.offset]
        else:
            if self.begin > lo or self.begin + len(self.chunk) < end:
                stop = min(self.size, max(end, lo + 32768))
                cmd = [
                    "curl",
                    "-fsSL",
                    "--retry",
                    "2",
                    "-m",
                    "80",
                    "--range",
                    f"{lo}-{stop - 1}",
                    self.url,
                ]
                resp = subprocess.run(cmd, capture_output=True)
                if resp.returncode or len(resp.stdout) != stop - lo:
                    raise OSError(f"partial read at {lo}")
                self.chunk = resp.stdout
                self.begin = lo
            buf = self.chunk[lo - self.begin : end - self.begin]
        self.pos = end
        return buf


def collect(record):
    folder = RAW / "vectors" / record["id"]
    if (folder / "manifest.json").exists():
        return
    folder.mkdir(parents=True, exist_ok=True)
    try:
        with zipfile.ZipFile(RemoteZip(record["source"])) as z:
            files = {}
            for name in LAYERS:
                members = [
                    m
                    for m in z.infolist()
                    if re.search(r"_" + name + r"_v\d+\.json$", m.filename, re.I)
                ]
                if not members:
                    continue
                if len(members) != 1:
                    raise ValueError("ambiguous vector layer")
                m = members[0]
                if not m.filename.lower().endswith(f"_v{record['version']}.json"):
                    raise ValueError("inconsistent product version")
                file = folder / (name + ".json")
                file.write_bytes(z.read(m))
                if read(file).get("type") != "FeatureCollection":
                    raise ValueError("unexpected file structure")
                files[name] = dict(member=m.filename, crc=m.CRC, sha256=digest(file))
            dump(folder / "manifest.json", dict(id=record["id"], source=record["source"], files=files))
            print(record["id"], len(files), flush=True)
    except Exception as exc:
        print("excluded", record["id"], type(exc).__name__, str(exc).split("?")[0][:130], flush=True)


def main():
    inventory = read(CACHE / "inventory.json")
    ids = {p[k] for p in inventory["pairs"] for k in ("origin", "target")}
    work = [
        r
        for r in inventory["records"]
        if r["source"] and r["version"] and r["acquiredEnd"] and r["delivered"]
    ]
    work.sort(key=lambda r: (r["id"] not in ids, bool(r["excluded"]), r["id"]))
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(collect, work))


if __name__ == "__main__":
    main()
