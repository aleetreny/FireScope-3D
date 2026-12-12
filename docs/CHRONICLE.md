# Reconstruct a fire from dated evidence

[Open the Ourense example](https://aleetreny.github.io/fireline-atlas/?case=21391187&gy=2025) · [Download the worked case](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-chronicle-v2/event-2025-21391187.zip) · [Native dates and QA](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-chronicle-v2) · [Annual checksums and denominators](../data/processed/chronicle/index.json)

The practical question for an analyst or instructor is which parts of a mapped burn can be dated, what satellites detected during those days and where sources disagree. Everything here is retrospective. This edition covers every annual record of the specified JRC archive. It cannot describe every fire on Earth, establish cause, guide emergency response or reconstruct the path of a flame front.

**Edition 2.** Select a global record and download its daily CSV from the case panel. It includes days without new evidence. For the version with uncertainty, pixel-level observations and GIS files use the Python exporter below. The [unchanged FIRMS files and source crosswalks](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-chronicle-v1) remain available at their original URLs. There is no need to fetch them all.

## Walk through the example

GlobFire 2025/21391187 in north-west Spain reports 37,992 ha over 13–26 August. Open the case and move through the calendar. In the download, join `daily.csv` to the cell layer using the date. In QGIS use `days.tif` for a map of the whole footprint, `cells.geojson` for the individual cells and `detections.geojson` for thermal observations. The zero-based cell ordinal joins the two point layers.

* All 1,767 cells have a compatible estimate across 12 distinct dates. The reported uncertainty ranges from one to seven days with a median of three. Thirteen cells were contextually relabeled. The original geographic edition had 97 gaps here. All 1,670 previously dated cells agree.
* The largest estimated daily addition is 677 cells on 17 August. The 1,697 thermal matches that day span four platforms. The strongest individual pixel in this event comes on a different day, 18 August. Neither statistic measures front velocity.
* On 23 and 25 August there are three and one thermal matches respectively without additional dated cells. The observation types answer different questions.
* EFFIS 278475 lists A Rúa in Ourense, 14–28 August. Its mapped polygon overlaps this record with intersection over union 0.884. A second polygon also intersects. The source dates and amounts are retained separately. This match does not certify equivalence to a named incident or the original Larouco study.

## Coverage of this edition

| Unit | Count | Meaning |
|---|---:|---|
| GlobFire records | 12,567,011 | All 24 annual registers from 2002 through 2025 |
| Two or more distinct estimated dates | 10,607,050 | Spatial progression can be studied at day resolution, subject to gaps |
| Exactly one estimated date | 1,959,957 | One dated view |
| No compatible date | 4 | All their cells have conflicting dates and they lack matched thermal samples |
| All event cells dated | 12,547,078 | 10,587,479 also have multiple dates |
| Unique compatible cell dates | 424,455,878 | Of 424,565,217 event cells. Another 109,339 have conflicting dates and zero have no eligible sample |
| Thermal associations | 143,384,347 | Across 5,876,493 records and 12,694,421 event-days. 5,559,554 of those records have multiple burn dates |
| Distinct matched thermal measurements | 143,276,817 | Deduct 107,530 excess links for 107,527 shared measurements, including cross-year overlaps |
| Conservative comparison subset | 5,430,270 | Multiple dates, every cell dated, at least one thermal observation above the low confidence class and no shared thermal match |

The comparison subset is selected for completeness and has no guarantee of representativeness. Large polygons are less likely to have every cell dated. The [breakdown by year and size](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-chronicle-v2/coverage.csv) uses lower-inclusive thresholds of 0, 200, 1,000 and 10,000 ha. Sums of reported hectares can double-count overlapping products. Compare coverage in the same period and sensor era before comparing observations across regions.

### What changed since the geographic edition?

Every one of the 424,565,217 event cells is retained, including re-used locations across years. The native data yield one eligible day for 30,645,651 of the 30,654,434 cells that had no observation. The other 8,783 have multiple eligible dates. Of the original singly dated cells, 393,810,088 agree, 86 change date and none lose their date. Another 53 previous conflicts resolve to one day. The number of records with multiple dates increases by 249,899. The four cases without any unambiguous dates are 2005/3730379, 2006/4938035, 2014/12135916 and 2021/17763560.

[Inspect the alternatives](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-chronicle-v2/date-review.zip) using `year`, `event` and `ordinal`. This register includes all remaining conflicts, changed dates and resolved conflicts. Each row represents a candidate, including its reported uncertainty and quality. A daily estimate cannot resolve sub-daily progression. Differences between editions reflect a change in sampling an underlying product. They do not demonstrate a gain in predictive accuracy.

## Choose evidence before downloading

Open [catalogue.parquet](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-chronicle-v2/catalogue.parquet) in a GeoParquet reader or use DuckDB. Points represent the JRC polygon and have approximate Natural Earth country labels. They do not locate ignitions. Use both `year` and `event` as keys, including for a record extending into January. For example, the following selects a source-defined Spanish comparison set.

```sql
SELECT year, event, start, end_date, ha, mapped_days,
       dated_cells, cells, modis_matches, viirs_matches, low_confidence
FROM read_parquet('catalogue.parquet')
WHERE country = 'ES' AND mapped_days >= 2 AND dated_cells = cells
  AND thermal_matches > low_confidence AND shared_matches = 0
ORDER BY ha DESC, year, event
LIMIT 20
```

| Download | What to use it for |
|---|---|
| `catalogue.parquet` | Location, area, start/end dates, cell/date status, mean and maximum reported date uncertainty, shortened and relabeled cell counts, thermal evidence, confidence and sharing flags |
| `qa-YYYY.bin` | Native date uncertainty and raw QA for one event year. The exporter retrieves this file automatically |
| `date-review.zip` | Candidate dates for ambiguous cells and discrepancies with earlier estimates |
| `native-sources.zip` | Granule names, original file lengths, SHA-256 of the exact prefixes and results of independent full-file checks |
| `instruments.parquet` | Per-event and satellite count, UTC acquisition bounds, number of days, low-confidence count, negative FRP count and peak valid single pixel in MW at source precision |
| `2002.parquet` through `2025.parquet` | All linked thermal observations by event start year. Fields include annual zero-based cell index, day offset, UTC timestamp, coordinates, satellite, instrument, confidence, product version, scan/track, brightness channels, day/night and FRP |
| `quality.zip` | Global counts of distinct type 0 measurements per satellite and archive day, plus exact measurements linked to several events and all candidate IDs. A day with no such entries may predate service or have missing data |
| `overlap.zip` | All 109,675 EFFIS IDs with names and source dates, plus 11,563 candidate pairs for 10,467 EFFIS records. Retains unmatched and many-to-many cases |
| `days.zip` and `signals.zip` | Web derivatives, keyed to [point order](ATLAS_DATA.md) and [full geometry](GLOBAL_GEOMETRY.md). See the [binary specification](ATLAS_LAB_CONTRACT.md#worldwide-cell-dates-fireline-atlas-chronicle) |
| `sources.zip` | NASA inventory, country CSV sizes and row counts, remote paths and hashes for the 6,912 UMD monthly windows and 48 FIRMS archives, plus hashes for JRC input files |
| `SHA256SUMS` | Byte checksums for all other assets in the release |

Download `instruments.parquet`, `2002.parquet` through `2025.parquet`, `quality.zip`, `overlap.zip`, `signals.zip` and `sources.zip` from [edition 1](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-chronicle-v1). The other files come from [edition 2](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-chronicle-v2). Each edition has its own checksums. The release manifest calls these bases `thermalDownload` and `download` respectively.

For a single case, use Python 3.12 or 3.13 in this checkout. The exporter reads the staged annual assets or fetches those four year-specific files from Pages and verifies hashes. It also retrieves one annual quality file from the scientific release. The optional flag retrieves the selected annual Parquet and the two small quality and overlap archives. The output defaults to `data/cache/chronicle/event-2025-21391187.zip`.

```sh
python -m pip install -r pipeline/chronicle/requirements.txt
python -m pipeline.chronicle.case 2025 21391187 --detections
python -m pipeline.chronicle.case 2025 20997278 --candidates --detections
```

Use `--candidates` to include the [alternative dates and coincident thermal observations](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-date-support-v1) for each cell with more than one plausible date. In the [downloadable example](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-date-support-v1/event-2025-20997278.zip), join `date-candidates.csv` to `cells.geojson` by zero-based ordinal and check the grid key. The number of candidate rows appears in `event.json` as `alternative_dates`. For zero conflicts, this count is zero and the archive omits the CSV. The export preserves all plausible dates and leaves the cell unresolved even when a thermal pixel coincides with only one day.

The ZIP adds daily median uncertainty and counts of cells with a shortened observation period or contextual relabeling. It includes a GeoJSON point per cell with the uncertainty and raw QA. The CSV includes calendar days without detections or dated cells. Empty timestamps and peaks indicate missing evidence. The raster uses MODIS sinusoidal metres on a sphere of radius 6,371,007.181 m. Codes 0–253 count days since the source start, 254 means conflict, 255 means unresolved and 65535 denotes exterior. The cell point layer remains available when crossing the date line makes a contiguous raster impractical. An export with individual measurements adds per-satellite daily summaries, alternate event links and EFFIS candidates where present.

## Source interpretation and controls

**Perimeters and estimated days.** Credit the European Commission JRC [GWIS GlobFire edition](https://gwis.jrc.ec.europa.eu/apps/country.profile/downloads), NASA MODIS and University of Maryland [MCD64A1 Collection 6.1](https://lpdaac.usgs.gov/documents/1006/MCD64_User_Guide_V61.pdf). Both derive from the same underlying burned-area product. These dates provide a reconstruction, never independent validation of GlobFire. The source-defined events can group several ignitions or separate an incident. The final outlines and date windows encode future information. Exclude these layers from as-of features, training labels for real-time availability and operational skill claims.

The producer rasterizes native sinusoidal cell boundaries by scanline, checking holes and integer polygon area. Thirteen antimeridian exceptions have separate geometry. For each cell, index the original NASA [MCD64A1.061](https://doi.org/10.5067/MODIS/MCD64A1.061) HDF4 Burn Date, Burn Date Uncertainty and QA fields by tile and row/column. Keep positive day-of-year values within the product month and the event's closed date window, including subsequent months where necessary. Multiple dates remain a conflict. No resampling or filling is applied. Day-of-year values describe the product estimate. Keep the final source hectares separate.

Monthly demand covers 31,453 distinct granules in 198 tiles. The producer checks the file names and lengths against the [UMD archive](https://modis-fire.umd.edu/ba.html) and uses [Microsoft Planetary Computer](https://planetarycomputer.microsoft.com/api/stac/v1/collections/modis-64A1-061) as a second source of identical granules. This build retains 7,921,904,189 bytes of prefixes covering the required data from files totaling 89,910,839,357 bytes. It validates the HDF4 layout, compression headers, zlib checksums and dimensions. SHA-256 in `prefixes.json` covers the stored prefix only. Full-file reference reads via PyHDF agree on all three arrays at every pixel in one file per year. This verifies decoding on a sample. It cannot validate the satellite classification.

**Product uncertainty.** The raw uncertainty is measured in days, not a calibrated confidence interval or a spatial error bound. Among compatible unambiguous cells, the median is one day, the 95th percentile four days and the maximum 60 days. Of these, 184,299 have QA bit 2 set (shortened mapping period) and 13,437,489 have bit 3 set (contextual relabeling). Bits count from zero. Bits 0 and 1 are required for all accepted dates. Remove or stratify these flags explicitly when comparing cases. Local timing can remain highly uncertain even for records with complete date coverage.

**Thermal evidence.** We acknowledge NASA FIRMS, part of NASA EOSDIS LANCE, for the [annual country files](https://firms.modaps.eosdis.nasa.gov/country/). This snapshot contains all 10,095 listed CSV members of MODIS Terra/Aqua (2000–2025), VIIRS Suomi NPP (2012–2025) and NOAA-20 (2018–2025). The archive checks sizes and provider SHA-256, reads each member through its ZIP CRC and reconciles 548,501,203 rows. Of 515,029,947 presumed vegetation observations (`type=0`), eight are duplicates across all parsed fields. Other types remain counted in the input audit. The two earliest MODIS years predate the event register. Country files can omit places outside their boundaries. They are not a complete record of every active fire or every satellite.

An association requires the pixel centre to lie in an event cell and the UTC calendar day to fall within the closed event window. Detection does not establish attribution. This excludes nearby pixels and detections before or after the estimated dates. The first and last observed minutes do not measure burning duration. Acquisition times in Parquet are UTC without a stored timezone. Confidence is instrument specific. We flag VIIRS `l` and MODIS values below 30, retaining them in the count. There are 13,602,018 such links and 125,300 events with only low confidence matches. The 362 negative FRP values stay in the archive and are excluded from peak calculations. Web peaks round to whole MW. A rounded zero can represent a small positive value. Compare the per-instrument tables, since MODIS and VIIRS have different footprints, spectral bands, pass times and sensitivity. Never sum FRP as energy or interpret changes in raw counts as a climate trend.

**EFFIS.** Derived from EFFIS/WILDFIRE Database © European Union 1995–2026, European Commission JRC. [Reuse terms](https://forest-fire.emergency.copernicus.eu/about-effis/data-license) and [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Intersect original mapped geometries in EPSG:3035. Retain at least 1 m² of shared area and at most seven days between date windows. In 8,799 pairs the reported dates overlap. A separate flag requires overlapping dates, intersection over union ≥0.5 and a unique qualifying partner on both sides. Exactly 2,958 pairs pass this descriptive screen. Keep all candidates and original catalogue identities. The 20,187 records outside the common years cannot be interpreted as missed matches. This threshold has not been validated against incident identity.

## Rebuild or audit

The standard website build fetches hashes pinned in the staging script. `python -m pipeline.chronicle.validate` reads all staged date and thermal files, recomputes annual coverage and checks bounds, ordering and hashes. The full offline producer uses a clean cache, a C++17 compiler, [annual shapes and points](GLOBAL_GEOMETRY.md), the original EFFIS archive in `data/cache/context/effis_layer.zip` and the public UMD SFTP access described in the NASA user guide. Provide its archive password through `UMD_ARCHIVE_PASS`. The host public key is pinned. Use a new cache when changing source versions.

```sh
python -m pipeline.chronicle.acquire
python -m pipeline.chronicle.umd
python -m pipeline.chronicle.grid
python -m pipeline.chronicle.burn
years=$(seq 2002 2025)
python -m pipeline.chronicle.timeline $years
python -m pipeline.chronicle.thermal prepare 2000 2001
python -m pipeline.chronicle.thermal link $years
python -m pipeline.chronicle.signals $years
python -m pipeline.chronicle.quality $years --report
python -m pipeline.chronicle.overlap
python -m pipeline.chronicle.publish
python -m pipeline.chronicle.native --inventory-only
python -m pipeline.chronicle.native_mirror
python -m pipeline.chronicle.native
python -m pipeline.chronicle.native_series
python -m pip install pyhdf==0.11.7
python -m pipeline.chronicle.native_check
python -m pipeline.chronicle.native_review
python -m pipeline.chronicle.native_publish
python -m pipeline.chronicle.case 2025 21391187 --detections --out data/cache/chronicle/native/event-2025-21391187.zip
python -m pipeline.chronicle.audit
node frontend/scripts/atlas-data.mjs
python -m pipeline.chronicle.check_exports
```

Run the block in Bash from the project root. The independent audit checks every annual observation against the original event ID, grid key, day offset, count and first/last minute. The final test exports 26 real cases, including all 13 antimeridian exceptions, a leap day, a cross-year record, high latitudes, ambiguous attribution, observation gaps, all four records with only conflicting dates and the worked example. It checks cell positions, every calendar row, sensor flags, confidence and raster counts against the catalogue and native grid. Use `--frozen` on the original release cache to additionally require exact identity with the [published SHA-256 manifest](chronicle/SHA256SUMS). The 13 antimeridian records have multiday data in the export and a final outline fallback in the browser. The screen subset is reproducible from the catalogue query by dropping the country clause and limit. Different compression library versions can alter byte checksums. The published manifest identifies this frozen edition.

## When more than one date fits

[Download all 218,684 alternatives with their FIRMS evidence](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-date-support-v1/candidate-evidence.parquet) · [Counts and checksums](../data/processed/modis-audit/candidate-evidence.json)

Across 19,933 events, 109,339 event cells have two or more compatible MODIS dates. We reprojected the centres of the already linked FIRMS observations to the native grid, requiring the same event, grid key and exact candidate UTC day. We independently checked each count by annual cell index and date against the 24 thermal tables.

| Candidates with same-day evidence for a cell | All instruments, all confidence classes | VIIRS nominal or high confidence |
|---|---:|---:|
| Exactly one date | 9,406 | 6,815 |
| Multiple dates | 169 | 98 |
| No dates | 99,764 | 102,426 |

For example, [event 20997278](https://aleetreny.github.io/fireline-atlas/?case=20997278&gy=2025) has two dates for cell ordinal 664. The 5 January candidate has no coincident samples and the 2 February candidate has one qualifying VIIRS sample. Both remain in the file. A nearby active fire can affect a coarse pixel and a cloud can obscure an overpass. The earlier years also lack VIIRS. MODIS active fire observations contribute to MCD64A1 itself, so the combined counts are unsuitable for independent validation. No candidate is promoted to a known date or used to estimate an hourly front.

The table is keyed by `start_year`, `event`, `ordinal` and `candidate_date`. The shared `viirs_support` label describes how many candidate dates have qualifying observations. Read `viirs_nh` on the individual row to see which date they concern. `same_day` includes all confidence classes. `first_utc`, `last_utc` and `peak_pixel_mw` are null when no observation matches. Rebuild with `python -m pipeline.chronicle.world_conflicts --heat PATH_TO_V1_ANNUAL_PARQUETS --review PATH_TO_V2_DATE_REVIEW_ZIP`.
