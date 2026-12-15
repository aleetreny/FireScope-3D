"""Recount two published results from authenticated atlas inputs, without the UI."""
import argparse
import bisect
import gzip
import hashlib
import io
import json
import requests
from datetime import datetime
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
PIN = json.loads((ROOT / 'infra/data-base.json').read_text())


def check(actual, expected):
    if actual != expected:
        raise ValueError(f'Expected {expected}, got {actual}')


def reader(root):
    def read(path, digest):
        if root:
            raw = (root / path).read_bytes()
        else:
            res = requests.get(PIN['base'] + path, allow_redirects=False, timeout=90,
                               headers={'Accept-Encoding': 'identity', 'User-Agent': 'Fireline-Atlas/1.0'})
            res.raise_for_status()
            check(res.status_code, 200)
            raw = res.content
        check(hashlib.sha256(raw).hexdigest(), digest)
        return gzip.decompress(raw) if raw.startswith(b'\x1f\x8b') else raw

    manifest = json.loads(read('atlas/open/manifest.json.gz', PIN['manifestSha256']))
    hashes = {item['path']: item['sha256'] for item in manifest['assets']}

    def get(relative):
        path = 'atlas/' + relative
        data = read(path, hashes[path])
        return json.loads(data) if path.endswith('.json') else data
    return get


def compare(get):
    rings = get('euro-atlas/cases/pt-029.json')['steps'][-1]['rings']
    west, south, east, north = get('context/pt-029.json')['bbox']
    image = Image.open(io.BytesIO(get('lab/pt-029/dnbr.png')))
    check((image.mode, image.size), ('L', (512, 512)))
    # Even-odd scanline at each row of cell centres, retaining interior holes.
    edges = [(p, q) for ring in rings for p, q in zip(ring, ring[1:] + ring[:1])]
    valid = total = 0
    for j in range(512):
        y = north - (j + .5) * (north - south) / 512
        crossings = sorted(x1 + (y - y1) * (x2 - x1) / (y2 - y1)
                           for (x1, y1), (x2, y2) in edges if (y1 > y) != (y2 > y))
        for i in range(512):
            x = west + (i + .5) * (east - west) / 512
            if bisect.bisect_right(crossings, x) % 2:
                total += 1
                valid += int(image.getpixel((i, j)) > 0)
    check((valid, total), (15307, 35535))
    spec = get('lab/pt-029/spectral.json')
    check((spec['validPixels'], spec['mappedPixels']), (valid, total))
    print(f'pt-029 | comparable cells {valid}/{total} = {valid/total:.2%}')


def clocks(get):
    cutoff = datetime.fromisoformat('2025-08-26T22:30:00+00:00').timestamp()

    def received(row):
        return datetime.fromisoformat(row['delivered'].removesuffix('Z') + '+00:00').timestamp()

    steps = get('context/ourense-maps.json')['steps']
    available = [s for s in steps if received(s) <= cutoff]
    check(len(available), 4)
    latest = max(available, key=received)
    check((latest['source'], latest['ha']), ('EMSR837_AOI01_DEL_MONIT07_v1', 37840.5))
    areas = get('v2/two-clocks/index.json')['areas']
    products = next(a['products'] for a in areas if a['id'] == 'EMSR837-AOI01')
    full = max((s for s in products if received(s) <= cutoff), key=received)
    check((full['product'], full['burned']), (latest['source'], 38367))
    print(f"{full['product']} | regional {latest['ha']} ha | full AOI {full['burned']*120**2/10000:.2f} ha")


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, help='local copy of the edition containing atlas/')
    get = reader(parser.parse_args().root)
    compare(get)
    clocks(get)
