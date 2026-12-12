"""Attribution registry. Licence descriptions apply to data, not to server access."""

from .fetch import FILES, SERVICES

CC = "CC BY 4.0"
NASA = "NASA Earth science open data policy; retain product citation"
COP = "Copernicus data and information policy; modified Copernicus data"
EMS = "https://mapping.emergency.copernicus.eu/activations/EMSR837/"
REGISTER = {
    "globfire": (
        "European Commission JRC / GWIS · modified GlobFire",
        "https://gwis.jrc.ec.europa.eu/apps/country.profile/downloads",
        CC,
        "MCD64A1.061 reprocessing 2002–2025",
    ),
    "mcd64": (
        "NASA MODIS MCD64A1 · date estimates",
        "https://doi.org/10.5067/MODIS/MCD64A1.061",
        NASA,
        "061",
    ),
    "firms": (
        "NASA FIRMS · MODIS / VIIRS",
        "https://firms.modaps.eosdis.nasa.gov/",
        NASA,
        "Fireline Chronicle / Lab",
    ),
    "countries": (
        "Fireline Atlas · record location codes",
        "https://github.com/aleetreny/fireline-atlas/blob/main/docs/ATLAS_DATA.md",
        "See underlying catalogue",
        "atlas-records-v1",
    ),
    "effis": (
        "EFFIS/WILDFIRE Database © European Union, 1995–2026, European Commission JRC",
        "https://forest-fire.emergency.copernicus.eu/applications/data-and-services",
        CC,
        "2026-12-12",
    ),
    "icnf": (
        "ICNF · Áreas ardidas, Portugal continental",
        "https://si.icnf.pt/wfs/areas_ardidas",
        "https://geocatalogo.icnf.pt/dados/condicoes_utilizacao.pdf",
        "1975–2025",
    ),
    "pt": ("Benali et al. · PT-FireSprd", "https://zenodo.org/records/16279793", CC, "2.0"),
    "medeu": ("Müller et al. · FireSpread_MedEU", "https://zenodo.org/records/18200075", CC, "2"),
    "gofer": (
        "Liu et al. · GOFER-Combined · GOES-16/17",
        "https://zenodo.org/records/10442843",
        CC,
        "2024",
    ),
    "cems": (
        "Copernicus EMS Rapid Mapping · Fireline grids",
        "https://mapping.emergency.copernicus.eu/",
        COP,
        "DEL v1, 120 m",
    ),
    "emsr837": ("Copernicus EMS · Ourense regional mapping", EMS, COP, "EMSR837 AOI01"),
    "larouco": (
        "Fireline · Larouco reconstruction from EMS, FIRMS and Sentinel-2",
        EMS,
        "Derived; see individual inputs",
        "2025",
    ),
    "pinhao": ("BurnedAreaUAV · Pinhão", "https://zenodo.org/records/7944963", CC, "1.1"),
    "bombers": (
        "Bombers · Generalitat de Catalunya",
        "https://interior.gencat.cat/ca/serveis/informacio-geografica/bases-cartografiques/perimetres-del-cercador-dincendis-forestals/",
        "Generalitat reuse terms; check each report",
        "Atlas snapshot",
    ),
    "egif": (
        "MITECO · EGIF",
        "https://servicio.mapa.gob.es/incendios/Search/Publico",
        "MITECO reuse terms",
        "Atlas snapshot",
    ),
    "ics209": (
        "St. Denis et al. · ICS-209-PLUS",
        "https://doi.org/10.6084/m9.figshare.19858927.v3",
        CC,
        "3",
    ),
    "nifc": (
        "NIFC · WFIGS Interagency Fire Perimeters",
        SERVICES["nifc"][0],
        "NIFC disclaimer, ArcGIS item 5e72b1699bf74eefb3f3aff6f4ba5511",
        "Dynamic snapshot",
    ),
    "mtbs": (
        "USGS / USDA Forest Service · MTBS boundaries",
        FILES["mtbs.zip"],
        "US federal data; cite MTBS program",
        "mtbs_perims_DD",
    ),
    "au": (
        "Geoscience Australia · National Historical Bushfire Extents",
        FILES["au.zip"],
        CC,
        "v4 national layer, 2025",
    ),
    "nbac": (
        "Natural Resources Canada · National Burned Area Composite",
        FILES["nbac.zip"],
        "Open Government Licence – Canada",
        "2025, 20260513",
    ),
    "ca": (
        "Natural Resources Canada · Canadian National Fire Database",
        FILES["ca.zip"],
        "Open Government Licence – Canada",
        "1972–2024, 20250630",
    ),
    "feds": ("NASA Fire Events Data Suite · VIIRS 12-hour snapshots", SERVICES["feds"][0], NASA, "NRT"),
    "ghsl": (
        "European Commission JRC · GHS-POP",
        "https://human-settlement.emergency.copernicus.eu/ghs_pop2023.php",
        CC,
        "R2023A 2020 1 km Mollweide",
    ),
    "worldpop": (
        "WorldPop · University of Southampton",
        "https://hub.worldpop.org/rest/data/pop/wpgp",
        CC,
        "2020 national 1 km Aggregated",
    ),
    "osm": (
        "© OpenStreetMap contributors · Geofabrik",
        "https://www.openstreetmap.org/copyright",
        "ODbL 1.0",
        "Current regional extracts",
    ),
    "worldcover": (
        "ESA WorldCover 2021 © ESA WorldCover project 2021",
        "https://doi.org/10.5281/zenodo.7254221",
        CC,
        "v200",
    ),
    "era": ("ERA5 via Open-Meteo", "https://open-meteo.com/en/docs/historical-weather-api", CC, "ERA5"),
    "land": (
        "Copernicus Climate Change Service · ERA5-Land via Open-Meteo",
        "https://open-meteo.com/en/docs/historical-weather-api",
        CC,
        "ERA5-Land",
    ),
    "dem": (
        "Terrain Tiles · Mapzen / AWS",
        "https://registry.opendata.aws/terrain-tiles/",
        "Terrain Tiles attribution and underlying DEM terms",
        "Terrarium",
    ),
    "sentinel": (
        "Copernicus Sentinel-1 / Sentinel-2 · Earth Search",
        "https://earth-search.aws.element84.com/v1",
        COP,
        "GRD / L2A",
    ),
    "abi": (
        "NOAA GOES-R Series · ABI L2 Fire / Hot Spot Characterization (FDCF)",
        "https://registry.opendata.aws/noaa-goes/",
        "NOAA open data. Attribute NOAA/NESDIS and identify modifications.",
        "GOES-16 and GOES-17 full disk",
    ),
    "rtc": (
        "Modified Copernicus Sentinel-1 · Catalyst / Microsoft Planetary Computer",
        "https://planetarycomputer.microsoft.com/dataset/sentinel-1-rtc",
        CC,
        "RTC gamma0 VV · 10 m spacing",
    ),
    "spectral": (
        "Fireline Lab · Landsat / Sentinel-2",
        "https://github.com/aleetreny/fireline-atlas/blob/main/docs/ATLAS_LAB.md",
        "USGS or Copernicus, see scene",
        "lab v2",
    ),
    "meteosat": (
        "EUMETSAT LSA SAF · FRP-PIXEL",
        "https://lsa-saf.eumetsat.int/en/data/products/fire-products/",
        CC,
        "LSA-502",
    ),
    "mapbiomas": (
        "MapBiomas Brasil · Fogo por bioma e classe",
        FILES["br.zip"],
        CC,
        "Cobertura 11, 1985–2025",
    ),
    "fwi": (
        "Copernicus Emergency Management Service · Fire Weather Index",
        "https://doi.org/10.24381/cds.0e89c522",
        CC,
        "CEMS historical 4.1, reanalysis, consolidated, 0.25°",
    ),
    "GEDI02_A": (
        "NASA GEDI · L2A elevation and height metrics",
        "https://doi.org/10.5067/GEDI/GEDI02_A.002",
        NASA,
        "002",
    ),
    "VNP64A1": (
        "NASA VIIRS · monthly burned area",
        "https://doi.org/10.5067/VIIRS/VNP64A1.002",
        NASA,
        "002",
    ),
    "SPL3SMP_E": (
        "NASA SMAP · enhanced L3 passive soil moisture",
        "https://nsidc.org/data/spl3smp_e/versions/6",
        NASA,
        "006",
    ),
    "SPL4SMGP": (
        "NASA SMAP · L4 global 3-hourly model assimilation",
        "https://nsidc.org/data/spl4smgp/versions/8",
        NASA,
        "008",
    ),
}

REFS = {
    k: {"id": k, "title": title, "url": url, "license": license, "version": version}
    for k, (title, url, license, version) in REGISTER.items()
}
