"""modal run pipeline/prediction_lab/cloud.py. Send training masks only."""

import hashlib
import json
import time
from pathlib import Path

import modal

folder = Path("data/cache/v2/lab")
app = modal.App("fireline-forecast-v2")
source = Path(__file__).with_name("models.py")
base = modal.Image.debian_slim(python_version="3.12").pip_install("numpy==2.2.6")
cpu = base.pip_install("scikit-learn==1.6.1", "scipy==1.15.3")
gpu = base.pip_install(
    "torch==2.8.0",
    index_url="https://download.pytorch.org/whl/cu128",
    extra_index_url="https://pypi.org/simple",
)


@app.function(
    image=cpu.add_local_file(source, "/root/models.py"),
    cpu=4,
    memory=16384,
    timeout=3600,
)
def trees(blobs):
    t = time.monotonic()
    from models import fit_cpu

    raw, report = fit_cpu(blobs)
    return raw, dict(report, seconds=time.monotonic() - t)


@app.function(
    image=gpu.add_local_file(source, "/root/models.py"),
    gpu="L4",
    cpu=2,
    memory=8192,
    timeout=3600,
)
def neural(blobs):
    t = time.monotonic()
    from models import fit_gpu

    raw, report = fit_gpu(blobs)
    return raw, dict(report, seconds=time.monotonic() - t)


@app.local_entrypoint()
def main():
    manifest = json.loads((folder / "inputs.json").read_bytes())
    train = [r for r in manifest["years"] if r["split"] == "train"]
    if [r["year"] for r in train] != list(range(2002, 2016)):
        raise ValueError("Unexpected training period")
    blobs = [(folder / f"{r['year']}.npz").read_bytes() for r in train]
    for raw, r in zip(blobs, train):
        if hashlib.sha256(raw).hexdigest() != r["sha256"]:
            raise ValueError(r)
    jobs = [
        (trees.spawn(blobs), "tables.npz", 4, 16, 0),
        (neural.spawn(blobs), "cnn.pt", 2, 8, 0.000206),
    ]
    for call, file, cores, gib, gpu_rate in jobs:
        raw, report = call.get()
        report.update(
            call=call.object_id,
            modelSHA256=hashlib.sha256(raw).hexdigest(),
            sourceSHA256=hashlib.sha256(source.read_bytes()).hexdigest(),
            inputs=[r["sha256"] for r in train],
            estimatedComputeUSD=report["seconds"]
            * (gpu_rate + cores * 0.0000131 + gib * 0.00000222),
        )
        (folder / file).write_bytes(raw)
        (folder / (file + ".json")).write_text(json.dumps(report, indent=2))
        print(file, report["seconds"], report["estimatedComputeUSD"])
