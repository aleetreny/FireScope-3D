# Reading the relief in Fireline Atlas

Open [La Carolina](https://aleetreny.github.io/fireline-atlas/?layers=replay,scar,event&at=-3.6207,38.2780,13.32&case=effis-281119). Rotate the 3D camera and move vertical exaggeration from its initial 1.6× to 1× to inspect slope. Toggle the high-resolution aerial reference, then select a dated Sentinel-2 image in Layers. The relief, photography, local weather and EFFIS perimeter come from independent measurements. A sharp view of a roof tells you nothing about the precision of the edge of a mapped burn or its time of arrival.

## Elevation and provenance

For the atlas map, [© Mapterhorn and contributing agencies](https://mapterhorn.com/attribution) supply [Terrarium elevation tiles](https://mapterhorn.com/data-access/) (512 × 512 WebP). The main mesh can use zoom 18 where available and the hillshade uses up to zoom 12. These are delivery limits. [Source coverage](https://mapterhorn.com/coverage/) varies between countries and within a region. Finer display grids can contain resampled values. The map does not supply survey-grade elevations. The precomputed models and the Larouco and Pinhão dashboards retain their own terrain sources.

The [checked-in manifest](../data/processed/terrain/urls.json) is the [public list of archives](https://download.mapterhorn.com/download_urls.json) at edition 0.0.13. Its 458 regional ceilings above zoom 12 prevent requests for detail the area cannot provide. A region can still have gaps and a specific tile can end at a lower zoom. The manifest pins the lookup table. Tiles themselves are served live and can change.

The loader selects the containing window on a coarser parent when a fine tile returns 404. It decodes height in metres as `256 R + G + B / 256 − 32768`. Colour management and smoothing are disabled when preparing packed elevation bytes. On failure the map requests [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) ([data credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)), 256 × 256 PNG up to zoom 14. Transparent backup pixels are rejected to avoid spurious pits. If both services are unavailable, the map can lose the relief. The offline base is flat. [Regional aerial imagery](REGIONAL_ORTHO.md) and [dated scene search](SCENE_SEARCH.md) are separate services.

## Reproduction

From the repository root, check the regional table with `python -m pipeline.atlas.terrain_index --check`. To revise the snapshot, review the upstream list, credits, zoom limits and checksum, update the pin and regenerate with `python -m pipeline.atlas.terrain_index`. The website ships only the compact lookup.

For a network test with an installed Chrome and the built site, run the following in `frontend/`.

```sh
node scripts/atlas-ortho-test.mjs
BACKUP_DEM=1 REGION=ES node scripts/atlas-ortho-test.mjs
DELAY_FIRST_FRAME=1 ALL_PROVIDERS=1 REGION=ES node scripts/atlas-ortho-test.mjs
ALL_PROVIDERS=1 REGION=ES node scripts/atlas-ortho-test.mjs https://aleetreny.github.io/fireline-atlas/
ALL_PROVIDERS=1 FIRE=1 MOTION=1 node scripts/atlas-ortho-test.mjs
ALL_PROVIDERS=1 FIRE=1 EVERY_DATE=1 node scripts/atlas-ortho-test.mjs
```

The test reads the map's terrain query at nine locations, divides by the active exaggeration and checks that the camera is pitched. In Spain it also checks for a plausible altitude and variation. It requires a successful regional photo response and the credit in Spain, Portugal, France and California, and checks an Italian record with no regional photo control. The default run deliberately stalls the street service for La Carolina. A separate run blocks the primary elevation host to test the independent backup.

The delayed-frame run withholds animation callbacks for 15.5 seconds while timers can run. A background tab must still get elevation when it starts rendering. The test rejects a premature flat-map fallback before checking the real imagery and heights.

`EVERY_DATE=1` steps through all 40 mapped dates in Covilhã and 12 in Ourense. It compares the fraction of the final extent rendered on each date with the corresponding fraction of published hectares or dated cell counts. The test allows one percentage point for rasterisation and geometry simplification. This catches a premature or missed jump. Spatial agreement and physical fire behaviour require separate evaluation.

The fire test exercises a single scar, a Portuguese sequence, an hourly California reconstruction and a daily GlobFire event. It projects the illustrated particle origins back to geographic coordinates and compares each in-view height to the terrain sampled at that point. The 0.5 m tolerance checks agreement with the renderer. It says nothing about the terrain model's error relative to the ground. The test also checks 1× and 1.6× relief, the absence of playback on a single outline, rewinding a sequence, returning to its last map, and removing both effect layers. At Covilhã step 34 and Ourense day 5, the check counts newly mapped pixels inside the extent independently of light beyond it.

On 12 December 2026 the primary source returned 594.9 m at zoom 16 and 595.0 m at zoom 17 near the EFFIS representative point (−3.618921°, 38.280544°). The in-browser sample at the shared link coordinates (−3.6207°, 38.2780°) gave about 595 m with the primary source and 594 m with the backup. These are local integration checks. They do not estimate global vertical accuracy.
