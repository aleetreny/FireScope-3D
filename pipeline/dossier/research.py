"""Add measured and derived evidence, retaining product clocks and spatial support."""

import itertools

from pipeline.sources_v2.fetch import ROOT
from pipeline.sources_v2.records import read


def context(b, key):
    add = b.add
    for mode in ("era", "stac", "osm", "VNP64A1", "SPL3SMP_E", "GEDI02_A"):
        path = ROOT / "context" / mode / (key + ".json")
        if not path.exists():
            continue
        d = read(path)
        if mode == "era":
            h = d["hourly"]
            for field, fn, name, unit in [
                ("temperature_2m", max, "maxAirTemp", "°C"),
                ("soil_moisture_0_to_7cm", min, "minSoilWater0to7", "m³/m³"),
            ]:
                values = [v for v in h[field] if v is not None]
                if values:
                    value = fn(values)
                    t = h["time"][h[field].index(value)] + "Z"
                    add(
                        "weather",
                        name,
                        value,
                        unit,
                        "land",
                        "derived",
                        f"Hourly reanalysis, {len(values)} valid hours over full UTC calendar days. Cell {d['lat']}, {d['lon']}.",
                        t,
                    )
        elif mode == "osm":
            b.ref("osm", url=d["url"])
            add(
                "exposure",
                "mappedBuildings1km",
                d["buildings"],
                "features",
                "osm",
                "derived",
                "Current OSM building polygons within 1 km of reference point. Mapping coverage varies. No damage inferred.",
            )
        elif mode == "stac":
            for product in ("sentinel-1-grd", "sentinel-2-l2a"):
                items = sorted(
                    [i for i in d["items"] if i["collection"] == product], key=lambda v: v["time"]
                )
                if items:
                    add(
                        "documents",
                        product + "Items",
                        len(items),
                        "items",
                        "sentinel",
                        "derived",
                        "STAC footprints covering point, ±7 calendar days. No usable-pixel test."
                        + (" First page only." if d["truncated"] else ""),
                    )
                    for i in items[:1] + items[-1:] if len(items) > 1 else items:
                        add("documents", product, i["id"], src="sentinel", time=i["time"])
        elif d["granules"]:
            add(
                "documents",
                mode + "Granules",
                len(d["granules"]),
                "items",
                mode,
                "derived",
                "CMR bounding box match only, up to 100 results. Only separate measurement fields indicate usable observations.",
            )
            add("documents", mode + "Example", d["granules"][0]["title"], src=mode)


def weather(b, data):
    for field, unit, fn in [
        ("temperature_2m", "°C", max),
        ("relative_humidity_2m", "%", min),
        ("wind_speed_10m", "km/h", max),
    ]:
        fields = data.get("fields", [])
        if field in fields:
            i = fields.index(field)
            series = [r[i] for r in data["rows"] if r[i] is not None]
            if series:
                b.add(
                    "weather",
                    fn.__name__ + "_" + field,
                    fn(series),
                    unit,
                    "era",
                    "derived",
                    f"ERA5 context starting {data['start']}, {len(series)} valid hours.",
                )


def thermal(b, rows):
    note = "Viewport detections, not attributed to this incident."
    b.add("thermal", "viewportPixels", len(rows), "detections", "firms", "derived", note)
    powers = [r for r in rows if r[3] is not None and r[3] >= 0]
    if powers:
        peak = max(powers, key=lambda r: r[3])
        b.add("thermal", "viewportPeak", peak[3], "MW", "firms", "derived", note, peak[0])


def enrich(b, root, row):
    w = root / "frontend/public/atlas"
    src, key = row["source"], row["id"]
    add = b.add
    context(b, key)
    follow = ROOT / "context/recovery" / (key + ".json")
    if follow.exists():
        panel = read(follow)
        note = "Same clear 20 m samples in a 2 km study window. Seasonality and land use can affect NBR. No ecological recovery inferred."
        add("recovery", "commonPixels", panel["common"], "pixels", "sentinel", "derived", note)
        for visit, label in zip(panel["visits"], ("before", "after", "followUp"), strict=True):
            add(
                "recovery",
                label + "MedianNBR",
                visit["medianNBR"],
                src="sentinel",
                kind="derived",
                note=note,
                time=visit["time"],
            )
            add("documents", label + "NBRScene", visit["id"], src="sentinel", time=visit["time"])
    if key in ("ourense", "effis-281119"):
        cover = read(ROOT / f"context/{key}/cover.json")
        for code, n in cover.items():
            add(
                "vegetation",
                "worldcover_" + code,
                round(100 * n / sum(cover.values()), 3),
                "%",
                "worldcover",
                "derived",
                "2021 class on nearest-neighbour 768² display grid inside final footprint. Resampling is not independent evidence.",
            )
    if key == "ourense":
        hits = read(ROOT / "context/ourense/firms.json")
        note = "MODIS, Suomi NPP and NOAA-20 centres inside last regional map, first to last capture. Includes low confidence."
        add("thermal", "regionalDetections", len(hits), "pixels", "firms", "derived", note)
        powers = [r for r in hits if r[2] is not None and r[2] >= 0]
        if powers:
            t, _, value = max(powers, key=lambda r: r[2])
            add("thermal", "regionalPeak", value, "MW", "firms", "derived", note, t)
    if src == "larouco":
        cache = root / "data/cache/larouco"
        severity = read(cache / "severity.json")
        add(
            "impact",
            "meanDNBR",
            severity["mean_dnbr_in_scar"],
            src="sentinel",
            kind="derived",
            note="Spectral change, not verified damage or recovery.",
        )
        for label in ("scene_pre", "scene_post"):
            for scene in severity[label]:
                add("documents", label, scene, src="sentinel")
        for source, file in [("meteosat", "meteosat"), ("firms", "detections")]:
            obj = read(cache / (file + ".json"))
            pixels = obj["pixels"] if isinstance(obj, dict) else obj
            subset = [p for p in pixels if row["start"] <= p["t"] <= row["end"]]
            add(
                "thermal",
                source + "ContextPixels",
                len(subset),
                "pixels",
                source,
                "derived",
                "Study area and replay interval.",
            )
            if subset:
                p = max(subset, key=lambda p: p["frp"])
                add(
                    "thermal",
                    source + "Peak",
                    p["frp"],
                    "MW",
                    source,
                    "derived",
                    "Individual context detection.",
                    p["t"],
                )
        hours = read(root / "data/processed/larouco/weather.json")["hourly"]
        values = [r["wind_kmh"] for r in hours if row["start"] <= r["timestamp"] <= row["end"]]
        if values:
            add("weather", "peakWind", max(values), "km/h", "era", "derived")
    if src == "effis":
        scene = read(w / "effis-scenes" / key[6:] / "index.json")
        if "weather" in scene:
            weather(b, scene["weather"])
        for label in ("before", "after"):
            if label in scene:
                s = scene[label]
                add("documents", label, s["item"], src="sentinel", time=s["time"])
                add(
                    "quality",
                    label + "Usable",
                    s["usableShare"],
                    "fraction",
                    "sentinel",
                    "derived",
                    time=s["time"],
                )
    if src not in ("pt", "medeu", "gofer", "emsr837"):
        return
    folder = w / "lab" / key
    if src == "gofer":
        folder = w / "lab/gofer" / key
        data = {
            k: read(folder / (k + ".json"))
            for k in ("steps", "terrain", "weather", "before")
            if (folder / (k + ".json")).exists()
        }
        path = folder / "thermal.json.gz"
        if path.exists():
            thermal(b, read(path)["thermal"])
        steps = data["steps"]
    else:
        data = read(w / "context" / (key + ".json"))
        steps = read(w / "context/ourense-maps.json")["steps"] if src == "emsr837" else []
        if (folder / "analysis.json").exists():
            lab = read(folder / "analysis.json")
            steps = lab["steps"]
            data.update(lab)
            if "thermal" in lab:
                thermal(b, lab["thermal"])
            last = steps[-1]
            for name, share in (last.get("coverPct") or {}).items():
                add(
                    "vegetation",
                    name,
                    share,
                    "%",
                    "worldcover",
                    "derived",
                    "2021 reference. Known land-cover pixels in last dated footprint.",
                )
            add("vegetation", "knownPixels", last.get("coverSamples"), "pixels", "worldcover", "derived")
            add("geometry", "lastPerimeter", last.get("perimeterKm"), "km", kind="derived")
            if (folder / "spectral.json").exists():
                s = read(folder / "spectral.json")
                add(
                    "impact",
                    "medianDNBR",
                    s.get("medianDNBR"),
                    src="spectral",
                    kind="derived",
                    note="Spectral change only. Season and cloud masks can affect the result.",
                )
                add("quality", "validFraction", s.get("validFraction"), "fraction", "spectral", "derived")
                add("documents", "spectralPair", " / ".join(s.get("dates", [])), src="spectral")
    for k in ("minM", "maxM", "meanM", "meanSlopeDeg"):
        add(
            "terrain",
            k,
            data.get("terrain", {}).get(k),
            "deg" if k.endswith("Deg") else "m",
            "dem",
            "derived",
            "Study window terrain samples.",
        )
    if "weather" in data:
        weather(b, data["weather"])
    for k in ("image", "before", "after"):
        scene = data.get(k, {})
        for p in scene.get("products", []):
            add("documents", scene.get("relation", k), p, src="spectral", time=scene.get("date"))
    if len(steps) > 1:
        changes = [
            (r["ha"] - a["ha"], r["time"])
            for a, r in itertools.pairwise(steps)
            if r["ha"] is not None and a["ha"] is not None
        ]
        if changes:
            change, when = max(changes)
            add(
                "behaviour",
                "largestNetStep",
                round(change, 4),
                "ha",
                kind="derived",
                note="Net change between maps, affected by coverage and revision. Not flame speed.",
                time=when,
            )
            add("quality", "negativeSteps", sum(v < 0 for v, t in changes), "steps", kind="derived")
