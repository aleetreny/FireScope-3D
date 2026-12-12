"""Run via modal run pipeline/chronicle/modal_world.py. No deployments or persistent volumes."""

import json
from pathlib import Path

import modal

here = Path(__file__).resolve().parent
image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("pyhdf==0.11.7", "numpy==2.3.5", "requests==2.32.5")
    .add_local_file(here / "full_hdf.py", "/root/full_hdf.py")
    .add_local_file(here / "hdf_layout.py", "/root/hdf_layout.py")
)
app = modal.App("fireline-modis-verification", tags={"project": "fireline-atlas"})


@app.function(
    image=image, region="eu-west", max_containers=16, cpu=1, memory=1024, timeout=900, retries=1
)
def batch(items):
    import time

    import requests
    from full_hdf import verify

    start = time.monotonic()
    out = []
    with requests.Session() as s:
        auth = s.get(
            "https://planetarycomputer.microsoft.com/api/sas/v1/token/modiseuwest/modis-061", timeout=35
        )
        auth.raise_for_status()
        sig = auth.json()["token"]
        for row in items:
            name = row[0]
            tile = name.split(".")[2]
            url = f"https://modiseuwest.blob.core.windows.net/modis-061/MCD64A1/{tile[1:3]}/{tile[4:6]}/{name[9:16]}/{name}"
            for attempt in range(3):
                try:
                    res = s.get(url + "?" + sig, timeout=40)
                    if res.status_code == 200:
                        out.append(verify(res.content, row, "/tmp/current.hdf"))
                        break
                    status = res.status_code
                    if status == 404:
                        break
                except requests.RequestException:
                    status = "network"
                time.sleep(2**attempt)
            if len(out) == 0 or out[-1]["name"] != name:
                out.append(dict(name=name, unavailable=status))
    return out, round(time.monotonic() - start, 4)


@app.local_entrypoint()
def main(limit: int = 0):
    base = here.parents[1] / "data/cache/chronicle/native"
    output = base / "world"
    output.mkdir(exist_ok=True)
    inventory = json.loads((base / "world.json").read_bytes())
    from zipfile import ZipFile

    with ZipFile(base / "native-sources.zip") as z:
        prefix = {v["remote"]: v for v in json.loads(z.read("prefixes.json"))}
    todo = []
    for y, m, t, remote, size in inventory:
        name = Path(remote).name
        if (output / (name + ".json")).exists():
            continue
        v = prefix.get(remote, {})
        todo.append((name, size, v.get("bytes"), v.get("sha256")))
    # Verify all product files consumed by the application first.
    todo.sort(key=lambda x: x[3] is None)
    if limit:
        todo = todo[:limit]
    print("pending", len(todo), flush=True)
    chunks = [todo[i : i + 80] for i in range(0, len(todo), 80)]
    total = failed = 0
    with (base / "modal-seconds.csv").open("a") as clock:
        for results, seconds in batch.map(chunks, order_outputs=False):
            clock.write(f"{len(results)},{seconds}\n")
            clock.flush()
            for row in results:
                dest = output / (row["name"] + ".json")
                tmp = dest.with_suffix(".part")
                tmp.write_text(json.dumps(row, separators=(",", ":")))
                tmp.replace(dest)
                total += 1
                failed += int("unavailable" in row)
            if total % 800 == 0 or total == len(todo):
                print("scanned", total, "fallback", failed, flush=True)
