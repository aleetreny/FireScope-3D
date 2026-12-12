# Fireline Atlas research assets

This contract is additive. All paths follow the existing static `atlas/` prefix. No credentials or backend are required. Missing keys or null mean unavailable. Research layers are retrospective. The forecasts in the evaluation archive are separate.

## Context for every research record

Use `lab/index.json` keyed by the 258 existing research IDs. The value has booleans `analysis`, `imagery`, `after`, `land`, `thermal` as each asset becomes available. A missing index should degrade to existing data.

For each `lab/{id}/` the original `context/{id}.json` bbox **[west,south,east,north]** applies to every raster. All are north-up, georeferenced in lon/lat, matching the original mesh and the imagery divider.

- `surface.jpg` when imagery is true. A real RGB satellite scene. For older fires it can be a later reference scene. Use the actual date and relation from analysis.image.
- `after.jpg` when after is true. Paired with surface.jpg only when the metadata represents opposite sides of the recorded dates.
- `landcover.png` when land is true. Single-band 768² ESA WorldCover 2021 v200 with the original categorical codes. 10 trees, 20 shrubs, 30 grass, 40 crops, 50 built, 60 bare, 70 snow, 80 water, 90 wetland, 95 mangrove, 100 moss/lichen, 0 unavailable. Fixed reference year, unrelated to timing of burning.
- `analysis.json` when analysis is true. `{image?:{date,source,coverage,relation,products},after?:{...},terrain:{minM,maxM,meanM,meanSlopeDeg},steps:[{time,ha,deltaHa,intervalH,meanSlopeDeg,meanElevationM,perimeterKm,windKmh,windFromDeg,tempC,rhPct,rainMm,coverPct}],source,thermal?:[...]}`. Same ordered steps as the source. Values are numbers or null, coverPct is a dictionary with class name and percentage of pixels with known cover inside the mapped extent. Elevation, slope and perimeter are measured from the displayed mapping and DEM. Wind, temperature, rain and humidity are hourly ERA5 reanalysis. Delta is net mapped change, never local flame speed. Surface relation is `before` or `reference`. Each thermal record is `[UTC_ISO, lon, lat, FRP_MW, sensor, satellite, confidence]` from FIRMS. Detections are inside the viewport over the case period, not assigned to a fire. Never reveal future detections as observations at an earlier cursor time.
- Existing `context` files remain unchanged. The original 18 pairs remain available.

## Historical evidence evaluation

`lab/benchmark.json` is a separate experiment on CEMS v1 map deliveries. Its cases must never be confused with the MedEU or PT episodes. `{status,scope,protocol,summary,records}`. Only publish the experiment as retrospective evaluation. Missing data, insufficient independent episodes and nonidentifiable rankings remain explicit.

## Optional companion products

The 258 cases now have both RGB views and analysis. A cross-sensor pair is possible. Read the source of each independently. For 256 same-sensor pairs, `lab/{id}/spectral.json` gives dates, medianDNBR, q10, q90, validPixels, mappedPixels and validFraction inside the last dated geometry. `dnbr.png` covers the same lon/lat box as the imagery at 512 × 512, unsigned, greyscale. Code 0 is unavailable. Decode other bytes as (code − 128) / 63.5. This is post-event spectral change, with gaps. Do not equate it to burn severity.

`lab/gofer/index.json` has `records` for 28 distinct California reconstructions. Each `lab/gofer/{id}/` contains `steps.json` (UTC time, ha, perimeterKm, count, cells, departed), `changes.bin`, `height.png` (the same Terrarium encoding as in context), `terrain.json`, and weather and before imagery if indicated. Start a 512 × 512 zero bitmap at the northwest corner. At step k, consume the next `count` little-endian uint32 indices from `changes.bin` and XOR the mask at each index with 1. Indices are row-major. To step backward, apply the same change list. Check that the resulting area in cells always matches `cells`. Use `ha` for the source estimate. Thermal context is an optional gzip file `thermal.json.gz` on Pages and `thermal.json` in the original release. The view is a sampled playback. Data are GOES-derived estimates of mapped extent at each hour, not precise hourly ground surveys.

`lab/benchmark.json` has a `summary` array keyed by the numeric `horizon` field, 12 and 24. `records` contain pair-level estimates with `split`, `activation` and scores or a reason for abstention. These keys never correspond to the European study IDs.

## All GlobFire final perimeters

Available as `atlas/shapes/{year}.bin`, indexed **in the exact row order of `atlas/points/{year}.bin`**. Fetch only when a specific GlobFire record is opened. These are genuine mapped cell boundaries. Preserve the sensor's native spatial limits. No false smoothness and no invented temporal progression.

Each annual asset is gzip data (magic 1f 8b, use DecompressionStream('gzip') on the blob if needed). Decompressed data starts with ASCII FLA1 and a little-endian uint32 record count at byte 4. Offset 8 starts a consecutive stream of records. All other integers use unsigned LEB128, 7 bits per byte, high bit for continuation. A signed integer is zigzag, decode `(u >>> 1) ^ -(u & 1)`.

For each record, read ring count. If zero, read a varuint byte length and skip that many bytes of exception WKB. Otherwise reset x=y=0. For each ring, add the next two signed varints to the previous ring's **starting** x,y. Then read a varuint h, where h & 1 indicates a hole and the number of edges is `(h & ~1) + 4`. The next ceil(edges / 4) bytes pack four 2-bit directions each, least significant bits first. 0 is east (+x), 1 north (+y), 2 west (−x), 3 south (−y). Preserve the first vertex and all turns. Convert a grid vertex to lon/lat degrees by `lat = y / 240` and `lon = x / (240 * cos(lat * π / 180))`. All rings close. Include inner rings using even-odd fill. To skip a record simply advance through its ring headers and payload lengths. A yearly register decodes into offsets once per on-demand load and can be discarded on year change. The 13 WKB exceptions have a separate display geometry already staged with the annual fallback outlines. See [full geometry](GLOBAL_GEOMETRY.md).
