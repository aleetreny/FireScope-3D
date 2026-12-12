"""Authoritative source metadata, licences, and country mappings for the 9 expanded registers.

Titles, URLs, licences, and versions match pipeline/sources_v2/catalog.py and fetch.py verbatim.
Never invent licences, URLs, positions, or outlines.
"""
from __future__ import annotations

from dataclasses import dataclass

CC_BY_4 = "CC BY 4.0"
NASA_POLICY = "NASA Earth science open data policy; retain product citation"
COPERNICUS_POLICY = "Copernicus data and information policy; modified Copernicus data"


@dataclass(frozen=True)
class SourceSpec:
    id: str
    label: str
    short: str
    title: str
    url: str
    license: str
    version: str
    default_cc: str
    id_prefix: str
    has_polygons: bool


SOURCES: tuple[SourceSpec, ...] = (
    SourceSpec(
        id="icnf",
        label="Portugal · ICNF",
        short="ICNF",
        title="ICNF · Áreas ardidas, Portugal continental",
        url="https://si.icnf.pt/wfs/areas_ardidas",
        license="https://geocatalogo.icnf.pt/dados/condicoes_utilizacao.pdf",
        version="1975–2025",
        default_cc="PT",
        id_prefix="pt-icnf-ardida_",
        has_polygons=True,
    ),
    SourceSpec(
        id="ca",
        label="Canada · NFDB",
        short="NRCan NFDB",
        title="Natural Resources Canada · Canadian National Fire Database",
        url="https://cwfis.cfs.nrcan.gc.ca/downloads/nfdb/fire_poly/current_version/NFDB_poly.zip",
        license="Open Government Licence – Canada",
        version="1972–2024, 20250630",
        default_cc="CA",
        id_prefix="ca-NFDB_poly_",
        has_polygons=True,
    ),
    SourceSpec(
        id="au",
        label="Australia · GA",
        short="Geoscience Australia",
        title="Geoscience Australia · National Historical Bushfire Extents",
        url="https://www.arcgis.com/sharing/rest/content/items/524e2962bd8b4968b8df9f9774345926/data",
        license=CC_BY_4,
        version="v4 national layer, 2025",
        default_cc="AU",
        id_prefix="au-v4-",
        has_polygons=True,
    ),
    SourceSpec(
        id="mtbs",
        label="USA · MTBS",
        short="MTBS",
        title="USGS / USDA Forest Service · MTBS boundaries",
        url="https://edcintl.cr.usgs.gov/downloads/sciweb1/shared/MTBS_Fire/data/composite_data/burned_area_extent_shapefile/mtbs_perimeter_data.zip",
        license="US federal data; cite MTBS program",
        version="mtbs_perims_DD",
        default_cc="US",
        id_prefix="mtbs-",
        has_polygons=True,
    ),
    SourceSpec(
        id="nifc",
        label="USA · NIFC WFIGS",
        short="NIFC WFIGS",
        title="NIFC · WFIGS Interagency Fire Perimeters",
        url="https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters/FeatureServer/0",
        license="NIFC disclaimer, ArcGIS item 5e72b1699bf74eefb3f3aff6f4ba5511",
        version="Dynamic snapshot",
        default_cc="US",
        id_prefix="nifc-",
        has_polygons=True,
    ),
    SourceSpec(
        id="feds",
        label="NASA · FEDS NRT",
        short="NASA FEDS",
        title="NASA Fire Events Data Suite · VIIRS 12-hour snapshots",
        url="https://gis.earthdata.nasa.gov/portal/rest/services/FireTracking/Fire_Events_Data_Suite_Fire_Perimeters_nrt/MapServer/0",
        license=NASA_POLICY,
        version="NRT",
        default_cc="",
        id_prefix="feds-",
        has_polygons=True,
    ),
    SourceSpec(
        id="nbac",
        label="Canada · NBAC 2025",
        short="NRCan NBAC",
        title="Natural Resources Canada · National Burned Area Composite",
        url="https://cwfis.cfs.nrcan.gc.ca/downloads/nbac/NBAC_2025_20260513.zip",
        license="Open Government Licence – Canada",
        version="2025, 20260513",
        default_cc="CA",
        id_prefix="nbac-2025_",
        has_polygons=True,
    ),
    SourceSpec(
        id="cems",
        label="Copernicus · EMS",
        short="Copernicus EMS",
        title="Copernicus EMS Rapid Mapping · Fireline grids",
        url="https://mapping.emergency.copernicus.eu/",
        license=COPERNICUS_POLICY,
        version="DEL v1, 120 m",
        default_cc="",
        id_prefix="EMSR",
        has_polygons=True,
    ),
    SourceSpec(
        id="ics209",
        label="USA · ICS-209-PLUS",
        short="ICS-209-PLUS",
        title="St. Denis et al. · ICS-209-PLUS",
        url="https://doi.org/10.6084/m9.figshare.19858927.v3",
        license=CC_BY_4,
        version="3",
        default_cc="US",
        id_prefix="",
        has_polygons=False,
    ),
)

SOURCE_BY_ID: dict[str, SourceSpec] = {s.id: s for s in SOURCES}
SOURCE_INDEX: dict[str, int] = {s.id: i for i, s in enumerate(SOURCES)}

# Official country names appearing in Copernicus EMS properties.countries -> ISO 3166-1 alpha-2.
# Applied ONLY when CEMS reports exactly one unambiguous country.
CEMS_COUNTRY_ISO2: dict[str, str] = {
    "Albania": "AL",
    "Belgium": "BE",
    "Belize": "BZ",
    "Bolivia": "BO",
    "Bosnia and Herzegovina": "BA",
    "Bulgaria": "BG",
    "Chile": "CL",
    "Croatia": "HR",
    "Denmark": "DK",
    "France": "FR",
    "Germany": "DE",
    "Greece": "GR",
    "Greenland": "GL",
    "Guatemala": "GT",
    "Italy": "IT",
    "Mexico": "MX",
    "Montenegro": "ME",
    "New Caledonia": "NC",
    "Poland": "PL",
    "Portugal": "PT",
    "Serbia": "RS",
    "Slovenia": "SI",
    "Spain": "ES",
    "Sweden": "SE",
    "Syria": "SY",
    "Tunisia": "TN",
    "United Kingdom": "GB",
}

AU_STATE_SHORT: dict[str, str] = {
    "ACT (Australian Capital Territory)": "ACT",
    "NSW (New South Wales)": "NSW",
    "NT (Northern Territory)": "NT",
    "QLD (Queensland)": "QLD",
    "SA (South Australia)": "SA",
    "TAS (Tasmania)": "TAS",
    "VIC (Victoria)": "VIC",
    "WA (Western Australia)": "WA",
}
