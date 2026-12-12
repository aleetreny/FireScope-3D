# Fireline Atlas data release 1

The [release](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-data-v1) separates large immutable data from application updates. The site is static. Only the selected collection or year and requested evidence are fetched. For the original source definitions, coverage, licences, transformations and tests see [global](GLOBAL_ATLAS.md), [Spain](SPAIN_ATLAS.md) and [European research records](EURO_ATLAS.md). Source records overlap. Do not sum these catalogues.

## Release files

| Asset | Contents | SHA-256 |
|---|---|---|
| globfire-points.zip | 24 annual registers | `3bcc611abeffb0fa76fd5f674250248ea947870a58e65ea88bcebecd802b297e` |
| countries.zip | One Natural Earth code per event | `4d8e71c9349d9e5412dea79ed06879a3eec37499b473f888d7b2e36c9179c6bb` |
| effis.zip | International index and 366 perimeter batches | `c0b5bd5cc00c8ded3bd846f8958a0294596ab59a6156882137edad80a94b86ec` |
| effis_layer.zip | Original attributed EU/JRC EFFIS archive, 12 December 2026 | `01211e2308df1fdeeb9a292af65551ea68fb8fa7e8e003a822f20681c6bce541` |

GlobFire annual files follow the order and counts of the 1° grid. Each record has 16 bytes, little-endian. The ID and integer hectares are uint32, then two uint16 day offsets since 1 January for start and end, followed by uint16 longitude and latitude offsets from the southwest corner divided by 65535. The corresponding country file uses a uint8 index in `geography/countries.json`. These are derived labels from a representative point against Natural Earth 1:50m borders. Where polygons overlap the smaller planar polygon takes precedence. A total of 10,574 unassigned points retain code ZZ, including coastal and boundary cases. Country labels are approximate. A polygon may span borders. GlobFire credit goes to the European Commission JRC, GWIS, MODIS MCD64A1 Collection 6.1.

The international [EFFIS](https://forest-fire.emergency.copernicus.eu/applications/data-and-services) snapshot has 109,675 source IDs, including the 9,557 Spanish records. All 103 MedEU IDs link to an EFFIS record. The link identifies a source item. Geometries and observation dates may differ. Each compact row contains ID, country code, commune, province, initial and final product dates, area, longitude, latitude, dominant CORINE class and share, Natura 2000 percentage and file number. File numbers identify batches of up to 300 records. Display outlines include holes. Projected net area changes by at most 2% during simplification. Source-reported zero areas use the projected area where appreciable. Two degenerate geometries with area below 1 m² (558947, 227378) have only a location. Their zero sentinel denotes unavailable area. Dates describe the satellite product. Coverage varies over time and may include prescribed and agricultural fires. EFFIS/WILDFIRE Database © European Union, 1995–2026, European Commission JRC. See [reuse conditions](https://forest-fire.emergency.copernicus.eu/about-effis/data-license) and [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The original ZIP retains the provider's notice. The data extracts are independent modifications.

## Context and time

The base uses [Natural Earth](https://www.naturalearthdata.com/) shaded relief, places and boundaries. Context maps resample [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) from Terrarium elevation into a 257 × 257 grid in integer metres, including bathymetry near coasts. Europe terrain produced using EU-funded Copernicus information, EU-DEM layers. Global ETOPO1 from NOAA and GMTED2010 and SRTM courtesy of USGS. [Full provider credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).

The 258 research records include hourly retrospective ERA5 via [Open-Meteo](https://open-meteo.com/en/licence), CC BY 4.0. Queries and returned grid coordinates are preserved. Fields are temperature at 2 m (°C), relative humidity at 2 m (%), wind speed at 10 m (km/h), wind direction from (degrees) and precipitation (mm). A map uses the hour at or before the source timestamp. These are coarse contextual estimates. Neither forecast availability nor local gusts can be inferred.

Contains modified Copernicus Sentinel data (2019–2023). The 18 paired studies prioritise map count and area within countries in rounds, starting with multi-map records since 2018 with at least 500 ha. Sentinel-2 L2A RGB assets from [Earth Search](https://earth-search.aws.element84.com/v1) within 42 days on either side of the first and last dated maps are ranked by scene cloud percentage plus 0.4 per day away, checking up to four dates for mosaic coverage. Products, dates and fractions of nonempty pixels are stored. Coverage is not a measure of cloud-free area. Fires may precede the first map or persist beyond the last one. Colour alone cannot establish severity.

Ourense uses ten delineations from [Copernicus EMS, EMSR837 AOI01](https://mapping.emergency.copernicus.eu/activations/EMSR837/), © 2025 European Union. The multi-fire window is fixed and independent of the final Larouco scar. Acquisition is the latest input image time of a product. Delivery is the provider's recorded delivery of the downloaded version. Prior editions and public access at the time are unknown. The hatched region lies outside the analysed image footprint. Net map changes may reflect coverage or revisions. This view supports retrospective analysis only.

## Rebuild

Run the three source pipelines according to their documentation first. The original EFFIS archive belongs in `data/raw/spain-atlas/effis.zip`. In a Python 3.12 environment with curl and `pipeline/atlas/requirements.txt`, from the repository root run

```sh
python -m pipeline.atlas.geography
python -m pipeline.atlas.points
python -m pipeline.atlas.countries
python -m pipeline.atlas.effis
python -m pipeline.atlas.enrich --workers 4
python -m pipeline.atlas.profiles
python -m pipeline.larouco.download
python -m pipeline.atlas.ourense
python -m pytest pipeline/tests
(cd frontend && node scripts/atlas-data.mjs)
python -m pipeline.atlas.validate
```

Checksums apply to the published files. New upstream snapshots or compression and geometry library changes require separate review. Builds fetch the pinned release on a cold cache. The raw snapshot is only needed to regenerate EFFIS. Cloning and running the site requires no user account or API key.
