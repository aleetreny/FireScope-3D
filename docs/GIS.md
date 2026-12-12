# Fireline Atlas · GIS edition with revised Sentinel-2 offsets

[Download fireline-gis.zip](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-lab-v2.1/fireline-gis.zip) and extract it locally. This is the historical record of selected fires. Use the [research notes](ATLAS_LAB.md) for the study design, data licences and attribution. The [base data](ATLAS_DATA.md) and [source catalogue](EURO_ATLAS.md) document their limitations. Credit the original data producers in all exports. The web application does not require this archive.

## Open a study

Add `fireline.gpkg` in QGIS. The five layers use WGS84 longitude and latitude.

- `study_locations` has 286 records. An ID such as `pt-081` connects a map record to its folder under `context`. The point locates a study and need not be the ignition.
- `dated_progressions` includes the 1,348 dated boundaries for the 258 European and Mediterranean records with terrain and weather summaries. Filter by `study_id`, then use the temporal controller with `observed_utc`. Reported polygon hectares and the area measured from a simplified display polygon may differ. Boundary length includes inner rings.
- `gofer_combined` has 20,302 hourly satellite-derived polygons for 28 California wildfires. `ha` is the reported area in hectares, `fperim` the reported perimeter in km. GOFER observations are retrospective estimates. Do not pool them with manually timed progressions.
- `thermal_detections` contains one row per distinct output tuple of UTC acquisition time, coordinates, FRP in MW, instrument, platform and confidence. `study_ids` lists the comma-separated study windows containing the tuple. Repeated windows do not create new observations. Observations in the vicinity may be unrelated to the studied incident. Confidence categories differ by instrument.
- `cems_deliveries` locates 480 products by AOI centre. Use `product` to open the corresponding file in `deliveries`. The centre represents an area of interest and need not intersect the fire. Acquisition and delivery clocks use UTC.

Time filters apply to recorded estimates, not to the unknown instant when any particular cell first burned. Multiple temporal polygons overlap. Display the latest available geometry at each step and avoid summing cumulative areas.

## Evidence rasters

- `context/{id}/terrain.tif` is the elevation grid in metres. Pixel centres correspond to mesh vertices, so its geographic extent is half a sample larger on either side than the colour image.
- `before.jpg` and, where available, `after.jpg` include matching world files and projections. If a reader does not recognise the projection sidecar, use EPSG:4326. Read the corresponding JSON for the actual date or the list of contributing dates. Do not extract reflectance from the displayed colours.
- `cover_2021.tif` is a categorical derivative of ESA WorldCover v200. Zero indicates no observation. Codes are 10 trees, 20 shrubs, 30 grassland, 40 crops, 50 built, 60 sparse or bare, 70 snow or ice, 80 water, 90 wetland, 95 mangrove and 100 moss or lichen.
- `dnbr.tif` is signed before-minus-after NBR multiplied by 10,000. Exclude −32768 and divide the remaining values by 10,000. Interpret with the valid fraction in `spectral.json`. A change in the index can have several causes. The release does not assign field severity.
- `weather.json` records the hourly ERA5 time series and grid point. `thermal_sources.json` identifies the NASA FIRMS input archives and hashes.

## Reproduce a comparison

All issued probabilities are experimental. Only CEMS delivery grids are inputs to the historical evaluation. Look up the horizon, origin, target, activation and split in `benchmark.json`. Load the matching files under `issued` and `verification`. Both use the origin's local equal-area projection and exactly the same 120 m grid. Reproject other layers for display only.

The first three bands hold persistence, radial and tree probabilities. Additional bands, when available, hold delayed persistence and delayed trees. A value of −1 indicates an unavailable prediction. In the verification grid and the independently georeferenced delivery files, 0 is unanalysed, 1 is analysed outside the mapped burn and 2 is mapped burn. Never score the zeros as negative labels.

For a direct comparison, retain cells with predictions from both methods and verification codes 1 or 2. Compute the mean of squared differences between probability and the indicator of code 2. Average pairs within an activation first. See the [protocol](LAB_PROTOCOL.md) for the full-domain uncertainty bounds and the separate calibration experiment. The envelope did not achieve its nominal coverage in held-out 12 h tests.

The [radiometric revision](SPECTRAL_REVISION.md) updates four NBR comparisons. The archive includes a `SHA256SUMS` file to verify its contents. Regenerate using `python -m pipeline.lab.gis` after building the [research snapshot](ATLAS_LAB.md), including the original GOFER archive. The numerical arrays, image world files, layer counts, geometry validity and SQLite integrity are checked during export.
