# Sentinel-2 reflectance checks and four revised records

[Download corrected files](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-lab-v2.1) · [Tile comparisons](lab/sentinel_offsets.csv) · [Changes per case](lab/spectral_revision.csv) · [Research methods](ATLAS_LAB.md)

The question is whether the reflectance offset had already been removed in the cloud-optimized GeoTIFF used in the research release. Subtracting it again can exclude valid pixels or change the denominator of a normalized ratio. Data providers flag this issue in the [Earth Search discussion](https://github.com/Element84/earth-search/issues/71). The offset and processing baselines are described in the [Copernicus Sentinel-2 products documentation](https://sentiwiki.copernicus.eu/web/s2-products). Pixel comparison follows the approach of [Rusydi's Earth Search investigation](https://galerigis.com/en/blog/sentinel-2-earth-search-offset).

## Checks against a second distribution

We screened every Sentinel-2 image used for the 237 same-sensor pairs. Counting reuse and multiple tiles separately yielded 617 product references. Of these, 315 references to 218 distinct products have processing baseline at least 04.00. We sought the same platform, sensing time, orbit, tile and processing baseline on the [Planetary Computer](https://planetarycomputer.microsoft.com/dataset/sentinel-2-l2a). Processing dates may differ. Both copies derive from Sentinel-2, so agreement compares distributions only.

For each match the script requires exactly equal raster shapes, projections and transforms. It reads aligned 256 × 256 windows at the study centre or the closest inside the tile. It compares positive, unsaturated digital numbers in B8A and B12. Delta is the reference minus the Earth Search copy. Near zero is consistent with keeping the encoded offset. Near +1,000 is consistent with prior removal. The check operates on both band medians. A flag alone or an unusual dNBR value cannot establish an error.

We obtained 448 band comparisons with 29,360,128 pixel pairs, covering 224 uses of 148 distinct products. For the remaining 91 uses (70 products), 69 had a different processing baseline and 22 lacked the corresponding tile in this query. The tables leave these comparisons empty. All 219 matched references marked as already adjusted had median deltas from 987 to 1,034. Five marked unadjusted had a matching reference. One January 2022 acquisition over Montenegro had deltas of 22 and 13. We kept the original offset handling for it. Its long seasonal window remains a separate caution.

Four products marked unadjusted had both deltas within 15 of +1,000. The revised producer uses the already harmonised values **only for these four exact original IDs**. This retains the original dates, masks and sampling grid. The positive-reflectance test can admit more pixels.

| Case | Affected observation | Previous median dNBR | Revised median | Valid sampled pixels before → after revision |
|---|---|---:|---:|---:|
| medeu-203655 | 2022-07-03 | 0.5146 | 0.3838 | 52,116 → 53,668 |
| medeu-205433 | 2022-07-12 | 0.6423 | 0.3214 | 8,235 → 49,138 |
| medeu-207591 | 2022-08-13 | 0.8874 | 0.5639 | 56,554 → 57,487 |
| medeu-209136 | 2022-08-20 | 0.6304 | 0.6079 | 30,979 → 48,947 |

dNBR measures a spectral difference and cannot establish burn severity without further calibration. Disclosure and attribution for modified Copernicus Sentinel data apply as in the original research release. Fire extent, weather, thermal associations, GOFER and the emergency delivery benchmark are unchanged.

## Reproduce

Stage the original laboratory archives from [v2](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-lab-v2) and the [GIS edition](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-gis-v1) in `data/cache/lab`, with `lab.zip` extracted in `stage`. The corrected derivative is written to `revision`. Preserve the source catalogs to reproduce a comparison, since remote product listings can change.

1. Run `python -m pipeline.lab.offset_check`. Blank rows preserve unmatched references. Access signatures are temporary and never included in the output.
2. Review the two band medians, original product identifiers and denominators. Run `python -m pipeline.lab.spectral_revision`. The producer requires two matching bands for each exception and verifies that only the expected member of each pair changed.
3. Check the hashes in `docs/lab/revision-SHA256SUMS`. The new `lab.zip`, `spectral.zip` and `fireline-gis.zip` replace the corresponding downloads for these observations. The archived [v2 benchmark evidence](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-lab-v2/evidence.zip) remains current.
