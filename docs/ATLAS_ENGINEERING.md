# Fireline Atlas · Phase 1 technical review

This release serves a wildfire research dashboard on static GitHub Pages. The default view should open without downloading the global data, GIS runtime or 3D scene. Every visualization should have a route back to its source. The release build measured about 636 MB on disk across 12,084 files. GitHub [limits published Pages sites to 1 GB and specifies a soft monthly bandwidth limit](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits). Reassess hosting and packaging before adding another imagery collection.

## What the review changed

- Canvas 2D on Natural Earth runs without an API key. It renders one representative point per record or a counted cell at high density. Cell hit testing checks the containing rectangle before point picking. A Playwright test clicks a dense 2025 cell and checks the ID and underlying count. The scale bar approximates distances at the centre latitude. Natural Earth is coarse at local zoom. A case includes a locator or terrain and an external coordinate link.
- React keeps catalogue selection, filters, case, comparison, chart step and EMS clock in the query. The current camera, imagery divider and local layer settings are session controls. Searches and comparisons are computed locally. The nearest-record calculation retains the best five as it scans. The worldwide register uses annual typed arrays and a small geometry subset. Country and point lengths and every sampled ID, hectare value and coordinate are checked in the release gate.
- The dated studies use a lazy Three.js scene with a 257 × 257 mesh, an image divider on the terrain and a north-up 2D fallback. The first-mapped texture uses source timestamps, clipped to the selected map so later revisions can shrink an outline. Source masks with unknown timing stay separate. The library uses 96 px computed thumbnails and elapsed-time traces totalling around 294 kB, avoiding full scene downloads while scrolling.
- Linked SVG charts use elapsed hours and an accessible time cursor. The line links recorded extents. Bars show net change or, where shifting coverage makes that misleading, analysed fraction. The comparison view scales both shapes alike and uses the last available observation through the selected elapsed time. These are descriptive comparisons with final-data retrieval.
- Scientific checks corrected the Larouco area and median timing error to use the same horizon as final IoU. Previously the two used all finite queued arrivals. The archived grids yield 71,940 ha and 71.4 h within the horizon, versus 74,172 ha and 75.9 h before. Four later-map IoUs average 0.249. Final IoU remains 0.273. Progression scores use a known final scar. The no-intermediate-constraints comparison includes Meteosat when present. Pinhão replay evaluation uses 46 same-flight validation frames.

## When to change tools

| Candidate | Decision criterion |
|---|---|
| [MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/guides/large-data/) and [PMTiles](https://docs.protomaps.com/pmtiles/cloud-storage) | Evaluate a regional extract if roads, waterways, named localities or multi-scale polygon browsing become central. Require licensed source tiles, reliable byte ranges, measured bandwidth and usable mobile performance. A library alone does not provide a basemap. |
| [deck.gl](https://deck.gl/docs/developer-guide/performance) | Profile this when raw points must be visible at once. The present world map has 6,844 nonempty cells in 2025. Aggregation preserves counts and keeps the map usable on devices without WebGL. |
| Indexed workers or partitioned files | Prioritise if annual sorting or the EFFIS JSON parse blocks mobile interaction. Benchmark cold transfer, parse, filter latency and memory with a fixed device and query set before switching. |
| Additional models | Evaluate only after event-level splits, as-of data availability, independent baselines and calibration are in place. Simulated assets remain training aids. |

## Check a release

After `npm ci` and `npm run build:offline` in `frontend`, run `node scripts/atlas-test.mjs` there with Chrome installed. The default test serves intercepted requests from the built files under a project prefix. Pass a public URL ending in a slash to check the deployed site. The suite covers navigation, archived records, linked sources, multiple clocks, satellite comparison, progressions, charts, phone layout and invalid IDs. Run `python -m pipeline.atlas.validate` from the root to check the staged register. See [data guide](ATLAS_DATA.md) for provenance and the source pipelines.
