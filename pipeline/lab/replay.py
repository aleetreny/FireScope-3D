"""Refit the programme from the immutable public release, isolating each issue."""

import argparse
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile

import numpy as np
from threadpoolctl import threadpool_limits

from . import evaluate, models
from .common import CACHE, ROOT, digest, read, request, stamp

URL = "https://github.com/aleetreny/fireline-atlas/releases/download/atlas-lab-v2/evidence.zip"


def published_archive():
    checksum = ROOT / "docs/lab/SHA256SUMS"
    expected = next(
        line.split()[0] for line in checksum.read_text().splitlines() if line.endswith("  evidence.zip")
    )
    path = request(URL, CACHE / "evidence.zip", 180)
    if digest(path) != expected:
        raise ValueError("Published evidence checksum failed")
    return path


def regenerate(records, origin, prior, fitted, source):
    def as_of(oid, rid):
        candidate = records[rid]
        if (
            oid != rid
            or candidate["group"] != origin["group"]
            or stamp(candidate["delivered"]) > stamp(origin["delivered"])
        ):
            raise ValueError("Out-of-scope grid access " + rid)
        return source(oid, rid)

    with patch.object(models, "grid", as_of):
        return models.issue_forecast(origin, prior, fitted)


def check(archive, strict):
    with TemporaryDirectory(dir=CACHE) as temp, ExitStack() as context, threadpool_limits(limits=1):
        root = Path(temp)
        with ZipFile(archive) as bundle:
            bundle.extractall(root)
        for module in (models, evaluate):
            context.enter_context(patch.object(module, "GRID", root / "evidence"))
            context.enter_context(patch.object(module, "PRED", root / "issued"))
        frozen = models.PRED / "manifest.json"
        if digest(frozen) != digest(ROOT / "docs/lab/issued.json"):
            raise ValueError("Issued rows differ from the preregistered file")
        rows = read(frozen)
        inv = read(models.GRID / "inventory.json")
        n = exact = 0
        for hours in (12, 24):
            records, pairs = models.partition(inv, hours)
            fitted, training = models.training(pairs, records)
            expected = [p for p in rows if p["horizon"] == hours]
            assert training == [p for p in expected if p["split"] == "train"]
            remaining = [p for p in pairs if p["split"] != "train"]
            for scheduled, p in zip(
                remaining, [p for p in expected if p["split"] != "train"], strict=True
            ):
                assert all(scheduled[k] == p[k] for k in scheduled)
                arrays = regenerate(
                    records, records[p["origin"]], records.get(p["prior"]), fitted, models.grid
                )
                assert arrays is not None and p["status"] == "issued"
                with np.load(models.PRED / p["file"]) as ref:
                    if models.fingerprint(ref) != p["sha256"]:
                        raise ValueError("Published probability file changed")
                    if models.fingerprint(arrays) == p["sha256"]:
                        exact += 1
                    elif strict:
                        raise ValueError("Different bytes for " + p["file"])
                    else:
                        # CPU and numerical libraries can differ by a float32 ULP.
                        assert set(arrays) == set(ref)
                        for key, values in arrays.items():
                            if key in ("domain", "distance"):
                                np.testing.assert_array_equal(values, ref[key])
                            else:
                                np.testing.assert_allclose(values, ref[key], rtol=0, atol=1e-6)
                n += 1
        assert n == 88
        print(f"{n} time-isolated replays, {exact} bitwise identical")
        scored = [evaluate.evaluate(p) for p in rows]
        for h in (12, 24):
            result = evaluate.summary(scored, h)
            print(
                h,
                "h",
                result["testPairs"],
                "verification pairs",
                result["testActivations"],
                "activations",
            )
            for k, v in result["scores"].items():
                print(k, "Brier", round(v["brier"], 6))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--strict", action="store_true", help="Require a byte-exact refit on this CPU")
    check(published_archive(), parser.parse_args().strict)
