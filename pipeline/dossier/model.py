"""Project one register row into the shared Dossier contract."""

from collections import defaultdict

from pipeline.contracts_v2 import ATLAS_VERSION, SECTIONS, Dossier
from pipeline.sources_v2.catalog import REFS

MISSING = {
    "timeline": "No dated observations in this record.",
    "geometry": "No usable footprint or location.",
    "terrain": "No terrain statistics for this record.",
    "weather": "No matched reanalysis series.",
    "vegetation": "No usable land-cover samples.",
    "behaviour": "A perimeter alone cannot establish spread.",
    "thermal": "No aligned thermal series supplied.",
    "impact": "No attributable impact measurements.",
    "exposure": "No valid reference population cell.",
    "response": "No attributed response records.",
    "recovery": "No longitudinal recovery observations.",
    "documents": "No source documents linked.",
}
GRID = "2020 population estimate for the representative point cell, independent of event date. Not people affected. Do not add grids."
SEPARATE = "Overlapping products, dates and areas must not be added. Links do not transfer attributes."
SCOPES = {
    "globfire": "MODIS scar, not ignition or ground truth. Rounded register hectares.",
    "effis": "Satellite mapping dates. Prescribed burns possible. FIRMS includes the prior seven days.",
    "cems": "Assessed support varies. One delivery on a sampled grid, possibly several fires.",
    "emsr837": "Several fires in a regional window. Coverage varies by acquisition.",
    "feds": "One VIIRS snapshot. Repeat observations of the same event are not independent fires.",
    "gofer": "GOES-derived hourly estimates. Revisions can remove mapped cells.",
    "mtbs": "Large fires and prescribed fires; ignition date only.",
    "nifc": "WFIGS perimeter snapshot; source fields and mapped extent can change.",
    "ics209": "Calendar dates, local precision. Reports can revise prior estimates. Retain source zeros and missingness.",
    "nbac": "Canadian 2025 composite, agency dates and satellite detections kept separate.",
    "ca": "Reporting dates and precision vary across agencies. Missing size is not zero.",
    "au": "Historical and prescribed burns; date precision varies across agencies.",
    "icnf": "Mainland Portugal only. An administrative incident may have several polygons.",
    "egif": "Approximate point. UTM datum unspecified.",
    "pinhao": "Prescribed cell burn. The planned plot is not the burned perimeter.",
}


class Builder:
    def __init__(self, key, source, links):
        self.source = source
        self.refs = {source: REFS[source]}
        self.sections = {s: {"status": "unavailable", "facts": []} for s in SECTIONS}
        self.obj = Dossier(schema=ATLAS_VERSION, id=key, sections=self.sections, sources=[], links=links)
        for link in links:
            self.ref(link["source"])

    def ref(self, src, **values):
        self.refs[src] = {**REFS[src], **values} if values else REFS[src]

    def add(self, section, key, value, unit=None, src=None, kind="reported", note=None, time=None):
        if value is None or value == "":
            return
        source = src or self.source
        if source not in self.refs:
            self.ref(source)
        f = {"key": key, "value": value, "source": source, "kind": kind}
        if unit:
            f["unit"] = unit
        if note:
            f["uncertainty"] = note
        if time:
            f["time"] = time
        self.sections[section]["facts"].append(f)

    def finish(self):
        for k, s in self.sections.items():
            if s["facts"]:
                s["status"] = "available" if k in ("identity", "documents", "quality") else "partial"
            else:
                s["reason"] = MISSING[k]
        self.obj["sources"] = list(self.refs.values())
        return self.obj


def base(row, links, source):
    key = str(row["id"])
    b = Builder(key, source, links)
    add = b.add
    add("identity", "id", key)
    add("identity", "name", row.get("name"))
    cc = row.get("cc")
    if cc and cc != "ZZ":
        add(
            "identity",
            "country",
            cc,
            src="countries" if source == "globfire" else source,
            kind="derived" if source == "globfire" else "reported",
        )
    if row["year"]:
        add("identity", "registerYear", row["year"], kind="derived" if row.get("start") else "reported")
    for k in ("start", "end"):
        t = row[k]
        if t:
            add("timeline", k, str(t))
    for k in ("lon", "lat"):
        add("geometry", k, row[k], "deg", kind="derived", note="Reference location, not ignition.")
    kind = (
        "estimated"
        if source in ("gofer", "feds", "larouco")
        else "derived"
        if source in ("cems", "emsr837", "medeu", "pt", "icnf", "mtbs", "nifc", "bombers")
        else "reported"
    )
    if source == "effis" and not row["properties"].get("source_area_ha"):
        kind = "derived"
    add("geometry", "areaHa", row["ha"], "ha", kind=kind)
    for grid in ("ghsl", "worldpop"):
        if row[grid] is not None:
            add("exposure", grid + "2020", round(row[grid], 2), "people/cell", grid, "estimated", GRID)
    add("documents", "source", REFS[source]["url"])
    add(
        "quality",
        "scope",
        SCOPES.get(source, "Source-specific record. See collection metadata."),
        kind="derived",
    )
    if links:
        add("quality", "comparison", SEPARATE, kind="derived")
    return b


def world(row, links):
    b = base(row, links, "globfire")
    add = b.add
    add("geometry", "cells", row["cells"], "cells", kind="derived")
    add(
        "behaviour",
        "distinctBurnDates",
        row["dates"],
        "days",
        "mcd64",
        "derived",
        "Retrospective pixel dates, no subdaily progression.",
    )
    for k in ("conflicts", "unknown", "median", "p95", "maximum"):
        add(
            "quality",
            k,
            row[k],
            "cells" if k in ("conflicts", "unknown") else "days",
            "mcd64",
            "derived",
            None if k in ("conflicts", "unknown") else "Burn date uncertainty across uniquely dated cells.",
        )
    add("thermal", "detectionDays", row["thermal"], "days", "firms", "derived")
    add(
        "thermal",
        "detections",
        row["detections"],
        "pixels",
        "firms",
        "derived",
        "Inside the final outline and recorded interval, including low confidence.",
    )
    add(
        "thermal",
        "peakFRP",
        row["peak"],
        "MW",
        "firms",
        "derived",
        "Rounded maximum of individual detections.",
    )
    return b.finish()


COVER = (
    "broadlea",
    "conifer",
    "mixed",
    "scleroph",
    "transit",
    "othernatlc",
    "agriareas",
    "artifsurf",
    "otherlc",
)


def effis(b, p):
    add = b.add
    add("geometry", "measuredArea", p["geometry_area_ha"], "ha", kind="derived")
    add("geometry", "perimeter", p["perimeter_m"], "m", kind="derived")
    add("geometry", "components", p["geometry_components"], kind="derived")
    for k in COVER:
        v = p[k + "_pct"]
        if v is not None:
            if 0 <= v <= 100:
                add("vegetation", k, v, "%")
            else:
                add("quality", "invalid_" + k, v, "%")
    v = p["percna2k_pct"]
    if v is not None:
        add(
            "exposure" if 0 <= v <= 100 else "quality",
            "natura2000",
            v,
            "%",
            note="Mapped overlap, not ecological damage.",
        )
    add("quality", "firmsStatus", p["firms_status"], src="firms", kind="derived")
    add("quality", "firmsCutoff", p["firms_cutoff_date"], src="firms")
    for key, unit in [
        ("detections_total", "pixels"),
        ("detections_prior", "pixels"),
        ("detections_interval", "pixels"),
        ("peak_frp_mw", "MW"),
        ("first_utc", None),
        ("last_utc", None),
        ("shared_matches", "pixels"),
        ("viirs_count", "pixels"),
        ("modis_count", "pixels"),
    ]:
        v = p["firms_" + key]
        if p["firms_complete"] or v:
            add(
                "thermal",
                key,
                v,
                unit,
                "firms",
                "derived",
                None if p["firms_complete"] else "Incomplete window.",
            )


def regional(row, links):
    src, p = row["source"], row["properties"]
    b = base(row, links, src)
    add = b.add
    if src == "effis":
        effis(b, defaultdict(lambda: None, p))
    if src == "icnf":
        for k in (
            "cod_sgif",
            "cod_anepc",
            "source_layer",
            "district",
            "municipality",
            "parish",
            "cause_type",
        ):
            add("identity", k, p.get(k))
        add("response", "firstIntervention", p.get("first_intervention_utc"))
        add("geometry", "areaSGIF", p.get("area_ha_sgif"), "ha")
        add("quality", "flags", p.get("quality_flags"))
        for k in ("forest", "shrub", "agri"):
            add("vegetation", k, p.get("area_ha_" + k), "ha")
    if src == "cems":
        b.ref(src, url=p["source"], sha256=p["sha256"])
        add("documents", "product", p["source"])
        add(
            "timeline",
            "delivered",
            p["delivered"] + "Z",
            note="UTC convention. Not independently verified first availability.",
        )
        add("geometry", "assessedCells", p["evaluatedCells"], "cells", kind="derived")
        add("geometry", "mappedCells", p["mappedCells"], "cells", kind="derived")
        add("documents", "sensors", ", ".join(p["sensors"]))
    if src == "ics209":
        for k in ("INCIDENT_NUMBER", "INCTYP_ABBREVIATION", "CAUSE", "LOCAL_TIMEZONE"):
            add("identity", k, p.get(k))
        add("quality", "locationConfidence", p.get("LL_CONFIDENCE"))
        add("documents", "situationReports", p.get("INC_MGMT_NUM_SITREPS"))
        add("vegetation", "fuelModel", p.get("FUEL_MODEL"))
        add("response", "suppression", p.get("SUPPRESSION_METHOD"))
        for k in ("WF_PEAK_PERSONNEL", "WF_PEAK_AERIAL", "PEAK_EVACUATIONS"):
            add("response", k, p.get(k), note="Archived peak. Not independently validated.")
        for k in ("INJURIES_TOTAL", "FATALITIES", "STR_DESTROYED_TOTAL", "STR_DAMAGED_TOTAL"):
            add("impact", k, p.get(k), note="Incident summary field, not a sum of situation reports.")
        add("exposure", "structuresThreatenedMax", p.get("STR_THREATENED_MAX"))
    if src == "nbac":
        add("thermal", "firstHotspot", p.get("thermalStart"))
        add("thermal", "lastHotspot", p.get("thermalEnd"))
        add("documents", "sensor", p.get("sensor"))
    if src == "feds":
        add("thermal", "pixels", p.get("pixels"), "pixels")
        add("thermal", "meanFRP", p.get("meanFRP"), "MW")
        add("quality", "lowConfidenceGrouping", p.get("lowConfidence"))
    if src == "nifc":
        add("response", "personnel", p.get("personnel"), "people")
        add("response", "containment", p.get("containment"))
        add("quality", "endBasis", p.get("endBasis") if row["end"] else None)
    if src == "emsr837":
        for m in p["maps"]:
            add("timeline", "mapDelivery", m["delivered"], time=m["time"])
            add("geometry", "assessedShare", m["seen"], "fraction", kind="derived", time=m["time"])
            add("documents", "product", m["source"], time=m["time"])
    for k in (
        "code",
        "irwin",
        "category",
        "cause",
        "agency",
        "assessment",
        "method",
        "state",
        "sourceName",
        "effisId",
    ):
        add("identity", k, p.get(k))
    for k in ("pre", "post", "report"):
        add("documents", k, p.get(k))
    for k in ("quality", "invalidEnd", "repaired", "agencyStartOutsideYear", "locationExcluded"):
        add("quality", k, p.get(k))
    add("quality", "datedShare", p.get("knownPct"), "%", kind="derived")
    add("geometry", "reportedHa", p.get("reportedHa"), "ha")
    add("geometry", "footprintHa", p.get("footprintHa"), "ha", kind="derived")
    add("timeline", "steps", p.get("steps"), kind="derived")
    if not row["start"] and row["year"]:
        add("timeline", "yearOnly", row["year"])
    for k in ("catalogueStart", "catalogueEnd", "zoneStart"):
        add("timeline", k, p.get(k))
    return b
