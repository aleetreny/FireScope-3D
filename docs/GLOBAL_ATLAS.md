# Global atlas · 2002–2025

Fireline Atlas aggregates **12,567,011 distinct GlobFire events** in 24 annual files.
The app lists every event. The [complete geometry release](GLOBAL_GEOMETRY.md) covers all rows. A subset of **26,583** also has simplified preview outlines. These views overlap.
Do not add the catalogue counts to the grid. The index and 24 annual files
occupy 55,395,959 bytes in the reference build.

## Source and scope

European Commission, Joint Research Centre (JRC), Global Wildfire Information
System (GWIS), [GlobFire individual final perimeters](https://gwis.jrc.ec.europa.eu/apps/country.profile/downloads).
Downloaded 12 December 2026. The [release notes](https://gwis.jrc.ec.europa.eu/downloads/country.profile/GF_README.txt)
identify the July 2026 archive of MODIS MCD64A1 Collection 6.1 as the input.
Each index row links to the corresponding full compressed GeoPackage.

The JRC grouped burned pixels (roughly 463 m) using ST-DBSCAN with spatial
and temporal neighbourhoods of 1.1 km and three days. One event can contain
disconnected patches. Small burns may be absent and a single incident may be
split across events. The files do not classify cause, identify ignitions or
provide daily progression. Their IDs and event definition are incompatible
with older GlobFire releases, including the original
[Artés et al. (2019) study](https://doi.org/10.1038/s41597-019-0312-2).

The release notes describe a nominal minimum of four pixels (about 86 ha).
The actual `ba.area_ha` values reach **43 ha**, with **2,374,269 records below
86 ha**. We retained them all in the grid. We found **121,212 events ending in
a later year**. They stay with their start year. The last recorded date in the
2025 file is 31 December 2025. Fires near that boundary may be incomplete.

## Reading the files

Fetch `data/processed/global-atlas/index.json`, then resolve `years[].file`
relative to the index. No online API or runtime processing is required.

- `count` is the full annual row count. Each distinct GWIS `id` contributes
  once to `grid` as a GEOS point on the source multipolygon, rounded to six
  decimal places. Geometries spanning more than 180° of longitude are
  unwrapped and split at the antimeridian before computing points or rings.
  Each nonempty 1° cell holds `[centreLon, centreLat, count]`
  with centres at floor(coordinate) + 0.5. A fire spanning cells contributes
  to one cell only. Cells have different ground areas at different latitudes.
  Use this as event frequency per cell, never as hectares or fires per km².
- `shown` counts `events`, the union of the 250 largest annual events worldwide
  and the largest event of at least 1,000 ha in each 3° × 3° cell, aligned to
  multiples of 3° in both directions. Ties favour the lower numeric source ID.
  `minHa` is the smallest displayed area that year. Other fires above that
  value can be absent. The sample supports browsing, not statistical inference.
- `id` is the original event ID as a string, distinct from the local SQLite
  `fid`. `lon` and `lat` use the same point as the grid. `start`, `end` and `ha`
  preserve `initialdate`, `finaldate` (calendar dates) and `area_ha` from `ba`.
- Each entry in `rings` is a separate closed exterior in WGS84 longitude,
  latitude order. Draw each separately. Holes and small components can be
  omitted. Douglas–Peucker simplification starts at
  `0.0045 × (ha / 20000) ^ 0.25` degrees per component. If the marker falls
  outside, the tolerance halves, with coordinate precision increasing from
  four to six decimals after two attempts. Use the original downloads for
  spatial analysis. Never measure area from these outlines.

## Reproduction

Run from the repository root with Python 3.12 and curl. The reference build
used Python 3.12.16, NumPy 2.5.3 and Shapely 2.1.2 (GEOS 3.13.1). Other GEOS
versions may produce slightly different points or outlines.

```sh
python3 -m venv data/cache/global-atlas/venv
source data/cache/global-atlas/venv/bin/activate
python -m pip install numpy==2.5.3 shapely==2.1.2 pytest
python -m pipeline.global_atlas.build --jobs 2
python -m pytest -q pipeline/tests/test_global_atlas.py
```

The first run downloads 4,547,648,682 compressed bytes plus the release
notes into `data/raw/global-atlas/`. Allow about 7 GB of free disk space with
two workers. Each worker temporarily expands one GeoPackage under
`data/cache/global-atlas/`. Both directories are ignored. Subsequent builds
reuse the source files. Only the index and 24 annual JSON files belong in
`data/processed/global-atlas/`.

`pipeline/global_atlas/SHA256SUMS` records locally computed fingerprints of
the original HTTPS downloads. They pin these copies, without implying an
independent publisher signature. A mismatch stops the build. Check for a new
release before replacing a fingerprint. Remove a corrupted local copy or
partial download before retrying. The pipeline checks gzip integrity, SQLite
quick_check, geometry metadata and headers, positions, dates, areas, feature
counts, global ID uniqueness and a 60,000,000-byte output limit. All years
must pass before the output is replaced.

Offline tests check the exported contract, counts from independent SQL
queries, cell alignment, selection rules, IDs, dates and every drawable ring.
The reference export has 175,357 occupied cell-year combinations and 67,259
closed exterior rings. Across the 24 years, all 6,000 global leaders matched
the SQL ranking by ID, hectares and both dates.
The source audit can be repeated in the SQLite shell after decompressing an
annual GeoPackage into the cache directory.

```sql
SELECT count(*), count(DISTINCT id), min(area_ha), sum(area_ha < 86),
       sum(substr(finaldate, 1, 4) > substr(initialdate, 1, 4))
FROM ba;

SELECT id, area_ha, substr(initialdate, 1, 10), substr(finaldate, 1, 10)
FROM ba ORDER BY area_ha DESC, id ASC LIMIT 250;
```
