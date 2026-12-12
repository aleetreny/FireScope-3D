# Fireline Atlas · research release 2.1

[Download the release](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-lab-v2.1) · [Static asset contract](ATLAS_LAB_CONTRACT.md) · [Evaluation protocol](LAB_PROTOCOL.md) · [Frozen predictions manifest](lab/issued.json) · [Original catalogue, terrain and weather](ATLAS_DATA.md)

This snapshot was built on 12 December 2026. It supports retrospective investigation, teaching and method evaluation. The underlying resources overlap. Their counts cannot be added to estimate the number of distinct wildfires. Data availability in this release is independent of which layers an interface currently renders.

## What changed

| Asset | Contents | Coverage |
|---|---|---|
| `lab.zip` | Web-ready imagery, context, mapped time series and evaluation | 258 European and Mediterranean studies, 28 Californian cases, 480 CEMS products |
| `evidence.zip` | Independent origin and verification grids, acquisition inventory, frozen probabilities, spatial support and layer hashes | 126 scheduled pairs including training, 88 issued predictions |
| `spectral.zip` | Float32 NBR before and after, geographic bounds and the final dated polygon mask in NumPy format | 256 same-sensor pairs |

Only the first archive is staged on GitHub Pages. The numerical grids are a separate research download. Use the [revised hashes](lab/revision-SHA256SUMS) for imagery and GIS. The [original evidence](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-lab-v2/evidence.zip) retains its [original hash](lab/SHA256SUMS). No access token is embedded. Use the upstream licences and attributions below for derivatives.

### European and Mediterranean context

All 258 studies have real before and after imagery. There are 237 Sentinel-2 pairs, 19 Landsat 8 pairs and two cross-sensor pairs. Imagery brackets the earliest and latest relevant catalogue and map dates. A Portuguese zone timestamp over 90 days away from the first mapped time is excluded from anchoring and flagged in the analysis. The original field is preserved. These bounds cannot prove ignition or extinction time.

For [Earth Search](https://earth-search.aws.element84.com/v1) Sentinel-2 L2A, search each side up to 55 days from the anchor. Rank the first catalogue page by scene cloud percentage plus 0.18 per day of separation. Screen the best five dates locally with scene classification (SCL). Reject coverage below 93% at screening, over 25% unclear or under 98% nonempty RGB after mosaicking. The values refer to the entire viewport. Nonempty pixels can include haze, smoke or cloud. Contains modified Copernicus Sentinel data (2017–2024).

Fallback imagery uses [USGS Landsat Collection 2 Level 2](https://www.usgs.gov/landsat-missions/landsat-collection-2-level-2-science-products) via the Microsoft Planetary Computer. Search up to 80 days per side. Exclude fill, dilated cloud, cirrus, cloud, shadow and snow in the quality mask. RGB reflectance uses gain 0.0000275 and offset −0.2, a 0.29 display white point and power 0.72. Display pixels are resampled and do not imply the corresponding ground resolution. USGS Landsat imagery courtesy of the U.S. Geological Survey.

[Normalized Burn Ratio](https://www.usgs.gov/landsat-missions/landsat-normalized-burn-ratio) is (NIR − SWIR2) / (NIR + SWIR2). Use B8A and B12 for Sentinel, B5 and B7 for Landsat, with collection reflectance scaling, using the Earth Search BOA offset flag with [four individually checked exceptions](SPECTRAL_REVISION.md). Require positive bands on both dates, Sentinel classes 4 or 5 or Landsat clear non-water support. Export cloud-screened before minus after NBR and valid fraction within the last dated extent. Median valid fraction is 89.9%, minimum 9.4%. The two cross-sensor pairs are withheld. Cloud, terrain shadows, seasonality, agricultural change, registration and pre-existing damage can bias the result. No field severity classes or independently validated burn mask are inferred.

[ESA WorldCover 2021 v200](https://doi.org/10.5281/zenodo.7254221), Zanaga et al. (2022), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium. Nearest-neighbour categorical resampling to 768². Fractions describe mapped cell centres with known cover. A fixed 2021 land-cover class cannot establish pre-fire vegetation or fuel load at other dates.

The 1,348 dated geometries use the rings in the [reconstruction catalogue](EURO_ATLAS.md) including holes. Boundary length includes internal rings, using the WGS84 ellipsoid. Terrain derivatives use finite differences over the 257² grid, with longitude scaled by latitude, then interpolation to the 768² sample grid. Area changes come from the reported mapped hectares. For time-varying image coverage, differencing can measure newly observed territory as well as actual growth. Hourly weather is ERA5 via Open-Meteo with the last hour at or before each observation. It is retrospective context only.

We acknowledge NASA's Fire Information for Resource Management System (FIRMS), part of NASA EOSDIS LANCE. [Annual country files](https://firms.modaps.eosdis.nasa.gov/country/) cover MODIS, Suomi NPP VIIRS and NOAA-20 VIIRS from 2018 where present. Filter for type 0, inside the geographic viewport in the named country and the calendar dates spanned by the first and last mapped times, inclusive in UTC. The studies contain 80,304 time-stamped rows across 239 cases, including repeats in overlapping study windows. Counting unique exported tuples yields 65,502. These are contextual detections. A satellite pixel cannot be attributed to a specific incident from this proximity alone. Absence of detections does not establish absence of fire.

### California

[GOFER-Combined](https://doi.org/10.5281/zenodo.10442843), Liu et al. (2024), [methods](https://doi.org/10.5194/essd-16-1395-2024), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The original ZIP passes the provider's MD5 check. Reprojected for playback from 20,302 hourly estimates across 28 large California fires in 2019–2021. The combined GOES product is algorithmic, with coarser physical resolution than the playback grid. Source area in km² is converted to ha. Preserve the original UTC series, including four frames with disappearing sampled cells. No temporal interpolation. Cell changes are reversible and checked against every frame. Do not equate these estimates to field-verified arrival times.

All 28 have Terrain Tiles, ERA5 via Open-Meteo, thermal observations and a reference image preceding the recorded sequence. Twenty-five use one Sentinel-2 date, one uses Landsat and two combine several earlier Sentinel-2 dates, with those dates recorded. FIRMS adds 854,441 rows across overlapping California time windows. [Terrain attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) includes USGS 3DEP and other underlying elevation sources. [Open-Meteo](https://open-meteo.com/en/licence) weather derivatives use CC BY 4.0. Preserve provider credits in any maps.

### Versioned emergency mapping

[Copernicus Emergency Management Service On-Demand Mapping](https://mapping.emergency.copernicus.eu/), © European Union, 2012–2026. Contains modified Copernicus Emergency Management Service information (2023–2026). Each derived mask retains the activation, AOI, product/version and a link to its specific source. [Citation guidelines](https://mapping.emergency.copernicus.eu/about/citation-guidelines/) and [terms](https://mapping.emergency.copernicus.eu/terms-and-conditions/). The European Union does not endorse the analysis.

Of 131 wildfire activations returned by the dashboard snapshot, the inventory includes 649 delineation entries. Exclusions comprise 114 later versions and 55 products missing a clock, file or version. The remaining 480 first deliveries cover 152 areas of interest in 94 activations, including 98 areas with multiple maps. Coverage is selective and ranges from March 2023 to September 2026. A delivery sequence can cover several fires. The recorded delivery timestamp is a proxy. A retrospectively downloaded file cannot prove its original public availability. Retrieval dates and file hashes describe this snapshot.

[Check the 480 delivery times](lab/delivery_audit.csv) or [open the 328 change maps](CEMS_CHANGES.md) to distinguish additional coverage from reclassification on shared ground.

## Results on held-out 2026 activations

The [protocol](LAB_PROTOCOL.md) was fixed before fitting. Forecast arrays were hashed and [committed](https://github.com/aleetreny/fireline-atlas/commit/41e6409) before scoring test pairs. Validation uses only common mapped support within 5 km of the origin burn and inside its analysed area. The 120 m cell-centre grid cannot detect all small or subpixel changes. The probabilities estimate what a later assessment will map. They are unsuitable for operational decisions.

| Horizon | Training / calibration / test activations | Test pairs | Persistence Brier | Radial Brier | Trees Brier | Mean observed fraction |
|---|---|---:|---:|---:|---:|---:|
| 12 ± 3 h | 11 / 10 / 13 | 42 | 0.07188 | 0.06601 | 0.06662 | 95.5% |
| 24 ± 6 h | 5 / 4 / 9 | 21 | 0.02636 | 0.02595 | 0.02565 | 88.1% |

Lower Brier score is better. The two horizons contain different episodes. At 12 hours the radial model reduces the average loss by 8.2% against persistence, with a lower loss in 9 of 13 activations. All three methods give identical mean total-mask IoU at a 0.5 threshold, 0.735 at 12 h and 0.894 at 24 h. The gain is in probability estimates. The area above threshold shows no corresponding improvement. At 12 h, 33 of 42 target maps also contain mapped burn outside the fixed evaluation domain. The estimates cannot be extrapolated to those cells.

Withholding the most recent six hours of deliveries leaves 30 comparable pairs in eight activations at 12 hours. On common support, timely persistence has Brier 0.02542, timely trees 0.02480, delayed persistence 0.07754 and delayed trees 0.06992. Timely persistence beats delayed trees in all eight activation averages. The difference in observed loss is +0.04450 for delayed trees. Dropping one activation at a time leaves +0.03787 to +0.05011 (descriptive sensitivity analysis). Under arbitrary binary outcomes in hidden cells, the full-domain contrast spans +0.03934 to +0.04346. The latter uses a different denominator including unobserved cells. At 24 h there are only six comparable activations. The result is specific to these updates, these models and their shared spatial support.

The nominal 80% outer envelope at 12 h has a 3.49 km radius and covers only 7 of 13 test activations. The nominal 90% envelope reaches 4.99 km and covers 11 of 13, close to the search limit. At 24 h the 80% envelope covers 7 of 9 and the 90% estimate abstains because four calibration activations are insufficient. No reliable operational coverage is claimed. No physical propagation or suppression model is evaluated here.

## Reproduction

For the quick numerical check, use Python 3.12. Run `python -m pip install -r pipeline/lab/requirements.txt` then `python -m pipeline.lab.replay`. This command downloads just the 6.3 MB evidence archive, checks its release digest and committed manifest, refits each model, restricts grid access at each historical issuance and compares all 88 outputs with the published predictions. All 88 matched byte for byte on the reference build. A run on a different CPU may tolerate absolute floating-point differences up to 0.000001 on probability values only. Use `--strict` for byte equality. The workflow verifies hash equality of the original published arrays on all platforms.

For detailed numerical replay, use the original v2 archives for the original run or follow [the spectral revision](SPECTRAL_REVISION.md). For original v2, place the three archives and SHA256SUMS under `data/cache/lab` and run

```sh
python -m pip install -r pipeline/lab/requirements.txt pytest
(cd data/cache/lab && shasum -a 256 -c SHA256SUMS)
unzip -oq data/cache/lab/evidence.zip -d data/cache/lab
python -m pipeline.lab.evaluate
python -m pytest -q pipeline/tests/test_lab.py
```

Evaluation verifies each probability array hash. To refit, run `python -m pipeline.lab.forecast` before evaluating. The command refuses changed probability hashes. Numeric implementations may differ across platforms. The frozen arrays provide a portable comparison. The source inventory includes every candidate, selection clocks and exclusions. Each grid contains its CRS, layout, masks and vector member checksums.

For fresh acquisition use a clean cache in a separate copy, the existing research catalogue and the following order. The online services can change. A new capture is a new experiment. Never overwrite the published manifest to conceal a mismatch.

```sh
for kind in land before after
do
  python -m pipeline.lab.imagery "$kind"
done
python -m pipeline.lab.landsat
python -m pipeline.lab.thermal
python -m pipeline.lab.analysis
python -m pipeline.lab.spectral
python -m pipeline.lab.gofer
python -m pipeline.lab.thermal --gofer
python -m pipeline.lab.inventory
python -m pipeline.lab.cems
python -m pipeline.lab.grids issued
python -m pipeline.lab.forecast
python -m pipeline.lab.grids verification
python -m pipeline.lab.evaluate
python -m pipeline.lab.grids catalogue
python -m pipeline.lab.catalogue
python -m pipeline.lab.package
```

The package validator deliberately checks the counts and hashes for this edition. Publish a separate version and review changes for a different inventory. The pipeline reads only the relevant vector members from emergency ZIPs over HTTP ranges and checks member CRC plus SHA-256. Image derivatives are resampled browser assets. Never recover quantitative reflectance from JPEG colours. The numerical archive stores the two NBR arrays separately with NaN for unavailable cells.
