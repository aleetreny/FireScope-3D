"""Join Portuguese source warnings and time-matched context while preserving source clocks."""

import csv
import json
from collections import Counter

from pipeline.atlas.enrich import weather
from pipeline.lab.common import BASE, CONTEXT, ROOT, SITE, read, stamp
from pipeline.lab.thermal import obtain

LINKS = ROOT / "data/processed/portugal-links"
OUT = ROOT / "data/processed/portugal-evidence"

EXCEPTIONS = {
    "pt-082": "ICNF dates the start to 25 July, consistent with the progression maps.",
    "pt-118": "The source places a zone in 2016. ICNF and the progression maps place the incident in August 2024. Do not use that zone to infer duration.",
    "pt-127": "Date conflict. The replay, ERA5 and FIRMS use 8 June. ICNF and the study catalogue both indicate 6 August. The first zone has the same UTC clock time on both dates. Treat the linked weather as a comparison only.",
    "pt-145": "Several incidents share the official perimeter. Its dates cannot resolve the date of each component.",
    "pt-151": "The ICNF end timestamp is much later than the final progression map. The two intervals describe different things.",
    "pt-152": "The catalogue dates are reversed. The maps and ICNF both start on 17 September.",
}
OTHER = {
    "medeu-199436": "The images span 110 days from winter to spring. Seasonal vegetation change is visible beyond the footprint. Interpret dNBR with caution.",
    "medeu-43938": "The second image is 37 days after the mapped interval. Vegetation outside the footprint also changed.",
    "medeu-42738": "Low pre-event NBR already affects part of the first footprint. A spectral change here cannot establish incident severity.",
}


def official_note(row):
    k = row["link_class"]
    if k == "id_and_geometry_1to1":
        text = f"ICNF candidate {row['best_icnf_cod_sgif'] or row['best_icnf_cod_anepc']} · {row['best_icnf_start_utc'][:16].replace('T', ' ')} UTC · {float(row['best_icnf_area_ha_sig']):,.1f} ha · footprint IoU {float(row['best_iou_epsg3035']):.2f}."
    elif k == "id_and_geometry_split_1toN":
        text = "Multiple ICNF polygons correspond to this study. Compare the union and the individual records separately."
    elif k == "id_and_geometry_partial_1to1":
        text = "An official incident code matches, but the mapped extents overlap only partly."
    elif k == "complex_shared_or_conflicting_perimeter":
        text = (
            "The ICNF comparison involves a shared or conflicting perimeter. Avoid merging the records."
        )
    else:
        text = "An ICNF perimeter overlaps spatially. The incident identifier is missing or disagrees."
    return " ".join(filter(None, [EXCEPTIONS.get(row["pt_id"]), text]))


def check_pinhel(link, row):
    t = link["best_icnf_start_utc"]
    assert (
        link["link_class"] == "id_and_geometry_1to1" and t[:10] == row["catalogueStart"] == "2024-08-06"
    )
    assert t[11:16] == row["zoneStart"][11:16] and float(link["best_iou_epsg3035"]) > 0.90
    first = read(CONTEXT / "pt-127.json")
    day = t[:10]
    w = weather(dict(row, start=day, end=day))
    hot = []
    sources = []
    for sensor in ["modis", "viirs-snpp", "viirs-jpss1"]:
        source, hits = obtain((("PT", 2024, sensor), {day: [("pt-127", first["bbox"])]}))
        if not source:
            raise ValueError(sensor)
        sources.append(source)
        hot.extend(hits.get("pt-127", []))
    evidence = dict(
        case=row["id"],
        eventCode=link["best_icnf_cod_sgif"],
        originalZone=row["zoneStart"],
        candidateStart=t,
        bbox=first["bbox"],
        recordedWeather=first["weather"],
        alternateWeather=w,
        alternateThermal=sorted(hot),
        alternateSources=sources,
        caution="Comparison of two dates only. Do not transfer polygon times to a different date.",
    )
    (OUT / "pinhel.json").write_text(json.dumps(evidence, separators=(",", ":")) + "\n")
    return w


def steps(row, link, alternate):
    aid = row["id"]
    case = read(BASE / row["file"])
    analysis = read(SITE / aid / "analysis.json")
    prev = None
    for k, (s, a) in enumerate(zip(case["steps"], analysis["steps"], strict=True), 1):
        assert s["time"] == a["time"] and s["ha"] == a["ha"]
        current = stamp(s["time"])
        matches = [
            h
            for h in analysis["thermal"]
            if (
                stamp(h[0]) >= current.replace(hour=0, minute=0, second=0)
                if prev is None
                else stamp(h[0]) > prev
            )
            and stamp(h[0]) <= current
        ]
        candidate = (
            link["best_icnf_start_utc"] if link["link_class"] == "id_and_geometry_1to1" else None
        )
        yield dict(
            id=aid,
            step=k,
            polygon_utc=s["time"],
            source=s["source"],
            mapped_ha=s["ha"],
            change_ha=a["deltaHa"],
            interval_hours=a["intervalH"],
            perimeter_km=a["perimeterKm"],
            mean_slope_deg=a["meanSlopeDeg"],
            mean_elevation_m=a["meanElevationM"],
            era5_hour_utc=current.strftime("%Y-%m-%dT%H:00Z"),
            temp_c=a["tempC"],
            rh_pct=a["rhPct"],
            wind_kmh=a["windKmh"],
            wind_from_deg=a["windFromDeg"],
            rain_mm=a["rainMm"],
            viewport_thermal_window_start=prev.isoformat() if prev else s["time"][:10] + "T00:00Z",
            viewport_thermal_count=len(matches),
            viewport_thermal_satellites="|".join(sorted({h[5] for h in matches})),
            link_class=link["link_class"],
            icnf_candidate_start=candidate,
            chronology_flags=link["date_discrepancy_flags"],
            original_zone=row.get("zoneStart"),
            alternate_era5_hour=alternate["start"][:11] + f"{current.hour:02}:00Z"
            if aid == "pt-127"
            else None,
            alternate_temp_c=alternate["rows"][current.hour][0] if aid == "pt-127" else None,
            alternate_rh_pct=alternate["rows"][current.hour][1] if aid == "pt-127" else None,
        )
        prev = current


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    with (LINKS / "pt_firesprd_icnf_summary.csv").open() as f:
        links = {v["pt_id"]: v for v in csv.DictReader(f)}
    records = {r["id"]: r for r in read(BASE / "index.json") if r["id"].startswith("pt-")}
    assert links.keys() == records.keys() and len(records) == 155
    alt = check_pinhel(links["pt-127"], records["pt-127"])
    notes = {k: official_note(v) for k, v in links.items()}
    notes["pt-127"] += (
        f" At 15:00 UTC ERA5 reports 20.9 °C and 73% relative humidity on 8 June. On 6 August it reports {alt['rows'][15][0]} °C with {alt['rows'][15][1]}% relative humidity."
    )
    notes.update(OTHER)
    (OUT / "notes.json").write_text(
        json.dumps(notes, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
    )
    table = [s for k, r in sorted(records.items()) for s in steps(r, links[k], alt)]
    assert len(table) == 1028
    with (OUT / "steps.csv").open("w") as f:
        writer = csv.DictWriter(f, fieldnames=list(table[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(table)
    print(len(links), len(table), Counter(r["link_class"] for r in table))


if __name__ == "__main__":
    main()
