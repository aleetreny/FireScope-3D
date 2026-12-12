"""Read large-fire reports from the public, paginated EGIF search."""
from datetime import datetime
from urllib.parse import urlencode

from bs4 import BeautifulSoup
from pyproj import Transformer

from .sources import EGIF, QUERY, RAW, fetch

# Implausible UTM locations off Granada and Garafía, then two pairs of
# conflicting municipalities with identical same-day start coordinates.
EXCLUDED = {"2000180078", "2000380042", "2005323023", "2005323029",
            "2005323198", "2005323199"}
REGIONS = {"Andalucia": "Andalucía", "Aragon": "Aragón", "Canarias": "Canary Islands",
           "Castilla - Mancha": "Castilla-La Mancha", "Castilla y Leon": "Castilla y León",
           "C. Valenciana": "Comunitat Valenciana", "Illes Balears": "Balearic Islands"}


def popup(node):
    return list(BeautifulSoup(node["data-content"], "html.parser").stripped_strings)


def date(value):
    return datetime.strptime(value.split()[0], "%d/%m/%Y").date().isoformat()


def points():
    utm = {zone: Transformer.from_crs(32600 + zone, 4326, always_xy=True)
           for zone in range(27, 32)}
    seen = set()
    for page in range(1, 23):
        params = urlencode(dict(page=page, sBusqueda=QUERY, NumPag=100))
        path = fetch(f"{EGIF}Pag?{params}", RAW / f"egif-{page:02}.html")
        soup = BeautifulSoup(path.read_bytes(), "html.parser")
        rows = soup.select('[id^="PO_Loc_"]')
        if len(rows) != 100 or soup.select_one("#hddPifTotal")["value"] != "2200":
            raise ValueError("EGIF results changed, review pagination")
        for node in rows:
            parent = node.parent.parent
            fields = list(parent.stripped_strings)
            year, code = fields[4:6]
            if len(code) != 10 or not code.isdecimal() or code in seen or not code.startswith(year):
                raise ValueError(f"Unexpected EGIF report number: {code}")
            seen.add(code)
            if year >= "2016" or code in EXCLUDED:
                continue
            loc = popup(node)
            pos = loc.index("Datum") + 1
            zone, x, y, datum = loc[pos:pos+4]
            if zone == "0" or "?" in (x, y):
                continue
            region, province, town = (loc[loc.index(k)+1] for k in
                                      ("C.  Autónoma", "Provincia", "Municipio"))
            if region == "Cataluña" or town in {"Otra Provincia", "Indeterminado", "Portugal"}:
                continue
            if datum != "-" or fields[14] != "ha":
                raise ValueError(f"Check EGIF layout or datum for {code}")
            region = REGIONS.get(region, region)
            cause = fields[fields.index("Causa del incendio")+1]
            lon, lat = utm[int(zone)].transform(float(x), float(y))
            times = popup(parent.select_one('[id^="PO_Ti_"]'))
            start, end = [date(times[times.index(k)+1]) for k in
                          ("Incendio Detectado", "Incendio Extinguido")]
            ha, wooded, nonforest = [float(fields[j].replace(",", ".")) for j in (13, 7, 11)]
            if not (ha >= 500 and start <= end and start.startswith(year)):
                raise ValueError(f"Check EGIF dates and area for {code}")
            yield dict(id=f"es-egif-{code}", name=town, country="ES",
                       lat=round(lat, 2), lon=round(lon, 2), start=start, end=end,
                       ha=ha, source="MITECO · EGIF", url=EGIF, steps=0, file="",
                       quality="Approximate point · UTM datum unspecified",
                       tags=[region, province] if region != province else [region],
                       notes=(f"Part {code}. Detection to extinction. Total area includes "
                              f"{wooded:g} ha wooded and {nonforest:g} ha non-forest. "
                              f"EGIF cause category “{cause}”. "
                              "Rounded to 0.01° for regional context only."))
