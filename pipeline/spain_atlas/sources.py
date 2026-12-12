"""Public sources and a curated crosswalk to the Bombers report archive."""
import csv
import hashlib
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE.parents[1] / "data"
RAW = DATA / "raw/spain-atlas"
OUT = DATA / "processed/spain-atlas"
BOMBERS = ("https://interior.gencat.cat/ca/serveis/informacio-geografica/"
           "bases-cartografiques/perimetres-del-cercador-dincendis-forestals/")
KML = ("https://interior.gencat.cat/web/.content/home/serveis/bases_cartografiques/"
       "perimetres_cercador_incendis/pericat_qgis.kml")
EFFIS = "https://forest-fire.emergency.copernicus.eu/applications/data-and-services"
ZIP = "https://forest-fire.emergency.copernicus.eu/downloads/data.request.form/effis_layer.zip"
EGIF = "https://servicio.mapa.gob.es/incendios/Search/Publico"
QUERY = "soypm=0&AD=1968&AH=2025&STD=500&STH=99999&ZIF=0&TI=&AEP=-1"


def fetch(url, path):
    """Reuse the snapshot. A changed live source needs a separate review."""
    if not path.exists():
        path.parent.mkdir(exist_ok=True, parents=True)
        tmp = path.with_suffix(path.suffix + ".part")
        subprocess.run(["curl", "-fsSL", "--retry", "2", "--max-time", "450",
                        url, "-o", str(tmp)], check=True)
        tmp.replace(path)
    return path


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def reports(verify=False):
    result = {}
    with (HERE / "reports.tsv").open(encoding="utf8") as f:
        for row in csv.DictReader(f, delimiter="\t"):
            url = row["url"]
            if row["id"] in result or not url.startswith("https://interior.gencat.cat/web/"):
                raise ValueError(row)
            if verify:
                path = fetch(url, RAW / "pdf" / url.split("/")[-1])
                if digest(path) != row["sha256"]:
                    raise ValueError(f"Report changed, review before linking: {url}")
            result[row["id"]] = row
    return result
