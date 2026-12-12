"""Keep source observations separate from display geometry."""
from collections import defaultdict

import pandas as pd
import pyogrio
import shapely as sh

from .sources import BOMBERS, EFFIS, KML, RAW, ZIP, fetch

TYPES = {
    "Vent amb relleu": "Wind-driven · complex terrain",
    "Vent a les planes": "Wind-driven · plains",
    "Vent amb subsidència": "Wind-driven · subsidence",
    "Topogràfic estàndard": "Topographic",
    "Topogràfic litoral": "Coastal topographic",
    "Topogràfic proper a vall principal o estrets": "Topographic · main valley or narrows",
    "Convecció estàndard": "Convective",
    "Convecció amb vent": "Wind-influenced convection",
    "Convecció amb pirocúmul": "Convection with pyrocumulus",
    "Tempesta propera": "Nearby thunderstorm",
}
SYNOPTIC = {
    "Situació sinòptica d'advecció sud": "Southerly advection",
    "Situació sinòptica d'advecció sud en retirada per l'oest":
        "Southerly advection retreating westward",
    "Situació sinòptica de vent de nord": "Northerly wind",
    "Situació sinòptica de vent de nord-oest": "Northwesterly wind",
    "Situació sinòptica de vent de nord-est": "Northeasterly wind",
    "Situació sinòptica de vent de oest": "Westerly wind",
    "Inestabilitat": "Atmospheric instability",
    "Tempesta amb pas de front posterior": "Thunderstorm followed by frontal passage",
}
COVER = {"BROADLEA": "broad-leaved forest", "CONIFER": "coniferous forest",
         "MIXED": "mixed forest", "SCLEROPH": "sclerophyllous vegetation",
         "TRANSIT": "transitional woodland and scrub", "OTHERNATLC": "other natural cover",
         "AGRIAREAS": "agricultural land", "ARTIFSURF": "artificial surfaces",
         "OTHERLC": "other cover"}
REGIONS = {
    "Andalucía": ("Almería", "Cádiz", "Córdoba", "Granada", "Huelva", "Jaén", "Málaga", "Sevilla"),
    "Aragón": ("Huesca", "Teruel", "Zaragoza"),
    "Asturias": ("Oriente",),
    "Balearic Islands": ("Mallorca", "Menorca", "Eivissa y Formentera"),
    "Canary Islands": ("El Hierro", "Gran Canaria", "La Palma", "La Gomera", "Tenerife"),
    "Castilla y León": ("Ávila", "Burgos", "León", "Palencia", "Salamanca", "Segovia",
                        "Soria", "Valladolid", "Zamora"),
    "Castilla-La Mancha": ("Albacete", "Ciudad Real", "Cuenca", "Guadalajara", "Toledo"),
    "Catalonia": ("Barcelona", "Girona", "Lleida", "Tarragona"),
    "Comunitat Valenciana": ("Alicante/Alacant", "Castellón/Castelló", "Valencia/València"),
    "Extremadura": ("Badajoz", "Cáceres"),
    "Galicia": ("A Coruña", "Lugo", "Ourense", "Pontevedra"),
    "Euskadi": ("Araba/Álava", "Bizkaia", "Gipuzkoa"),
}
REGION = {p: region for region, places in REGIONS.items() for p in places}
DETAIL = {
    "20130222161": "The report estimates 100 ha burned in the first hour on 11 November.",
    "20120215818": "La Jonquera. The report describes over 1,000 ha burned in the first hour on 22 July.",
    "99999902200": "The report gives 1,011 ha for the 4 August fire. The atlas retains the KML area.",
    "20090311975": "The report identifies this as an agricultural fire.",
}


def projected(frame):
    if frame.crs.to_epsg() != 4326:
        raise ValueError(frame.crs)
    geom = sh.force_2d(frame.to_crs(3035).geometry.to_numpy())
    invalid = ~sh.is_valid(geom)
    repaired = sh.buffer(geom[invalid], 0)
    if (abs(sh.area(repaired) / sh.area(geom[invalid]) - 1) > .002).any():
        raise ValueError("Review geometry repair")
    geom[invalid] = repaired
    if sh.is_empty(geom).any() or not sh.is_valid(geom).all():
        raise ValueError("Unusable polygon")
    return geom


def overlaps(d, geom):
    """Compare full-resolution projected polygons within the same year."""
    pairs = defaultdict(list)
    for i, j in zip(*sh.STRtree(geom).query(geom)):
        if i >= j or d.ANY.iat[i] != d.ANY.iat[j]:
            continue
        a, b = geom[i], geom[j]
        intersection = a.intersection(b).area
        iou = intersection / (a.area + b.area - intersection)
        if iou > .5:
            pairs[i].append((j, iou))
            pairs[j].append((i, iou))
    return pairs


def bombers():
    d = pyogrio.read_dataframe(fetch(KML, RAW / "pericat.kml"))
    geom = projected(d)
    pairs = overlaps(d, geom)
    for i, r in enumerate(d.itertuples()):
        year = str(r.ANY)
        name = r.NOM_FOC if pd.notna(r.NOM_FOC) else f"Unnamed perimeter {r.ID_ACTU}"
        tags = ["Catalonia"]
        for value, mapping in [(r.EXTEN_TIPU, TYPES), (r.EXTEN_SINO, SYNOPTIC)]:
            if pd.notna(value) and value != "Desconeguda":
                tags.append(mapping[value])
        row = dict(id=f"es-bombers-{r.ID_ACTU}", name=name, start=year, end=year,
                   ha=r.HECTARES, source="Bombers · Generalitat de Catalunya",
                   url=BOMBERS, tags=tags, quality="Historical perimeter · year only")
        notes = [f"Mapped boundary length {r.PERIMETER:,} m."]
        if r.ID_ACTU in DETAIL:
            notes.append(DETAIL[r.ID_ACTU])
        if year == "1800":
            notes.append("Archive year 1800 may be a placeholder. Unconfirmed.")
        for j, iou in pairs[i]:
            other = f"es-bombers-{d.ID_ACTU.iat[j]}"
            row["quality"] += " · possible duplicate"
            notes.append(f"Same-year overlap with {other} (IoU {iou:.3f}). Do not sum areas.")
            if name == d.NOM_FOC.iat[j]:
                row.setdefault("related", []).append(other)
        row["notes"] = " ".join(notes)
        yield row, geom[i]


def effis():
    archive = fetch(ZIP, RAW / "effis.zip")
    d = pyogrio.read_dataframe(f"{archive}!effis_layer/modis.ba.poly.shp", where="COUNTRY='ES'")
    for r, g in zip(d.itertuples(), projected(d)):
        ha = float(r.AREA_HA)
        tags = [r.PROVINCE, "Satellite burn scar"]
        if r.PROVINCE in REGION:
            tags.insert(0, REGION[r.PROVINCE])
        notes = []
        if not ha:
            ha = round(g.area / 10000, 3)
            notes.append("Area calculated from geometry (source rounds to 0 ha).")
        if abs(g.area / 10000 - ha) > .51:
            raise ValueError(f"Check EFFIS area {r.id}")
        if pd.notna(r.BROADLEA):
            share, cover = max((float(getattr(r, k)), label) for k, label in COVER.items())
            notes.append(f"Largest CORINE class is {cover} ({share:.1f}%).")
        notes.append(f"Natura 2000 overlap {float(r.PERCNA2K):.1f}%.")
        if r.id == "213945":
            tags.append("Managed fire")
        name = r.COMMUNE if r.COMMUNE != "N.A." else f"{r.PROVINCE} · EFFIS {r.id}"
        yield dict(id=f"es-effis-{r.id}", name=name, start=r.FIREDATE[:10], end=r.FINALDATE[:10],
                   ha=ha, source="EFFIS · European Commission JRC", url=EFFIS, tags=tags,
                   quality="Satellite mapping dates · may include prescribed burns",
                   notes=" ".join(notes)), g
