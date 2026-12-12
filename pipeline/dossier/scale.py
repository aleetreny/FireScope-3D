"""Run only on public, compressed annual files. No volume, token or deployment."""

import argparse
import json
import time
from pathlib import Path

import modal

from .world import aggregate, inputs

app = modal.App("fireline-dossier-v2")
image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("numpy==2.2.6")
    .add_local_dir(
        Path(__file__).parent, remote_path="/root/pipeline/dossier", ignore=["**/__pycache__/**"]
    )
)


@app.function(image=image, cpu=1, memory=2048, max_containers=6, timeout=600)
def summarize(item):
    year, payload = item
    then = time.monotonic()
    data = aggregate(year, payload)
    elapsed = time.monotonic() - then
    return year, data, elapsed


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    atlas = args.root / "frontend/public/atlas"
    folder = Path("data/cache/v2/world")
    folder.mkdir(exist_ok=True, parents=True)
    years = [y for y in range(2002, 2026) if not (folder / f"{y}.npz").exists()]
    if not years:
        return
    with modal.enable_output(), app.run():
        jobs = ((y, [p.read_bytes() for p in inputs(atlas, y)]) for y in years)
        for y, data, s in summarize.map(jobs, order_outputs=False):
            temp = folder / f"{y}.part"
            temp.write_bytes(data)
            temp.replace(folder / f"{y}.npz")
            with (folder / "compute.jsonl").open("a") as f:
                print(
                    json.dumps(
                        {
                            "year": y,
                            "seconds": s,
                            "requestedCPU": 1,
                            "requestedMiB": 2048,
                            "estimatedUSD": s * (0.0000131 + 2 * 0.00000222),
                        }
                    ),
                    file=f,
                )
            print(y, len(data), s, flush=True)


if __name__ == "__main__":
    main()
