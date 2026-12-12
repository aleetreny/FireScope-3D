# European and Mediterranean fire reconstructions

The static atlas contains **258 source records and 1,348 dated burned-area maps** across 14 countries. The coverage includes North Africa. It is a curated collection of historical reconstructions. Counts refer to records or maps. Overlapping records make totals of unique fires or burned hectares unreliable.

| Source | Years | Records | Dated maps | Timing |
| --- | --- | ---: | ---: | --- |
| [FireSpread_MedEU v2](https://zenodo.org/records/18200075) | 2017–2023 | 103 | 320 | Planet acquisition, to the second |
| [PT-FireSprd v2](https://zenodo.org/records/16279793) | 2015–2024 | 155 | 1,028 | Reconstructed progression end, to the minute |

Of the 258 records, 238 have multiple burned-area snapshots. Twenty Portuguese records have a dated ignition or active zone and just one dated burned-area map. Use a single-map view for these. **No interpolation or assumed final timestamp** fills gaps. The size of the index and 258 case files together is 35,929,532 bytes.

## Attribution and reuse

* Simon Müller, Philipp Benner, Anja Hofmann-Böllinghaus, Kristin Vogel and Zhimin Chen (2026). [FireSpread_MedEU v2](https://doi.org/10.5281/zenodo.18200075), Zenodo. [Methods paper](https://doi.org/10.1038/s41597-026-06965-2). Derived polygons from Planet imagery, with manual correction. No Planet imagery is redistributed here.
* Akli Benali and co-authors (2025). [The Portuguese Large Wildfire Spread Database v2.0](https://doi.org/10.5281/zenodo.16279793), Zenodo. The record asks users to wait until publication of the accompanying paper. The [database methods paper](https://doi.org/10.5194/essd-15-3791-2023) appeared in 2023 and describes the earlier release. The v2 archive adds later observations and changes some attributes.
* [GeoNames](https://www.geonames.org/export/) populated places, extract of 12 December 2026. [Natural Earth](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-countries/) 1:10m country boundaries, public domain.

Both Zenodo datasets and GeoNames are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Retain attribution, licence links and an indication of changes when redistributing. Fireline Atlas transformed coordinates and time references, repaired geometry, grouped observations, calculated areas, simplified outlines and added labels and cross-links. The repository's code licence does not replace the data licences.

## Build and check

Use Python 3.12 with the atlas dependencies in an isolated environment. Run from the project root.

```sh
python -m pip install -r pipeline/euro_atlas/requirements.txt pytest
python -m pipeline.euro_atlas.build
python -m pytest -q pipeline/tests/test_euro_atlas.py
```

The builder fetches missing ZIP files with curl and verifies the following Zenodo MD5 checksums even for cached inputs. The ZIP files stay under the ignored directory `data/raw/euro-atlas/`. The frozen place lookup is included so a normal build needs no geocoder or additional download.

| Input | Size in bytes | MD5 |
| --- | ---: | --- |
| FireSpread_MedEU.zip | 2,751,019 | `dc4de320f20b1f05cbd3bee4b688168b` |
| ZENODO_PT-FireSprd_v2.0.zip | 251,835,010 | `55b13e6e947114c1f14d5a7e23dcb4c7` |

The tests run offline against shipped data. They check all records, source counts, recoverable polygon IDs, date ordering, overlap links, exceptions, closed rings, valid polygonal area, geographic bounds, area error and the 45,000,000-byte limit. The maximum measured area discrepancy after display simplification and rounding is below 1.2% across dated and undated maps. This checks the conversion only. Source uncertainty can be much larger.

## Static format

`data/processed/euro-atlas/index.json` is a JSON array. Each `file` is relative to the index. IDs use the source EFFIS identifier (`medeu-26363`) or zero-padded Portuguese numeric identifier (`pt-069`). Local names can recur. Use the ID as key.

* `lat`, `lon` locate the full mapped footprint centroid. The centroid can fall outside a concave fire or between patches. It is not an ignition point.
* `start` and `end` are the first and last **dated burned-area maps**, in UTC. Ignition, containment and extinction may fall outside this range. Both timestamps coincide in a one-map case.
* `ha` is the last dated mapped area. `reportedHa` is the source table value for the last MedEU observation or the Portuguese catalogue extent. Keep both. The numbers can disagree even with complete timing.
* `steps` in the index is the number of dated maps. Each case file has a `steps` array ordered by UTC `time`, each with `ha`, `source` and `rings`. Draw only the selected snapshot. Each contains the cumulative area reconstructed at that observation.
* `rings` are closed WGS84 longitude/latitude pairs. Render all rings of a snapshot in a single path with even-odd fill. Exterior rings run counterclockwise and holes clockwise. Drawing each ring as an independently filled polygon loses unburned islands.
* `credit`, `license`, `source` and `url` identify the source. `notes` in the index and case file gives record-specific caveats. `related` links plausible counterparts in the other collection.

### MedEU

The shapefile is in EPSG:3035. The 649 rows comprise 320 positive propagation steps, 103 pre-fire references and 226 gap rows. The tiny pre-fire marker geometries are excluded from area calculations. Each case retains its `preFire` image time and `gaps` with date and source reason where available. A missing reason stays null. The acquisition clock is interpreted as UTC, consistent with Planet product timestamps. The shapefile supplies no explicit offset. Dates without acquisition times stay date-only in the gaps.

Each map keeps its `step`, `reportedHa`, author `quality`, `clouds` flag, `smoke` severity (0–3), optional `info` and source `landCoverPct` fields. The index uses the lowest author quality across observations. Tags identify land-cover categories with at least 40% in the last source row. Values are retained without normalisation. EFFIS 217170 and 219406 have percentage sums outside 98–102 on at least one map.

The source supplies successive whole outlines. Unioning them would erase revisions. EFFIS 12321 and 51464 show smaller final areas than previous maps. Six maps in five cases have tabulated and calculated areas differing by more than 0.2 ha. The largest conflicts are the first steps of 10213 and 42096. The index flags these discrepancies. Invalid outlines in 51305 and 51382 were repaired with GEOS MakeValid. For 41562, step 3 gives 3 August 2019 after steps on 1 and 2 August 2020 and a pre-fire image on 31 July 2020. The displayed year is inferred as 2020. The original timestamp remains in `originalTime` and the correction is flagged.

MedEU has no local fire names. “Near” labels identify the nearest selected populated place in the country containing the final geometry's geographic centroid. Distances use the WGS84 ellipsoid. The index retains `geonameId`, `placeDistanceKm` and `effisId`. For an optional lookup refresh, put [Natural Earth countries](https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_admin_0_countries.zip) in `data/raw/euro-atlas/countries.zip` and [GeoNames country archives](https://download.geonames.org/export/dump/) under `data/raw/euro-atlas/gazetteer/{ISO2}.zip` for AL, BA, DZ, ES, FR, GB, GR, HR, IT, MA, ME, MK, PT and TN. Run `python -m pipeline.euro_atlas.places` before rebuilding. Live extracts can change labels.

### Portugal

The consolidated `L2_FireBehavior/PT-FireProg_v2.0_L2.shp` contains the progression geometries in WGS84 / UTM zone 29N (EPSG:32629). The metadata workbook supplies the municipality, civil parish, catalogue dates, incident IDs, confidence and extent. Display labels standardise some Portuguese spellings. `sourceName` retains the archive key. `incidentIds` can hold more than one ID or be empty. The `confidence` flag ranges from 1 (very low) to 5 (very high) following table A2 of the methods paper. This event-level scale is independent of MedEU image quality.

* Of 3,118 L2 features, 443 ignition or active flaming zones (`z`) are retained as separate `zones` with their polygon IDs, sources, outlines and times. An uncertain zone time in Monchique is null. `zoneStart` is the first known zone time. Zones describe location uncertainty and are excluded from burned hectares.
* 2,235 valid timed progression polygons (`p`, including one uppercase `P`) are grouped by end time and unioned cumulatively. Each step's `parts` preserves IDs, optional start times, source codes and valid reported areas. Of these, some lack start times but retain known ends. The single unusable polygon, ID 1842 in Sertã, consists of two identical points. Other polygons share its time so no observation time was lost. Noding the ring linework and building polygonal area skips degenerate rings without losing other parts of those features.
* The remaining 439 progression polygons have unknown timing in 117 cases. The separate `undated` layer retains their union, hectares and identifiers. `footprintHa` is the full geometric union, including undated polygons. `knownPct` is the workbook's reported fraction with known progression timing, expressed as a percentage. It is independent of the recalculated area ratio.
* End times are interpreted as mainland local time and converted using Europe/Lisbon. Figure 10 of the methods paper identifies the same 01:00 local start of Castro Marim that appears in L2. The shapefile itself contains no timezone field. The Paredes catalogue dates are reversed. Silves, Pinhel and Sever do Vouga also show discrepancies between the workbook and the polygon dates. These four cases preserve `catalogueStart` and `catalogueEnd` alongside unaltered polygon chronology. Pinhel's polygons say 8 June while the catalogue says 6 August. Paredes has a final uppercase `P` polygon with a negative area sentinel. Its geometry contributes to a full mapped footprint of about 4,072 ha versus 2,961 ha in the workbook.
* Raw source codes include sat (satellite), rep (reports), airb (airborne), fserv (forest service), fops (fire personnel) and ek (expert judgement). Unknown or truncated codes remain unexpanded.

### Geometry and overlaps

Areas are planar square metres divided by 10,000 in each native projected CRS, measured before simplification. Portugal's UTM areas may differ slightly from equal-area measurements. Display simplification starts at the smaller of the square root of area in square metres divided by 85 and a cap of 12 m for MedEU or 38 m for Portugal. The tolerance halves when the area difference exceeds 1.2%. Small holes and narrow features can disappear. WGS84 coordinates are rounded to six decimals and crossings repaired. These outlines are for visualisation.

The builder compares unsimplified full footprints in EPSG:3035 when the observation intervals overlap or are within 72 hours. For Portugal it includes the first known zone time. The intersection divided by the smaller area screens possible matches. Values of at least 50% generate reciprocal `related` IDs. All three matches here exceed 98%.

| MedEU | Portugal | Smaller footprint covered |
| --- | --- | ---: |
| medeu-26363 | pt-069, Aljezur | 99.01% |
| medeu-205023 | pt-089, Carrazeda de Ansiães | 98.76% |
| medeu-209459 | pt-086, Vila Real | 98.61% |

Four additional pairs with distinct Portuguese incident IDs overlap by 5% to 50%. Both entries carry warnings. They are pt-031/040 (46.0%), pt-140/143 (38.1%), pt-138/139 (5.5%) and pt-153/154 (5.5%). Nearby fires may merge, share undated polygons or have inconsistent delineations. Spatial agreement is a screening heuristic. No source record was merged or discarded.
