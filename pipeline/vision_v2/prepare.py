"""Verify the Fairdata subset C ZIP, pair by path and preserve acquisition site."""
import hashlib
import json
from pathlib import Path
import re
import zipfile

import cv2
import numpy as np

ROOT = Path("data/cache/v2")
WORK = ROOT / "_vision-work"
SITES = ("Evo", "Heinola", "Karkkila", "Ruokolahti")
DIM = (256, 144)


def site(name):
    match = re.fullmatch(r"(evo|heinola|karkkila|ruokolahti)_?DJI_\d+_frame\d+", name, re.I)
    if not match:
        raise ValueError(f"Unknown site: {name}")
    return SITES.index(match[1].capitalize())


def prepare():
    records = json.loads((WORK / "boreal.json").read_text())
    files = {f["pathname"].split("Subset-C/")[1]: f for f in records if "Subset-C/" in f["pathname"]}
    x, y, names, manual, hashes = [], [], [], [], set()
    with zipfile.ZipFile(WORK / "boreal-download") as archive:
        paths = {p[p.index(folder):]: p for p in archive.namelist()
                 for folder in ("images/", "manual_masks/", "sam_masks/") if folder in p}

        def decode(path, mode):
            blob = archive.read(paths[path])
            sha = hashlib.sha256(blob).hexdigest()
            assert "sha256:" + sha == files[path]["checksum"], path
            if mode == cv2.IMREAD_COLOR:
                assert sha not in hashes, path
                hashes.add(sha)
            return cv2.imdecode(np.frombuffer(blob, np.uint8), mode)

        for path in sorted(files):
            if not path.startswith("images/"):
                continue
            _, part, filename = path.split("/")
            name = Path(filename).stem
            is_test = part == "test"
            mask = f"{'manual' if is_test else 'sam'}_masks/{part}/{name}.png"
            if mask not in files and not is_test:
                continue  # no supervision, never an implicit negative
            image = decode(path, cv2.IMREAD_COLOR)
            label = decode(mask, cv2.IMREAD_GRAYSCALE)
            assert abs(image.shape[1]/image.shape[0] - label.shape[1]/label.shape[0]) < .02
            x.append(cv2.resize(image, DIM, interpolation=cv2.INTER_AREA)[:, :, ::-1])
            y.append(cv2.resize(label, DIM, interpolation=cv2.INTER_NEAREST) > 0)
            manual.append(is_test)
            names.append(name)
    sites = [site(name) for name in names]
    assert len(names) == len(set(names)) == 1417 and sum(manual) == 40
    np.savez_compressed(WORK / "smoke.npz", x=x, y=y, site=sites, manual=manual, names=names)
    print(len(x), "frames, mask fractions", np.percentile(np.mean(y, axis=(1, 2)), [0, 25, 50, 75, 100]))


if __name__ == "__main__":
    prepare()
