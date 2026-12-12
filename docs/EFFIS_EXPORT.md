# Reproducible EFFIS + NASA FIRMS scientific export (`atlas-effis-export-v1`)

[Release `atlas-effis-export-v1`](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-effis-export-v1) · [Worked example: La Carolina `effis-281119.zip`](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-effis-export-v1/effis-281119.zip) · [Offline GIS GeoPackage](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-effis-export-v1/effis-firms-2016-2026.gpkg) · [Manifest & checksums](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-effis-export-v1/manifest.json)

This standalone scientific archive packages **all 109,675 EFFIS burned-area perimeters** (snapshot of 12 December 2026, spanning 7 February 2016 through 11 December 2026) with **100% intact, unsimplified WGS84 geometries and verbatim source attributes**, linked conservatively to **every one of the 656,813 NASA FIRMS active-fire associations** (2016–2025, cutoff `2025-12-31`) with exact WGS84 pixel centres, UTC timestamps, instrument, satellite, confidence, radiative power, radiometric channels, shared-perimeter flags, and source archive provenance.

Every link, geometry metric, null sentinel, and daily aggregate reconciles **100% row-for-row** against [`pipeline/atlas/effis_profiles.py`](../pipeline/atlas/effis_profiles.py) and `data/cache/effis-profiles/{summary.json,profiles.jsonl,2016..2025.csv}`. All large outputs live outside Git under `data/cache/effis-export/` and stay strictly below **1.8 GB** per file.

---

## Format decision: download once, reuse offline in GIS

We evaluated five candidate geospatial distribution formats on the actual 109,675 unsimplified polygons (21,734,360 vertices; 349.2 MB uncompressed WKB) plus 656,813 FIRMS points:

| Format | Measured / estimated size | Offline GIS (QGIS / ArcGIS / R `sf` / GDAL) | Single-file multi-layer + provenance tables | Indexed lookup by `effis_id` | Strict `NULL` vs `0` | Verdict |
|---|---:|---|---|---|---|---|
| **GeoPackage (`.gpkg`, OGC 12-128r18)** | **795.5 MB** (single file) | Native everywhere since 2014; zero optional drivers (GDAL 3.12 in standard PyPI `pyogrio` has `GPKG=raw`) | Yes (`effis_perimeters`, `firms_associations`, `firms_sources`, `dataset_metadata`) | R-tree spatial + SQLite B-tree indexes (< 5 ms per ID) | Native SQL `NULL` vs `0` | **Primary offline GIS format** |
| **GeoParquet 1.1.0 (`.parquet`, ZSTD + covering `bbox`)** | **369.4 MB** (`315.6 MB` + `53.8 MB`) | Native in DuckDB, PyArrow, Polars, GeoPandas, R `arrow`; QGIS/GDAL require optional `libarrow`/`OGR_PARQUET` (absent in standard PyPI GDAL 3.12) | One table per file; no embedded SQLite provenance tables | Row-group min/max pruning (`effis_id_int`-sorted) | Native Arrow nullable types | **Compact analytical companion** |
| FlatGeobuf (`.fgb`) | ~470 MB (split files) | Good streaming GIS, Hilbert R-tree spatial index | One layer per file | Linear scan on `effis_id` (no attribute B-tree) | Yes | Rejected: no multi-layer or attribute index |
| ESRI Shapefile (`.shp`) | >524 MB (split sidecars) | Legacy | Multi-file sidecars; 10-char field truncation | Slow; no native UTC timestamp | **Fails**: DBF numeric fields conflate NULL and 0 | Rejected |
| GeoJSON (`.geojson`) | >1.5 GB text | Slow parsing; no spatial or attribute index | One layer per file | Full-file parse | JSON `null` vs `0` | Rejected for full catalogue (used per-case only) |

**Decision:**
1. **Download once for offline GIS:** [`effis-firms-2016-2026.gpkg`](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-effis-export-v1/effis-firms-2016-2026.gpkg) (`795,500,544` bytes, ~758.6 MiB). Drag and drop directly into QGIS, ArcGIS Pro, GRASS, R `sf`, or Python (`pyogrio`/`sqlite3`) with zero decompression, zero extra drivers, instant spatial pan/zoom (R-tree), and millisecond single-ID queries (SQLite B-tree indexes). All provenance tables (`firms_sources`, `dataset_metadata`), hashes, licences, and caveats travel inside the `.gpkg`.
2. **Download once for compact analytical SQL / Python / R workflows:** [`effis-perimeters.parquet`](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-effis-export-v1/effis-perimeters.parquet) (`315,588,754` bytes) + [`effis-firms.parquet`](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-effis-export-v1/effis-firms.parquet) (`53,823,774` bytes) in GeoParquet 1.1.0 with ZSTD compression and covering `bbox`, sorted by `effis_id_int` for fast row-group pruning.

The single-command analyst extractor supports **both** the GeoPackage and the GeoParquet files transparently and produces identical per-case outputs from either source.

---

## Single-command extraction by EFFIS ID

From the repository root using the local Python environment (`data/cache/context/env/bin/python` or any Python 3.12+ environment with `geopandas`, `pyogrio`, `pyarrow`, `shapely`, `pyproj`, `pillow`, `rasterio`):

```sh
# Extract La Carolina (281119) from the default offline GeoPackage into a ready-to-share ZIP:
python -m pipeline.effis_export extract 281119

# Extract any other fire (e.g., A Rúa / Ourense, August 2025) to a custom path:
python -m pipeline.effis_export extract 278475 --out data/cache/effis-export/effis-278475.zip

# Extract directly from the compact GeoParquet companion instead of the GeoPackage:
python -m pipeline.effis_export extract 278475 --source data/cache/effis-export/effis-perimeters.parquet

# Extract as an unpacked folder instead of a ZIP (or omit local scene assets with --no-scenes):
python -m pipeline.effis_export extract 281119 --format dir --out /path/to/effis-281119
```

### Contents of an extracted case (`effis-<id>.zip`)

| File inside ZIP | Always present? | Description |
|---|---|---|
| `perimeter.geojson` | Always | Intact unsimplified WGS84 (`EPSG:4326`) MultiPolygon + all 52 EFFIS/derived/FIRMS summary properties (explicit JSON `null` vs `0`). |
| `daily.csv` | Always | Complete UTC calendar table covering **every day** from `start_date - 7 days` through `end_date` inclusive, **including zero-detection days**. On complete records (`firms_available=true`), zero-detection days carry explicit `0` counts and empty (`NULL`) timestamps/peak FRP. On incomplete records (`firms_available=false`), every count and summary column is strictly empty (`NULL`), never `0`. |
| `detections.csv` | Complete records only (`firms_complete=true`) | All matched NASA FIRMS associations (31 columns: exact WGS84 coordinates, UTC minute, `day_offset`, `window_phase`, instrument, satellite, confidence, `low_confidence`, `frp_mw`, `valid_frp`, `bright_k`, `thermal_k`, `scan_km`, `track_km`, `daynight`, `version`, `fire_type`, `source_archive`, `shared_perimeter_count`, `shared_effis_ids`). Header + 0 data rows when a complete record has 0 matches. Omitted on incomplete records so unobserved windows are never misread as 0 detections. |
| `detections.geojson` | Complete records only (`firms_complete=true`) | GeoJSON `FeatureCollection` of exact WGS84 FIRMS point associations (`features: []` when 0 matches). |
| `by_satellite.csv` | Complete records only (`firms_complete=true`) | Per-day, per-satellite summary (detection counts, low-confidence count, valid FRP count, UTC span, peak FRP). |
| `scene/before.png`, `scene/after.png` (+ `.pgw`, `.prj`, `.png.aux.xml`) | When local scene exists (e.g. `281119`) | Byte-identical local Sentinel-2 L2A 10 m RGB crops with ESRI world files (`.pgw`), `.prj`, and GDAL PAM CRS sidecars (`.png.aux.xml`) so QGIS, GDAL, and ArcGIS Pro georeference them automatically in `EPSG:4326`. |
| `scene/weather.json`, `scene/weather_hourly.csv` | When local scene exists | Verbatim ERA5 hourly reanalysis JSON + clean tabular CSV with explicit units. |
| `scene/scene_index.json` | When local scene exists | Verbatim local scene provenance (`data/processed/effis-scenes/<id>/index.json`) with SHA-256 digests and STAC asset URLs. |
| `metadata.json` | Always | Full structured metadata: perimeter attributes, CORINE cover map, FIRMS linkage status/unavailability reason, relevant NASA FIRMS archive provenance, local scene metadata, licences, and full scientific caveats. |
| `README.txt` | Always | Plain-text analyst summary, numbers, caveats, and QGIS/Python instructions. |
| `LICENSES.txt` | Always | Consolidated upstream licences, credits, and verbatim EFFIS `readme.txt` notice. |
| `SHA256SUMS` | Always | SHA-256 checksums for every other file inside the ZIP (`shasum -a 256 -c SHA256SUMS`). |

---

## Worked example: La Carolina (`effis-281119.zip`)

`data/cache/effis-export/effis-281119.zip` (`285,789` bytes, SHA-256 `5e93dc97e239495dce10a7c5082fd20c3760408826e0399bb7a4d7b4e1439c3f`) packages **EFFIS 281119** (`Carolina, La`, province `Jaén`, country `ES`) using the exact local scene source `data/processed/effis-scenes/281119`:

- **EFFIS mapping record:** `FIREDATE = 2025-09-10 12:27:00`, `FINALDATE = 2025-09-10 12:27:00`, `LASTUPDATE = 2025-09-15 08:33:54.232674`, `CLASS = FireSeason`, `AREA_HA = 2` (source integer), `geometry_area_ha = 1.51270 ha` (EPSG:3035), `perimeter_m = 606.9 m` (WGS84 geodesic), 1 polygon component, 100% `OTHERNATLC` (CORINE), `PERCNA2K = 0.0%`.
- **FIRMS linkage (complete, explicit zero — zero fabrication):** `2025-09-10 <= 2025-12-31` and area ≥ 1 m², so `firms_complete = true` and `firms_status = "complete"`. **Zero (`0`)** MODIS/VIIRS `type=0` pixel centres fell inside the 1.51 ha scar across all 8 UTC calendar days (`2025-09-03` through `2025-09-10`). `daily.csv` contains all 8 rows with explicit `firms_detections = 0` and empty timestamps/peak; `detections.csv` has 0 data rows and `detections.geojson` has `features: []`. No thermal detections and no ignition hour are inferred or invented.
- **Local Sentinel-2 L2A imagery (`data/processed/effis-scenes/281119`):**
  - `scene/before.png` (`256×256` RGB, `128,093` bytes, SHA-256 `34332cd6ad94636195778a5d8e546dd2a3419f084e593679779b2e4d9781b4ab`): `S2A_30SVH_20250906_0_L2A` acquired `2025-09-06T11:10:49.178000Z`, `usableShare = 1.0` inside perimeter.
  - `scene/after.png` (`256×256` RGB, `137,185` bytes, SHA-256 `227ee9d715771edb7bc1dbac5451e2d97316ff93fd1f94312b4993026c992a24`): `S2C_30SVH_20250914_0_L2A` acquired `2025-09-14T11:10:49.471000Z`, `usableShare = 1.0` inside perimeter.
  - Both images ship with verified `.pgw` + `.prj` + `.png.aux.xml` sidecars matching `bbox = [-3.6336315742750886, 38.26898815608611, -3.6043358608508993, 38.29198492216588]` in `EPSG:4326` (verified via `rasterio.open` to `< 1e-9` deg with `CRS = EPSG:4326`). They bracket the surface change between 6 and 14 September 2025 and do **not** determine ignition time or field burn severity.
- **Local hourly ERA5 meteorology:** `scene/weather.json` and `scene/weather_hourly.csv` provide the 24 hourly UTC records for `2025-09-10` at ERA5 grid node `(38.25, -3.50)` via Open-Meteo (`temperature_2m`, `relative_humidity_2m`, `wind_speed_10m`, `wind_direction_10m`, `precipitation`).

---

## Verified coverage and reconciliation with `effis_profiles.py`

All counts were cross-checked independently against `pipeline/atlas/effis_profiles.py` and `data/cache/effis-profiles/{summary.json,profiles.jsonl,2016..2025.csv}` with **0 mismatches** across all 109,675 perimeters and all 656,813 FIRMS associations:

| Measure | Count | Notes / explicit semantics |
|---|---:|---|
| EFFIS perimeter records | **109,675** | All source IDs intact (2016-02-07 to 2026-12-11), 21,734,360 vertices unsimplified |
| Complete FIRMS window (`firms_complete = true`) | **89,485** | `end_date <= 2025-12-31` and EPSG:3035 planar area ≥ 1 m² |
| Complete with ≥ 1 FIRMS association | **49,314** | 47,703 linked in mapping interval; 5,271 linked in prior 7 days (3,660 in both; 1,611 prior-only; 44,043 interval-only) |
| Complete with explicit `0` FIRMS associations | **40,171** | Integer counts are explicit `0`; `firms_first_utc`, `firms_last_utc`, `firms_satellites`, `firms_peak_frp_mw` are `NULL` |
| Incomplete records (`firms_complete = false`) | **20,190** | All 14 `firms_*` summary fields are explicit `NULL`, never `0` |
| — `incomplete_post_cutoff` | **20,188** | `end_date > 2025-12-31` and valid area ≥ 1 m² |
| — `incomplete_degenerate_geometry` | **1** | EFFIS `227378` (2024-02-11, RS): area < 1 m²; raw geometry kept, `geometry_area_ha` / `perimeter_m` / FIRMS are `NULL` |
| — `incomplete_post_cutoff_and_degenerate_geometry` | **1** | EFFIS `558947` (2026-06-06, IT): area < 1 m² and post-cutoff; raw geometry kept, derived metrics & FIRMS are `NULL` |
| Total FIRMS associations | **656,813** | **631,365** in mapping interval + **25,448** in prior 7 days (100% WGS84 `covered_by` verified) |
| Distinct matched FIRMS observations | **656,775** | **38** observations fall inside 2 overlapping EFFIS perimeters simultaneously (**76** associations across 16 perimeters; flagged via `shared_perimeter_count` & `shared_effis_ids`) |
| By instrument | **582,614** VIIRS · **74,199** MODIS | Satellites: `N` (Suomi NPP) 319,275 · `N20` (NOAA-20) 263,339 · `Aqua` 37,233 · `Terra` 36,966 |
| By day / night (`daynight`) | **357,862** `D` · **298,951** `N` | All 656,813 rows have `fire_type = 0` (presumed vegetation fire) |
| Low-confidence FIRMS associations | **43,598** | VIIRS `confidence = 'l'` or MODIS `int(confidence) < 30` (retained and flagged) |
| Zero / negative FRP associations | **1,216** `frp_mw == 0.0` · **0** `< 0` | `valid_frp = (frp_mw >= 0)` retained explicitly |
| Missing CORINE land cover (`cover_available = false`) | **1,881** | All 9 CORINE percentage columns are explicit `NULL` together |
| Missing EFFIS `COUNTRY` | **3** | EFFIS `567112`, `574984`, `575246` (2026): `country_raw` and `country_iso2` are explicit `NULL` |
| Verbatim EFFIS `'N.A.'` strings | **37,133** `province` · **52,312** `commune` | Preserved verbatim (distinct from SQL `NULL`) |
| Source `AREA_HA = 0` | **1,142** | 1,140 valid sub-hectare polygons (positive `geometry_area_ha`) + 2 degenerate polygons (`geometry_area_ha IS NULL`) |
| Source `PERCNA2K > 100.0` | **5,014** | Upstream shapefile reaches up to `100.24557%`; preserved verbatim |

---

## Offline GIS and SQL schemas & examples

### GeoPackage layers and tables (`effis-firms-2016-2026.gpkg`)

1. **`effis_perimeters`** (`MULTIPOLYGON`, `EPSG:4326`, 109,675 rows, R-tree + B-tree indexes):
   - Keys & verbatim timestamps: `effis_id`, `effis_id_int`, `source_row_index`, `firedate_raw`, `finaldate_raw`, `lastupdate_raw`, `start_date`, `end_date`, `prior_window_start`, `mapping_days`, `fire_year`, `effis_class`.
   - Administrative fields: `country_raw` (nullable), `country_iso2` (`UK→GB`, `EL→GR`, `KS→XK`; nullable), `province`, `commune`.
   - Area & geometry: `source_area_ha` (verbatim integer), `geometry_valid_area`, `geometry_area_ha` (EPSG:3035, nullable), `perimeter_m` (WGS84 geodesic, nullable), `geometry_components`, `rep_lon`, `rep_lat`.
   - Land cover & Natura 2000: `cover_available`, `broadlea_pct`, `conifer_pct`, `mixed_pct`, `scleroph_pct`, `transit_pct`, `othernatlc_pct`, `agriareas_pct`, `artifsurf_pct`, `otherlc_pct` (all 9 nullable), `percna2k_pct`.
   - FIRMS completeness & summary: `firms_cutoff_date`, `firms_complete`, `firms_status`, `firms_detections_total`, `firms_detections_prior`, `firms_detections_interval`, `firms_days_total`, `firms_days_prior`, `firms_days_interval`, `firms_modis_count`, `firms_viirs_count`, `firms_low_confidence_count`, `firms_shared_matches`, `firms_first_utc`, `firms_last_utc`, `firms_satellites`, `firms_peak_frp_mw`, `has_local_scene`.
2. **`firms_associations`** (`POINT`, `EPSG:4326`, 656,813 rows, R-tree + B-tree indexes):
   - `association_id`, `effis_id`, `effis_id_int`, `source_row_index`, `acq_date`, `acq_time_hhmm`, `acquired_utc`, `day_offset`, `window_phase`, `longitude`, `latitude`, `instrument`, `satellite`, `satellite_name`, `confidence`, `low_confidence`, `frp_mw`, `valid_frp`, `bright_k`, `thermal_k`, `scan_km`, `track_km`, `daynight`, `version`, `fire_type`, `source_platform`, `source_year`, `source_archive`, `source_table`, `shared_perimeter_count`, `shared_effis_ids`.
3. **`firms_sources`** (attribute table, 28 rows): NASA FIRMS annual archive metadata (`source_archive`, `source_table`, `platform`, `year`, `url`, `archive_sha256`, `archive_bytes`, `parquet_sha256`, `parquet_bytes`, `total_rows`, `vegetation_rows`, `unique_rows`, `null_frp_rows`, `matched_associations`).
4. **`dataset_metadata`** (attribute table): embedded release tag, snapshot date, cutoff, SHA-256 digests, format decision, summary JSON, licences, caveats, and verbatim upstream `effis_layer/readme.txt`.

### Quick analytical queries (DuckDB / GeoParquet or SQLite / GeoPackage)

```sql
-- DuckDB on GeoParquet: complete Spanish records in 2025 distinguishing explicit 0 from NULL
SELECT
  firms_status,
  count(*) AS perimeters,
  count(*) FILTER (WHERE firms_detections_total = 0) AS explicit_zero_firms,
  count(*) FILTER (WHERE firms_detections_total IS NULL) AS null_firms,
  sum(firms_detections_total) AS total_associations
FROM read_parquet('data/cache/effis-export/effis-perimeters.parquet')
WHERE country_iso2 = 'ES' AND fire_year >= 2025
GROUP BY firms_status
ORDER BY firms_status;
```

```sql
-- Deduplicated distinct FIRMS detections for a country/year (avoiding double-counting shared observations)
SELECT
  count(*) AS total_associations,
  count(*) FILTER (WHERE shared_perimeter_count > 1) AS shared_associations,
  sum(1.0 / shared_perimeter_count) AS distinct_observations
FROM read_parquet('data/cache/effis-export/effis-firms.parquet')
WHERE source_year = 2025;
```

---

## Methodology and scientific caveats

1. **Spatial and temporal linkage rules:** Identical to `pipeline/atlas/effis_profiles.py`. Filtering and containment run strictly in **WGS84 (`EPSG:4326`)** using GEOS `covered_by` on exact FIRMS pixel centres against intact 2D EFFIS geometries (excluding the 2 degenerate polygons `< 1 m²` in EPSG:3035). The UTC date window spans **7 calendar days prior** to `FIREDATE[:10]` (`window_phase = "prior_7d"`, `day_offset ∈ [-7, -1]`) plus the **inclusive mapping interval** `[FIREDATE[:10], FINALDATE[:10]]` (`window_phase = "mapping_interval"`, `day_offset >= 0`), strictly bounded at cutoff **`2025-12-31`**.
2. **Product dates ≠ ignition or extinction:** `FIREDATE` and `FINALDATE` are satellite rapid-mapping product timestamps, not verified ignition or extinction times. Similarly, `rep_lon`/`rep_lat` are interior representative points for orientation only, never ignition locations.
3. **Zero detections ≠ no fire:** Small, short-lived, cloud-obscured, or low-intensity fires frequently have `0` matched FIRMS pixel centres (40,171 of 89,485 complete records, including La Carolina `281119`). Never fabricate detections or infer an ignition hour from EFFIS timestamps or before/after Sentinel-2 imagery.
4. **Explicit `NULL` on incomplete records:** Never coalesce `NULL` to `0` on the 20,190 incomplete records (`end_date > 2025-12-31` or degenerate `< 1 m²` geometry). Always filter on `firms_complete = true` (or `firms_status = 'complete'`) when computing detection rates.
5. **Non-stationarity of sensors and catalogues:** Local NASA FIRMS country archives cover MODIS Terra/Aqua (2016–2025), VIIRS Suomi NPP (2016–2025), and VIIRS NOAA-20 (**from `2018-04-01`** through `2025-12-31`), filtered to `type = 0` (presumed vegetation fire). NOAA-21 is not present. Compare rates within consistent sensor eras and instruments (MODIS ~1 km vs VIIRS ~375 m).
6. **Overlapping perimeters & shared thermal observations:** EFFIS can merge consecutive fires or emit overlapping polygons; 38 distinct FIRMS observations match two perimeters simultaneously (76 associations across 16 perimeters). Never sum FRP as released energy or sum EFFIS hectares across overlapping records without deduplication.
7. **Confidence scales:** MODIS reports integer confidence `0–100`; VIIRS reports categorical `l` / `n` / `h`. `low_confidence` flags VIIRS `'l'` and MODIS `< 30` while retaining all observations in counts.

---

## Release assets, provenance, and SHA-256 checksums

All deliverables under `data/cache/effis-export/` are strictly below 1.8 GB (`1,800,000,000` bytes) and ready for GitHub Release `atlas-effis-export-v1`:

| Asset | Size (bytes) | Size (MB) | SHA-256 |
|---|---:|---:|---|
| `effis-firms-2016-2026.gpkg` | 795,500,544 | 795.50 | `f00765c7adddf33cdf74a79e236c7566002937cd57d1b83000fcf35d1c463669` |
| `effis-perimeters.parquet` | 315,588,754 | 315.59 | `a0248f1f3480086b75ae4908edb88547a74511d41e6dd2ee5fcc522a8e23e6de` |
| `effis-firms.parquet` | 53,823,774 | 53.82 | `344225ae8a87e294706e072b4f71045c62457970ef3afd78657ba5e8556dff9a` |
| `effis-281119.zip` | 285,789 | 0.29 | `5e93dc97e239495dce10a7c5082fd20c3760408826e0399bb7a4d7b4e1439c3f` |
| `manifest.json` | 36,251 | 0.04 | `8236e6cf5b63f519c72120d116774ccfe49ff4cb9b676368793fbbc1a5c7e407` |
| `LICENSES.txt` | 6,968 | 0.01 | `c0bfea389e5789ed3188f2162ce11ff099a130f2f9b8a4f485053d50a736296a` |
| `README.txt` | 5,735 | 0.01 | `5e9cb89414d97abf176b8ff75fb22e6ea69a11641e0052429ad66fc2cb38c53d` |
| `SHA256SUMS` | 589 | <0.01 | Verifies all 7 files above |

### Upstream input provenance

- **EFFIS snapshot (`data/raw/spain-atlas/effis.zip`):** `262,968,285` bytes, SHA-256 `01211e2308df1fdeeb9a292af65551ea68fb8fa7e8e003a822f20681c6bce541` (`effis_layer/modis.ba.poly.shp`, 109,675 features).
- **NASA FIRMS local caches (`data/cache/chronicle/tables/*_YYYY.parquet`, 2016–2025):** 28 annual platform archives (`modis` 2016–2025: 74,199 matches; `viirs-snpp` 2016–2025: 319,275 matches; `viirs-jpss1` 2018–2025: 263,339 matches; total 656,813 matches). Full archive URLs, upstream ZIP SHA-256 digests, local Parquet SHA-256 digests, and row counts are recorded in `manifest.json` and the `firms_sources` table inside `effis-firms-2016-2026.gpkg`.
- **La Carolina local scene (`data/processed/effis-scenes/281119/`):** `before.png`, `after.png`, and `index.json` (hashes verified during extraction).

### Licences and attribution

- **EFFIS / WILDFIRE Database:** © European Union, 1995–2026, European Commission Joint Research Centre (JRC). Licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and the European Commission Reuse Decision (2011/833/EU); see [EFFIS data licence](https://forest-fire.emergency.copernicus.eu/about-effis/data-license). The verbatim upstream `effis_layer/readme.txt` notice is preserved in `LICENSES.txt` and `dataset_metadata`.
- **NASA FIRMS:** *We acknowledge the use of data and/or imagery from NASA's Fire Information for Resource Management System (FIRMS) (https://earthdata.nasa.gov/firms), part of NASA's Earth Science Data and Information System (ESDIS).*
- **Copernicus Sentinel-2 L2A (local scenes):** Contains modified Copernicus Sentinel data via Element 84 Earth Search.
- **Open-Meteo ERA5 (local scene weather):** Contains modified Copernicus Climate Change Service information, served via [Open-Meteo](https://open-meteo.com/en/licence) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Export pipeline code (`pipeline/effis_export/`):** MIT License (applies to pipeline code only and does not supersede upstream data licences).

---

## Rebuild, verify, and test offline

Using the pinned repository environment (`data/cache/context/env/bin/python`) from the repository root:

```sh
# 1. Full reproducible build (writes exclusively under data/cache/effis-export/)
data/cache/context/env/bin/python -m pipeline.effis_export build

# 2. Exhaustive independent audit (GPKG, GeoParquet equivalence, raw intact geometry,
#    all 656,813 covered_by checks, all 109,675 profiles.jsonl + 2016..2025.csv, effis-281119.zip)
data/cache/context/env/bin/python -m pipeline.effis_export verify

# 3. Verify standard checksum manifest
(cd data/cache/effis-export && shasum -a 256 -c SHA256SUMS)

# 4. Run unit, adversarial, and integration tests
data/cache/context/env/bin/python -m pytest -q pipeline/tests/test_effis_export.py
```

## Interactive satellite observations

The optional map edition uses the SHA-256 pinned `effis-firms.parquet` above. It holds 656,813 associations in 49,314 EFFIS records. Of these, 30,009 records have more than one UTC acquisition minute. The browser fetches one of 512 gzip files by numeric EFFIS ID modulo 512. Objects are keyed by the same ID. Each observation is an array of epoch minute, longitude, latitude, pixel FRP in MW, satellite and bit flags (1 low confidence, 2 shared across perimeters, 4 before the first mapping day). The browser checks counts against every day of the profile before displaying positions.

The mapped boundary stays fixed. Playback steps through observed minutes at constant screen intervals. Neither the sequence nor the illustrated edge estimates the front, ignition or fire duration. At [Losse](https://fireline-atlas.pages.dev/?case=effis-14935) the four VIIRS observations belong to one minute and three are flagged low confidence. The map groups them without a playback control.

Use a new empty output directory and a full data build with the original profiles. The second command packs the edition locally.

```sh
python -m pipeline.effis_export.map_passes data/cache/effis-map frontend/dist/atlas/effis-profiles
python -m distribution.edition pack data/cache/effis-map
```

The public companion edition is `003107ed6e0b59d941564890e8ec6b1dc7e1c7165003fb394c09c4a8e1ae30fe`. Without network access the original daily profiles remain available in a complete offline installation.
