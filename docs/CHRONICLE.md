# Reconstruct a fire from dated evidence

[Open the Ourense example](https://aleetreny.github.io/fireline-atlas/?case=21391187&gy=2025) · [Download the worked case](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-chronicle-v1/event-2025-21391187.zip) · [All data](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-chronicle-v1) · [Annual checksums and denominators](../data/processed/chronicle/index.json)

The practical question for an analyst or instructor is which parts of a mapped burn can be dated, what satellites detected during those days and where sources disagree. Everything here is retrospective. This edition covers every annual record of the specified JRC archive. It cannot describe every fire on Earth, establish cause, guide emergency response or reconstruct the path of a flame front.

## Walk through the example

GlobFire 2025/21391187 in north-west Spain reports 37,992 ha over 13–26 August. Open the case and move through the calendar. In the download, join `daily.csv` to the cell layer using the date. In QGIS use `days.tif` for a map of the whole footprint, `cells.geojson` for the individual cells and `detections.geojson` for thermal observations. The zero-based cell ordinal joins the two point layers.

* The map dates 1,670 of 1,767 cells across 12 distinct dates. The remaining 97 have no compatible observation. The final outline retains them.
* The largest estimated daily addition is 631 cells on 17 August. The 1,697 thermal matches that day span four platforms. The strongest individual pixel in this event comes on a different day, 18 August. Neither statistic measures front velocity.
* On 23 and 25 August there are three and one thermal matches respectively without additional dated cells. The observation types answer different questions.
* EFFIS 278475 lists A Rúa in Ourense, 14–28 August. Its mapped polygon overlaps this record with intersection over union 0.884. A second polygon also intersects. The source dates and amounts are retained separately. This match does not certify equivalence to a named incident or the original Larouco study.

## Coverage of this edition

| Unit | Count | Meaning |
|---|---:|---|
| GlobFire records | 12,567,011 | All 24 annual registers from 2002 through 2025 |
| Two or more distinct estimated dates | 10,357,151 | Spatial progression can be studied at day resolution, subject to gaps |
| Exactly one estimated date | 2,189,332 | One dated view |
| No compatible date | 20,528 | 3,375 have thermal evidence, 17,153 have neither type of time evidence |
| All event cells dated | 7,942,663 | 6,389,380 also have multiple dates |
| Unique compatible cell dates | 393,810,174 | Of 424,565,217 event cells. Another 100,609 have conflicting dates and 30,654,434 have no eligible sample |
| Thermal associations | 143,384,347 | Across 5,876,493 records and 12,694,421 event-days. 5,492,287 of those records have multiple burn dates |
| Distinct matched thermal measurements | 143,276,817 | Deduct 107,530 excess links for 107,527 shared measurements, including cross-year overlaps |
| Conservative comparison subset | 2,673,172 | Multiple dates, every cell dated, at least one thermal observation above the low confidence class and no shared thermal match |

The subset is a transparent filter, not a representative sample. Large polygons are less likely to have every cell dated. The [breakdown by year and size](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-chronicle-v1/coverage.csv) uses lower-inclusive thresholds of 0, 200, 1,000 and 10,000 ha. Sums of reported hectares can double-count overlapping products. Compare coverage in the same period and sensor era before comparing observations across regions.

## Choose evidence before downloading

Open [catalogue.parquet](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-chronicle-v1/catalogue.parquet) in a GeoParquet reader or use DuckDB. Points represent the JRC polygon and have approximate Natural Earth country labels. They do not locate ignitions. Use both `year` and `event` as keys, including for a record extending into January. For example, the following selects a source-defined Spanish comparison set.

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
| `catalogue.parquet` | Location, area, start/end dates, cell/date status, thermal counts, confidence and sharing flags for every record |
| `instruments.parquet` | Per-event and satellite count, UTC acquisition bounds, number of days, low-confidence count, negative FRP count and peak valid single pixel in MW at source precision |
| `2002.parquet` through `2025.parquet` | All linked thermal observations by event start year. Fields include annual zero-based cell index, day offset, UTC timestamp, coordinates, satellite, instrument, confidence, product version, scan/track, brightness channels, day/night and FRP |
| `quality.zip` | Global counts of distinct type 0 measurements per satellite and archive day, plus exact measurements linked to several events and all candidate IDs. A day with no such entries may predate service or have missing data |
| `overlap.zip` | All 109,675 EFFIS IDs with names and source dates, plus 11,563 candidate pairs for 10,467 EFFIS records. Retains unmatched and many-to-many cases |
| `days.zip` and `signals.zip` | Web derivatives, keyed to [point order](ATLAS_DATA.md) and [full geometry](GLOBAL_GEOMETRY.md). See the [binary specification](ATLAS_LAB_CONTRACT.md#worldwide-cell-dates-fireline-atlas-chronicle) |
| `sources.zip` | NASA inventory, country CSV sizes and row counts, remote paths and hashes for the 6,912 UMD monthly windows and 48 FIRMS archives, plus hashes for JRC input files |
| `SHA256SUMS` | Byte checksums for all other assets in the release |

For a single case, use Python 3.12 or 3.13 in this checkout. The exporter reads the staged annual assets or fetches those four year-specific files from Pages and verifies hashes. The optional flag retrieves the selected annual Parquet and the two small quality and overlap archives. The output defaults to `data/cache/chronicle/event-2025-21391187.zip`.

```sh
python -m pip install -r pipeline/chronicle/requirements.txt
python -m pipeline.chronicle.case 2025 21391187 --detections
```

The CSV includes calendar days without detections or dated cells. Empty timestamps and peaks indicate missing evidence. The raster uses MODIS sinusoidal metres on a sphere of radius 6,371,007.181 m. Codes 0–253 count days since the source start, 254 means conflict, 255 means unresolved and 65535 denotes exterior. The cell point layer remains available when crossing the date line makes a contiguous raster impractical. An export with individual measurements adds per-satellite daily summaries, alternate event links and EFFIS candidates where present.

## Source interpretation and controls

**Perimeters and estimated days.** Credit the European Commission JRC [GWIS GlobFire edition](https://gwis.jrc.ec.europa.eu/apps/country.profile/downloads), NASA MODIS and University of Maryland [MCD64A1 Collection 6.1](https://lpdaac.usgs.gov/documents/1006/MCD64_User_Guide_V61.pdf). Both derive from the same underlying burned-area product. These dates provide a reconstruction, never independent validation of GlobFire. The source-defined events can group several ignitions or separate an incident. The final outlines and date windows encode future information. Exclude these layers from as-of features, training labels for real-time availability and operational skill claims.

The producer fills native sinusoidal cell boundaries by scanline, checking holes and the integer polygon area. Thirteen antimeridian exceptions use cell-centre containment after unwrapping. Their original WKB is preserved and the web view can fall back to the outline. The producer loads a geographic BurnDate layer for each of 24 windows in each month. It verifies the transform or orthogonal vector grid and the day-of-year range. Geographic spacing is 0.00439453125°. For each burned geographic pixel **project its own centre to a native cell**, deduplicate identical cell and date pairs across windows and retain dates inside the recorded event interval, including the following year where needed. Sampling in the opposite direction can assign the date of a neighbouring cell, especially at high latitudes. The geographic product skips some native rows and areas including latitudes above 70° N. No interpolation fills gaps. The edition ends in December 2025. Estimated dates have no minute-level meaning, error distribution or release time in this derivative. Report fractions against all cells and keep the final source hectares separate.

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
python -m pipeline.chronicle.audit
node frontend/scripts/atlas-data.mjs
python -m pipeline.chronicle.check_exports
```

Run the block in Bash from the project root. The independent audit checks every annual observation against the original event ID, grid key, day offset, count and first/last minute. The final test exports 22 real cases, including all 13 antimeridian exceptions, a leap day, a cross-year record, high latitudes, ambiguous attribution, observation gaps, a thermal-only event and the worked example. It checks cell positions, every calendar row, sensor flags, confidence and raster counts against the catalogue and native grid. Use `--frozen` on the original release cache to additionally require exact identity with the [published SHA-256 manifest](chronicle/SHA256SUMS). The 13 antimeridian records have multiday data in the export and a final outline fallback in the browser. The screen subset is reproducible from the catalogue query by dropping the country clause and limit. Different compression library versions can alter byte checksums. The published manifest identifies this frozen edition.
