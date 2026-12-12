"""Small OPeNDAP subsets of the 09–12 UTC SMAP L4 field with explicit grid checks."""

import hashlib
import json
import math
import os
import re
import time

import modal

from .earth import ROOT, app, image, secret

ORIGIN = "https://opendap.earthdata.nasa.gov/collections/C3480440870-NSIDC_CPRD/granules/"


@app.function(
    image=image, secrets=[secret], cpu=1, memory=1024, max_containers=2, region="us-east", timeout=300
)
def observe(job):
    import requests

    path = job["granule"]
    if not re.fullmatch(r"SMAP_L4_SM_gph_\d{8}T103000_Vv8\d+_\d+\.h5(?:_[a-zA-Z0-9_-]+)?", path):
        return {"error": "unexpected granule"}
    fields = ["cell_lon", "cell_lat", "/Geophysical_Data/sm_surface", "/Geophysical_Data/sm_rootzone"]
    cells = {}
    samples = []
    try:
        for point in job["points"]:
            i, j = int(point["row"]), int(point["col"])
            if (i, j) not in cells:
                q = ",".join(f"{field}[{i}][{j}]" for field in fields)
                for attempt in range(3):
                    response = requests.get(
                        ORIGIN + path + ".ascii?" + q,
                        headers={"Authorization": "Bearer " + os.environ["EARTHDATA_TOKEN"]},
                        timeout=(15, 60),
                    )
                    if response.status_code not in (429, 500, 502, 503, 504):
                        break
                    time.sleep(3 * (attempt + 1))
                if response.status_code != 200:
                    return {"status": response.status_code}
                data = {}
                for line in response.text.splitlines():
                    field, sep, v = line.partition("[0],")
                    if sep and field in fields:
                        data[field.split("/")[-1]] = float(v)
                if len(data) != 4:
                    raise ValueError("incomplete data")
                cells[i, j] = dict(data, sha256=hashlib.sha256(response.content).hexdigest())
            d = cells[i, j]
            km = 111.2 * math.hypot(
                (d["cell_lon"] - point["lon"]) * math.cos(math.radians(point["lat"])),
                d["cell_lat"] - point["lat"],
            )
            if not math.isfinite(km) or km > 10:
                continue
            values = {k: round(d[k], 6) for k in ("sm_surface", "sm_rootzone") if 0 <= d[k] <= 1}
            samples.append(
                dict(
                    point,
                    km=round(km, 3),
                    cellLon=d["cell_lon"],
                    cellLat=d["cell_lat"],
                    fields=values,
                    sha256=d["sha256"],
                )
            )
        return {"samples": samples}
    except Exception as exc:  # noqa: BLE001 - never propagate HTTP headers or redirects
        return {"error": type(exc).__name__}


def run():
    out = ROOT / "context/soil"
    out.mkdir(parents=True, exist_ok=True)
    seen = set()
    failed = 0
    with modal.enable_output(), app.run():
        while True:
            jobs = json.loads((ROOT / "soil-jobs.json").read_bytes())
            pending = [
                j for j in jobs if j["item"] not in seen and not (out / (j["item"] + ".json")).exists()
            ]
            if not pending:
                break
            for job, result in zip(pending, observe.map(pending), strict=True):
                seen.add(job["item"])
                if "samples" not in result:
                    print(job["item"], result, flush=True)
                    failed += 1
                    if failed >= 4:
                        raise SystemExit("Multiple failed NASA requests")
                    continue
                data = {**job, **result, "origin": ORIGIN}
                file = out / (job["item"] + ".json")
                file.with_suffix(".part").write_text(json.dumps(data, allow_nan=False))
                file.with_suffix(".part").replace(file)
                print(job["time"], len(data["samples"]), len(data["points"]), flush=True)
    if failed:
        raise SystemExit("Retry missing SMAP granules")


if __name__ == "__main__":
    run()
