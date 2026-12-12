"""No credentials on the local side. Prepare public CMR URLs and footprint selections."""

from datetime import date, timedelta

import orjson as js
import pyarrow.parquet as pq

from .context import CMR
from .fetch import RAW, ROOT, download
from .records import read


def build():
    jobs = []
    for key in ["ourense", "pt-081", "effis-281119"]:
        layer = "effis" if key.startswith("effis-") else "atlas"
        r = pq.read_table(ROOT / f"gis/{layer}.parquet", filters=[("id", "=", key)]).to_pylist()[0]
        common = {"id": key, "lon": r["lon"], "lat": r["lat"], "wkb": r["geometry"].hex()}
        for k, ext in [("VNP64A1", ".hdf"), ("GEDI02_A", ".h5"), ("SPL3SMP_E", ".h5")]:
            for granule in read(RAW / k / (key + ".json"))["feed"]["entry"]:
                if k == "GEDI02_A" and not granule["title"].endswith("V002"):
                    continue
                urls = [
                    u["href"]
                    for u in granule["links"]
                    if u["href"].startswith("https://data.") and u["href"].endswith(ext)
                ]
                if len(urls) != 1:
                    raise ValueError(granule["id"])
                jobs.append(
                    dict(
                        common,
                        product=k,
                        item=key + "-" + granule["id"],
                        title=granule["title"],
                        url=urls[0],
                        time=granule["time_start"],
                    )
                )
        start, end = [date.fromisoformat(r[k][:10]) for k in ("start", "end")]
        smap_path = RAW / "SPL4SMGP" / (key + ".json")
        download(
            smap_path,
            CMR,
            {
                "short_name": "SPL4SMGP",
                "version": "008",
                "page_size": 5,
                "temporal": f"{start}T10:00:00Z,{start}T11:00:00Z",
            },
        )
        for granule in read(smap_path)["feed"]["entry"]:
            url = next(
                u["href"]
                for u in granule["links"]
                if u["href"].startswith("https://data.") and u["href"].endswith(".h5")
            )
            jobs.append(
                dict(
                    common,
                    product="SPL4SMGP",
                    item=key + "-" + granule["id"],
                    title=granule["title"],
                    url=url,
                    time=granule["time_start"],
                    endTime=granule["time_end"],
                )
            )
        days = [(start + timedelta(days=i)).strftime("%d") for i in range((end - start).days + 1)]
        params = {
            "product_type": "reanalysis",
            "variable": ["fire_weather_index"],
            "dataset_type": "consolidated_dataset",
            "system_version": ["4_1"],
            "year": [str(start.year)],
            "month": [start.strftime("%m")],
            "day": days,
            "grid": "0.25/0.25",
            "data_format": "netcdf",
            "area": [44, -10, 37, -2],
        }
        jobs.append(dict(common, product="fwi", item=key + "-fwi", params=params))
    (ROOT / "earth-jobs.json").write_bytes(js.dumps(jobs))
    print(len(jobs))


if __name__ == "__main__":
    build()
