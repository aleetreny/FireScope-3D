# US wildfire situation reports, 1999–2020

[Download the US archive](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-us-reports-v1/us-reports.zip) · [All California joins](../data/processed/us-reports/gofer.csv) · [St. Denis et al., ICS-209-PLUS v3](https://doi.org/10.6084/m9.figshare.19858927.v3) · [Data paper](https://pmc.ncbi.nlm.nih.gov/articles/PMC9958120/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

This Fireline Atlas derivative connects situation reports to historical satellite reconstructions. Ask when the recorded area changed, when a report first mentioned losses and what other figures were reported at the same time. The unit of observation is **one archived report**. Multiple reports can concern one day or even share the same timestamp.

The wildfire package from the [versioned source](https://figshare.com/articles/dataset/All-hazards_dataset_mined_from_the_US_National_Incident_Management_System_1999-2020/19858927/3) comprises 34,622 incidents, 182,826 cleaned reports and 4,764 complex associations in the three tables used here. All rows of those tables are retained. The authors' deleted records, all-hazards table, narratives, contact names and auxiliary geography files are excluded. The US reporting system concentrates on incidents that require a status report. It cannot establish the number of all US wildfires. This derivative also includes source types WFU (772), RX (144) and CX (65). Filter `INCTYP_ABBREVIATION = 'WF'` to restrict the full registry to its 33,641 WF entries.

## Files and interpretation

* `incidents.parquet` is a GeoParquet point layer. The attributes include final outcomes and can leak future information. A total of 34,200 rows have coordinates in range with neither component zero. The other 422 keep null geometries. Location confidence and update fields travel with the points. Treat a location as approximate.
* `reports.parquet` contains every archived situation report, sorted by incident, recorded end timestamp and original row. Join on `INCIDENT_ID`. Each incident's report count matches its `INC_MGMT_NUM_SITREPS`. The register contains 180,329 distinct incident and time pairs. No ties were removed. One-based `source_row` identifies the row within its original CSV after the header.
* `complexes.parquet` retains relationships to named complexes including 3,954 records where the two IDs agree. Do not add member and complex areas or damages. Keep source identifiers, even when a counterpart is absent.
* `gofer.csv` and `cases/` support comparison with the California GOFER-Combined records. They include 1,364 reports for 17 proposed associations. Names, report dates, reported areas and satellite estimates remain separate. Eleven 2021 cases fall outside this release. Satellite data credit goes to [Liu et al., GOFER](https://zenodo.org/records/10442843), CC BY 4.0.
* `reference/` contains original CSV field definitions from the authors. `index.json` gives the sources, SHA-256 digests, totals and data quality counts.

Timestamps remain strings as published. Of the reports, 9,194 have a date only and 130,171 lack a local time zone. A timestamp may describe submission and does not establish public availability. Do not interpret missing times as midnight or synchronise them automatically with UTC satellite acquisitions. The database was cleaned retrospectively. These data are excluded from the as-of forecasting benchmark.

The source fields are preserved. The `area_ha` and `final_ha` conversions use 0.40468564224 ha per acre. Area decreases occur on 1,934 successive rows, including tied times and corrections. Neither containment nor satellite spread can be inferred from them. The boolean flag records a decrease in reported area only.

**Containment needs a unit check.** `contained_or_completed_pct` requires explicit PCT and a value in [0,100]. This leaves 86,996 values. The raw column mixes percentage, MMA and unknown units. There are 136 explicit PCT rows outside the range. The metric can mean containment or completion, depending on the record. Two negative evacuation totals remain in the raw fields with null derived totals. Personnel totals are derived by the source and 32,308 are fractional. Investigate extreme values before use. Totals to date, personnel snapshots, threatened structures and costs must never be summed across reports. Missing fields carry no assertion about conditions on the ground.

## Satellite crosswalk

Search for the same normalised name in California, a reported point within the GOFER frame and a discovery date within seven calendar days of the first satellite timestamp. Preserve thirteen direct candidates and flag four for review. A review flag denotes an alias (CZU AUG LIGHTNING or SLATER), an offset over two calendar days or a reported-to-satellite area ratio differing from one by more than 0.25. The reported July Complex area is approximately 1.94 times its GOFER estimate. This difference deserves investigation of incident grouping. No candidate establishes a confirmed identity.

For an example, inspect `cases/gofer-2019-kincade.csv`. The first two reports on 24 October 2019 both record 10,000 acres. The recorded count of destroyed structures changes from 0 to 49. That is evidence of a reporting change. The timestamps cannot establish when the structures were lost.

## Reproduce

From the project root, install the [pipeline dependencies](../pipeline/chronicle/requirements.txt) and cache the pinned GOFER index with `node frontend/scripts/atlas-data.mjs`. Run `python -m pipeline.us_reports.build`. The producer verifies the Figshare digests before opening the two files. The resulting ZIP and its manifest are under `data/cache/us-reports/`. Reuse the source attribution and identify further changes under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
