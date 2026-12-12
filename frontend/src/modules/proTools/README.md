# Field tools and terrain

Open `?case=pt-081&tool=twin3d&lang=es` for the Covilhã transect or
`?case=pt-081&tool=proTools&lang=pt` for field work. Both tools use the
case map, clock and locale. The regional Ourense maps include areas with
missing observations, for example `?case=ourense&tool=twin3d&clock=delivery&step=1`.
The original Larouco reconstruction uses a separate incident view.

## Terrain

The panel exposes 17 controls. Thirteen reflect the case renderer and
four add elevation, slope, downhill aspect and 100 m crossing cells from
the published AWS Terrain Tiles grid. The last four use separate canvas
sources on the same map. Availability depends on the case and time.
Image switches require the host's successfully prepared `images` URLs.
A missing observation mask is available only at steps containing it.
Post-event scenes and dNBR are retrospective context at the final map.
EOX and WorldCover show their reference years. Background tiles may fail
independently. Fire illustration and the original timeline remain host controls.

The grid contains heights in metres, sampled at the extent vertices.
Cell gradients average the two opposite edge differences in each direction,
divided by local ground distances. Aspect is omitted below one degree.
Crossing cells are bands, not surveyed contour lines.

Transects preserve bends and interpolate horizontal coordinates along each
short segment. Distances sum great-circle distances between successive
samples on a sphere of radius 6,371,008.8 m. The target spacing is one grid
interval, or 50 m for MapLibre, with about 400 intervals plus bends on long
paths. Short segments may sample more finely than the source resolution.
Only elevations inside the case grid are bilinearly interpolated. Without
that grid the profile uses drawn tiles with their own DEM data and divides
by the active exaggeration. Zoom may affect resolution. Missing elevations
break the profile, slope, ascent and descent. Slope is signed in degrees
relative to the previous sample. The map's vertical scale is visual only.

The observation strip uses the same even-odd rings as the map. For each
sample it checks only steps reached on the active clock and acquired by
that instant. It skips explicit missing areas and empty geometry. Dates
refer to the preceding usable outline excluding the point and the first
outline including it. The lower bound is open if unknown. A revision,
incomplete coverage or simplified boundary can shift either observation.
No arrival time or spread speed is inferred. Single outlines, hourly raster
masks and daily cells do not supply a dated polygon sequence.

## Field data

- Notes and collections use browser local storage under `fireline.field.v1`.
  Clearing site data removes them. Only notes reached on the case clock
  appear. The export checkbox starts off. Map recordings include visible
  markers and imported outlines regardless of the file export checkbox.
- Perimeters are session-only GeoJSON Polygon or MultiPolygon, also as
  features or collections. Coordinates must be two-dimensional WGS 84
  longitude and latitude with closed non-degenerate rings. Maximum 5 MB
  and 100,000 vertices. No legacy CRS declaration, reprojection, date-line
  crossing or topology repair. Attributes are discarded. The tool does
  not upload the file. Moving the map can request normal base tiles.
- GeoJSON, GeoPackage and GeoParquet hold the reference point, current
  vector outline, any explicit unobserved geometry and optionally local
  items. The reference point locates a case, not necessarily ignition.
  The GeoPackage layer is `field` with mixed geometry in EPSG:4326.
  GeoParquet 1.0 stores WKB with the default OGC:CRS84 axis order.
- The signed Int16 GeoTIFF preserves every elevation sample. EPSG:4326
  PixelIsPoint puts the NW and SE pixel centres on the extent corners.
  Cases without a published grid cannot export this raster.
- CSV rows cover the elapsed sequence. Empty values indicate unavailable
  metrics. The PDF includes sources, an area chart for sequences and a
  north-up sketch where the browser can render the current vector outline.
  Hectares come from the case record and may differ from simplified geometry.
- Chapter buttons seek real maps. The silent recording captures the map canvas
  only. DOM labels and credits are outside the recording. Retain the map and
  data credits when sharing. Recording requires captureStream and MediaRecorder.
  PDF and GIS workers and the SQLite WASM are bundled locally and loaded on demand.

## Reproduce

From frontend with installed dependencies and local copies of the published
atlas and incidents in the ignored public tree. Avoid the data export lifecycle.

```sh
npx tsc -b
npx eslint .
node --test src/modules/twin3d/profile.test.mjs
npx vite build
FIELD_IMAGES=1 node src/modules/proTools/browser.test.mjs
```

The test runs Chrome against the local build using in-memory interception.
Set `FIELD_DIST` for a different build or `FIELD_URL` for an existing site. Omit
FIELD_IMAGES to test the earlier host. Outputs stay under
`node_modules/.field-check/`. Run `python src/modules/proTools/readback.py`
with Pyogrio, PyArrow, Rasterio, Shapely, NumPy, PyAV and Poppler's
pdftotext. The plain source PNG has no embedded geotransform and may
produce a Rasterio warning. The GeoTIFF is checked against the sidecar
extent and every original pixel. Mobile QA uses Chrome touch emulation.
