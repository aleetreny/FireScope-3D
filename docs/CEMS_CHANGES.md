# Changes between consecutive Copernicus deliveries

Contains modified Copernicus Emergency Management Service information (2023–2026).
© European Union, 2012–2026. [Terms](https://mapping.emergency.copernicus.eu/terms-and-conditions/)
and [attribution](https://mapping.emergency.copernicus.eu/about/citation-guidelines/).
The European Union does not endorse this analysis.

[Download all maps](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-evidence-v1/cems-changes.zip) · [Release notes](https://github.com/aleetreny/fireline-atlas/blob/main/docs/ATLAS_LAB.md) · [Original derived mask collection](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-lab-v2)

## What did a new map actually add?

Open `delivery_audit.csv`. Filter by `aoi` and sort by `delivered`. This inventory contains all 480 eligible version-one delineations in the frozen Fireline Atlas lab v2 release. There are 152 first maps and 328 comparisons across 94 activations. The order follows reported delivery. Acquisition and delivery times use the lab convention of UTC for timestamps without an offset. Across the 480 products the median lag from the last image to recorded delivery was 552 minutes, with a 90th percentile of 1,601 minutes. This sample is selective and historical. A delivery field cannot verify when a particular file actually became public.

Open the corresponding `changes/*.tif` in QGIS using a palette of discrete integer classes. The previous product for the same area is listed in `previous`. In 108 comparisons the two grid definitions differ. Those earlier vector layers were rasterized again on the *current* grid directly from the source geographies. All masks use the image footprint within the area of interest after subtracting unanalysed polygons. A 120 m equal-area cell covers 1.44 ha. Cell centres determine membership. Narrow boundaries can move between cells as a result of sampling.

| Code | Previous state | Current state | Interpretation |
|---|---|---|---|
| 0 | unavailable | unavailable | Neither assessed, stored as nodata |
| 1 | unavailable | outside mapped burn | New coverage |
| 2 | unavailable | mapped burn | Newly seen scar, earlier state unknown |
| 3 | outside mapped burn | unavailable | Lost coverage |
| 4 | outside mapped burn | outside mapped burn | Stable classification |
| 5 | outside mapped burn | mapped burn | Newly classified as burned on common coverage |
| 6 | mapped burn | unavailable | Lost coverage of a scar |
| 7 | mapped burn | outside mapped burn | Removed classification, look for a revision |
| 8 | mapped burn | mapped burn | Persistent mapped scar |

The nine columns from `outside_both` through `still_burn` are cell counts in code order. “Clear” means outside the mapped burn on assessed support. The shared support is codes 4, 5, 7 and 8. A blank denotes a first map for which no prior comparison is defined. Count only within the current rectangle. Areas beyond its edges are absent from all nine categories. `grid_sha256` covers the corresponding change GeoTIFF. `source` points to the official versioned product.

**Ourense Province, EMSR837-AOI01.** The product delivered on 21 August 2025 contains 14,746 burned cells without comparable previous coverage and 7,757 cells newly classified as burned where both maps assessed the ground. Another 2,494 previously mapped burned cells changed classification. Timing the fire from the raw difference between product totals would conflate these processes. An AOI can contain multiple incidents. Avoid equating this whole area with a single satellite event.

In 61 of the 328 comparisons more burned cells appear on previously unassessed ground than on comparable ground. In 198 pairs at least one previous burned classification disappears within shared coverage. These counts include edge effects, changes in imagery, mapping practice and revisions. They are unsuitable for estimating fire spread velocity. One delivery (Santa Cristina d'Aro, EMSR888-AOI01, DEL_PRODUCT_v1) ends its acquisition window before that of the preceding delivery. It has `older_end` in the CSV. These are retrospective comparisons and must stay separate from forecast inputs.

## Rebuild

Use the repository's `pipeline/lab/requirements.txt` environment. Stage the pinned `lab.zip` at `data/cache/lab/lab.zip` and the original CEMS vector members via `python -m pipeline.lab.inventory` followed by `python -m pipeline.lab.cems`, preserving the exact source versions. Run `python -m pipeline.lab.delivery_audit`. The archive is checked against `docs/lab/SHA256SUMS`. The pipeline checks grid digests, source member hashes, state totals and GeoTIFF readback. Each site and update is counted separately. The index is committed to `docs/lab/delivery_audit.csv` and the GeoTIFFs are written to `data/cache/lab/delivery-audit/`.
