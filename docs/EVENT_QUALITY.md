# Reading uncertainty in a daily fire reconstruction

A date on a [GlobFire](https://doi.org/10.1038/s41597-019-0312-2) footprint can be less precise than a one-day replay suggests. Each record now has a compact summary of the **Burn Date Uncertainty** and quality flags of the underlying [MCD64A1.061](https://doi.org/10.5067/MODIS/MCD64A1.061) cells. The original data are available in [Chronicle v2](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-chronicle-v2). See the [MODIS burned area user guide](https://data.lpdaac.earthdatacloud.nasa.gov/lp-prod-public/documents/MCD64_User_Guide_V61.pdf) for the product definitions.

[Ourense, August 2025](https://aleetreny.github.io/fireline-atlas/?case=21391187&gy=2025) illustrates the practical difference. Across the 1,767 uniquely dated cells the median uncertainty is 3 days, the 95th percentile is 6 days and the maximum is 7 days. Thirteen cells carry the contextual relabel flag and none carry the shortened mapping period flag. Daily totals can help locate a period of expansion. An analyst should consult the [original estimates per cell](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-chronicle-v2/event-2025-21391187.zip) before assigning a specific day to a part of that footprint.

## What the summaries measure

* Use the cells with one compatible burn date in the event window. Exclude unresolved and conflicting dates from every statistic. Keep their counts separately from the [daily register](CHRONICLE.md). The four events without an eligible cell have null statistics.
* Compute the median of the uncertainties in days, averaging the two middle values for even sample sizes. For the 95th percentile, select rank `ceil(0.95 × m)` in increasing order starting from 1, where `m` is the number of uniquely dated cells. The maximum identifies extreme values that the median can hide.
* Count the contextual relabel flag (QA bit 3) and shortened mapping period flag (QA bit 2) separately. A cell may have both flags. Divide each count by `m` if reporting percentages. Neither flag alone establishes an error.
* These are summaries of product uncertainty across cells. They cannot establish a probability interval for the event, a precise ignition date, a cause, or a forecast. The same calendar step can contain cells with very different uncertainties.

## Verified coverage for 2002–2025

| Measure | Count |
|---|---:|
| Records in all 24 annual registers | 12,567,011 |
| Records with non-null statistics | 12,567,007 |
| Uniquely dated event cells | 424,455,878 |
| Cells with conflicting dates, excluded | 109,339 |
| Events with median uncertainty of at most one day | 7,480,697 |
| Events with 95th percentile over seven days | 376,998 |
| Events with maximum over seven days | 436,032 |
| Events with contextual relabeling | 4,669,269 |
| Contextually relabeled cells | 13,437,489 |
| Events with shortened mapping periods | 37,063 |
| Cells with shortened mapping periods | 184,299 |

These categories can overlap. The units are event records and cells within records. Several records may represent parts of one physical incident.

## Browser contract

Fetch just one `YYYY.bin` on demand. Each gzip member decompresses to `8 + 7*n` bytes. The first four bytes are ASCII `FEQ1`. Read the row count `n` as uint32 little-endian at byte offset 4. Match the year and row count to the annual points register. The zero-based index `i` is the original row in that register and in the matching FLC1 day file. Filtering or reordering search results changes display order, so retain the original row index. The file uses columns for efficient compression.

| Byte offset | Type | Statistic | Null |
|---|---|---|---:|
| `8 + i` | uint8 | Twice the median in days | 255 |
| `8 + n + i` | uint8 | 95th percentile in days | 255 |
| `8 + 2*n + i` | uint8 | Maximum in days | 255 |
| `8 + 3*n + 2*i` | uint16 LE | Contextually relabeled cells | 65535 |
| `8 + 5*n + 2*i` | uint16 LE | Shortened mapping period cells | 65535 |

Read potentially unaligned uint16 values with `DataView.getUint16(offset, true)`. Test for null before dividing the median by two. All five fields are null together. An unavailable year should display as unavailable. In the 2025 register, zero-based row 69,339 is event 21391187 and contains `[6, 6, 7, 13, 0]`.

## Rebuild and check

Provide the [v2 release](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-chronicle-v2) assets `days.zip` and all 24 `qa-YYYY.bin` files in one directory. The independent check also requires `catalogue.parquet` and the uncompressed annual registers from [globfire-points.zip](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-data-v1/globfire-points.zip).

```sh
python -m pipeline.chronicle.event_quality --source data/cache/chronicle/native/release
python -m pipeline.chronicle.event_quality --verify --source data/cache/chronicle/native/release --points data/cache/global-atlas/points
python -m pytest -q pipeline/tests/test_event_quality.py
(cd data/cache/chronicle/event-quality && shasum -a 256 -c SHA256SUMS)
```

The generator checks the [frozen index](../data/processed/chronicle/index.json), SHA-256 inputs, matching cell counts and masks, annual histograms, aggregate counts and decoded bytes. The independent check compares all 12,567,011 event IDs, maxima and QA counts with the scientific catalogue. It verifies both quantiles directly against the unsorted source cells by counting values above and below each estimate and checking the midpoint for even samples.

The resulting `data/cache/chronicle/event-quality/event-quality.zip` contains 24 annual files, `index.json`, `README.txt` and `SHA256SUMS`. The measured archive size is 16,990,035 bytes. The [generator](../pipeline/chronicle/event_quality.py) rejects counts that exceed the format and an archive of 21 MB or more.
