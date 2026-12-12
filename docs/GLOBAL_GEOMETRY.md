# Final perimeters for the full GlobFire point register

[Geometry release](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-shapes-v1) · [Annual registers](ATLAS_DATA.md) · [Coverage and interpretation](GLOBAL_ATLAS.md) · [Binary specification](ATLAS_LAB_CONTRACT.md#all-globfire-final-perimeters)

All **12,567,011** annual records from 2002–2025 have an entry in this archive. The older library of 26,583 simplified outlines remains a preview and fallback for selected records. The point register, preview and complete geometry describe the same events. Do not add those counts.

Source credit goes to the European Commission, Joint Research Centre (JRC), [Global Wildfire Information System](https://gwis.jrc.ec.europa.eu/apps/country.profile/downloads). These are modified GlobFire final perimeters derived from MODIS MCD64A1 Collection 6.1. Consult the [release notes](https://gwis.jrc.ec.europa.eu/downloads/country.profile/GF_README.txt) and [pinned file digests](../pipeline/global_atlas/SHA256SUMS). Event start and end dates do not establish dates at individual vertices. Separate components may belong to one record. Several incidents can merge, small burns can be absent and the boundaries follow a roughly 463 m pixel grid. No fine-scale spread, ground survey or ignition coordinates can be inferred.

## Encoding and checks

The archive `shapes.zip` is 153,587,119 bytes. Its SHA-256 is `ef580472b608e9c62e9ddb4faa8a89fb14a1de5b637f9446b630ba46fe6df022`. Download each year's gzip data separately from `atlas/shapes/{year}.bin`. The index includes a hash of the exact corresponding `points/{year}.bin`. Never substitute another GlobFire release or sort the register without retaining the original ordinal.

The mapper checks that each original geographic vertex lies on the sinusoidal MODIS grid within 0.001 cell along each axis. The measured maximum among compact records was below 0.000011 cell. Removing repeated consecutive vertices leaves unit east, north, west and south edges. Store each direction in two bits and preserve component and hole boundaries. Reconstructing regular vertices on the native grid removes small coordinate roundoff from the source reprojection. The resulting rings are a representation of sensor cells. Report the upstream area field, never a count of displayed pixels.

For regular records this encodes **359,634,174 edges**, **16,069,565 exterior components** and **2,848,835 holes**. The 13 exceptional records cross the antimeridian. They retain their original WKB payload with a zero-ring sentinel. A separate display derivative unwraps longitude relative to the registered point and repairs invalid planar polygons if needed. Its longitudes may extend just beyond ±180°. Those records are also included in the Pages fallback. The original WKB remains in the release.

A C++17 encoder checks a one-to-one match with every ID in the earlier release, and verifies ring starts, hole flags and all steps against the source at export. A separate Node decoder checks annual hashes, headers, counts, closure of each compact ring, exception bounds and complete consumption of every byte on every Pages build.

## Rebuild

Use the original pinned raw annual archives and the annual point files under `data/cache/global-atlas/points`. The original data builder will fetch missing GeoPackages. Install the dependencies from [the atlas pipeline](../pipeline/atlas/requirements.txt), SQLite development headers and a C++17 compiler. From the project root run

```sh
python -m pipeline.global_atlas.chains
python -m pipeline.global_atlas.dateline
node frontend/scripts/atlas-data.mjs
node pipeline/global_atlas/verify_chains.mjs
python -m pipeline.atlas.validate
```

The last three commands use the pinned release assets and check the exact annual register. The producer reads only locally verified GeoPackages. Temporary decompressed files are removed per year. Source timings and event definitions are unchanged.
