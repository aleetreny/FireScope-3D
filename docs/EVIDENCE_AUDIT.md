# Fireline Atlas · Offline Evidence Audit

[Download all 286 reports and the signal register](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-evidence-v1/reconstruction-audit.zip) · [Compare the separate Copernicus maps](CEMS_CHANGES.md)

Independent, reproducible, read-only mechanical audit of all **286 wildfire reconstructions** and **21,650 dated maps and hourly extents** shipped in Fireline Atlas:

| Collection | Source | Records | Dated maps / extents | Additional layers verified |
| --- | --- | ---: | ---: | --- |
| European & Mediterranean | FireSpread_MedEU v2 (`medeu-*`) | 103 | 320 dated maps | 103 pre-fire references, 226 gap rows, RGB before/after, WorldCover, dNBR, ERA5, FIRMS, DEM |
| European & Mediterranean | PT-FireSprd v2 (`pt-*`) | 155 | 1,028 dated maps | 443 ignition/active zones, 117 undated layers, RGB before/after, WorldCover, dNBR, ERA5, FIRMS, DEM |
| California hourly | GOFER-Combined (`gofer-*`) | 28 | 20,302 hourly extents | `changes.bin` forward & reverse XOR replay, Terrarium DEM, ERA5, before imagery, FIRMS (plain or `.gz`) |
| **Total** | | **286** | **21,650** | |

> **Non-adjudication principle**: This audit checks mechanical invariants and cross-layer consistency strictly on the archived offline files. Signals classified for review or coverage report verifiable discrepancies between fields or independent layers; they do not establish ground truth, assign fault to an upstream producer, or attribute contextual observations (such as viewport FIRMS thermal detections or retrospective dNBR values) to a specific fire.

## Classification taxonomy

Every observation is assigned to one of four mutually exclusive classes so that genuine mechanical defects are never mixed with upstream caveats, observation gaps, or expected geometric behaviour:

1. **`genuine_error` (`error`)** — Broken mechanical invariant, missing or corrupt asset, invalid polygon topology or ring winding, non-monotonic UTC clock, GOFER binary replay or reversibility failure, area or isoperimetric impossibility, out-of-bounds geometry, or cross-file metadata contradiction.
2. **`source_review` (`review`)** — Observable discrepancy or caveat present in the upstream record or between independent layers (e.g., tabulated vs measured hectares, reversed or conflicting catalogue dates, MedEU outline revisions reducing area, low/negative dNBR inside a mapped burn, single disappearing GOFER cells) that an analyst should inspect before quantitative use.
3. **`coverage_difference` (`coverage`)** — Documented limitation in temporal sampling, imagery availability, spectral cloud screening, thermal detection presence, or metadata completeness that reflects observation coverage rather than an error.
4. **`expected_phenomenon` (`expected`)** — Normal mathematical or archival behaviour: display simplification within the 1.2% native-CRS tolerance, WGS84 ellipsoidal vs projected area offsets, independent per-step simplification boundary wobble on cumulative Portuguese outlines, GOFER early-frame raster quantization and sub-pixel increments, perimeter decreases when expanding lobes merge, UTC calendar-day thermal boundary windowing, centroids outside concave/multipart polygons, and cross-catalogue overlaps intentionally kept unmerged.

## Checks performed across the six audit domains

### 1. Dates and intervals (`dates_intervals`)
- Explicit UTC ISO-8601 parsing, strict monotonic ordering, exact step count and index `start`/`end` agreement.
- European `analysis.json` `intervalH` recomputed independently to `1e-4` h; flags sub-15 min intervals and >7-day gaps as coverage differences.
- MedEU: `preFire < step 1`, sequential step numbers, preserved `originalTime` year inference (`medeu-41562`), valid gap dates inside the observation span.
- PT: `catalogueStart <= catalogueEnd`, step dates inside catalogue bounds, `zoneStart < step 1` (and >90-day offset review), null zone timestamps, `part.start < step.time`.
- GOFER: exact 1.0 h cadence across all 20,274 hourly transitions, `before.json` strictly preceding `start`.
- Imagery bracketing (`before < start <= end < after`) and FIRMS UTC calendar-day bounds, separately quantifying boundary-day detections before exact `start` or after exact `end` as an expected phenomenon.

### 2. Areas (`areas`)
- Positive finite areas on every map and hourly extent; index and `analysis.json` agreement.
- European: independent planar recomputation in native CRS (EPSG:3035 for MedEU, EPSG:32629 for PT) verified within the 1.2% display simplification bound, plus WGS84 ellipsoidal geodesic area verification (`<= 2.5%`).
- MedEU: per-step `reportedHa` vs measured polygon `ha` (`> 0.2 ha` flagged for review).
- PT: `footprintHa >= ha`, `footprintHa` vs catalogue `reportedHa` (`> 5%`), sum of valid `parts.reportedHa` vs dated `ha` (`> 5%`), missing/sentinel part `reportedHa`, and `knownPct` vs `100 * ha / footprintHa`.
- GOFER: exact WGS84 ellipsoidal cell-area integration across the 512 × 512 lon/lat grid at every hourly step, separating early small-extent pixel quantization (`> 10%` when `cells < 200` or `ha < 150`) from final-frame accuracy (all 28 fires within `0.18%`, mechanical bound `<= 2%`).

### 3. Coverage gaps (`coverage_gaps`)
- Mechanical bounds on imagery viewport coverage (`>= 0.98`), WorldCover sample counts (`0 < coverSamples <= totalSamples`), spectral pixel counts and quantiles, MedEU `gaps` structure, and GOFER hourly ERA5 completeness.
- Coverage reporting for MedEU `gaps` (226 rows across 71 cases), cloud/smoke flags and low author quality, PT single-map records (20), PT undated layers (117), PT parts missing start times (85 records / 651 parts), missing PT incident IDs (`pt-145`), cross-sensor withheld dNBR pairs (2), low spectral `validFraction < 0.50` (37), zero viewport FIRMS detections (19), GOFER multi-date pre-fire composites (2), and GOFER static plateaus `>= 24 h` (25).
- Review signal for near-zero or negative `medianDNBR <= 0.05` (3 MedEU cases), explicitly noting phenology, post-fire regrowth, grassland recovery, and partial burn as plausible non-error causes.

### 4. Surface changes and contour (`surface_changes_contour`)
- European `analysis.json` `deltaHa` and geodesic `perimeterKm` (`pyproj.Geod`) recomputed independently; isoperimetric bound `4 * pi * A / P^2 <= 1.01` verified on all 1,348 maps.
- Cumulative monotonicity verified on PT (zero decreases); MedEU net area decreases (2 cases) and outline retractions (`> 2%` and `> 0.5 ha` in native CRS, 4 cases) flagged as `source_review`.
- PT step-to-step geometric differences mathematically tested against the independent simplification wobble envelope `max(tol_prev, tol_curr) * perimeter`; all 1,028 PT steps stay well inside the wobble bound (`expected_phenomenon`, zero genuine retractions).
- PT undated-vs-dated overlap (`> 5 ha` or `> 5%` of undated area) flagged as `source_review` (4 cases).
- GOFER: full forward replay of `changes.bin` verifying strictly ascending in-bounds uint32 flip indices, exact `departed` and `cells` counts on all 20,302 frames, exact stream consumption, and full **reverse XOR reversibility** back to an empty zero bitmap. Also verifies isoperimetric bound across all 20,302 frames, raster boundary perimeter consistency against reported `perimeterKm`, `departed > 0` single-cell departures (4 frames -> `source_review`), sub-pixel area increments (268 frames -> `expected_phenomenon`), and perimeter decreases during lobe merging (968 frames -> `expected_phenomenon`).

### 5. Geometry (`geometry`)
- All 1,908 European layers (1,348 steps + 443 zones + 117 undated layers) verified for ring closure, `>= 4` vertices, finite coordinates, zero consecutive duplicate vertices, ring simplicity (`LinearRing.is_simple`), GEOS polygon validity, exact CCW exterior / CW hole winding counts, European/Mediterranean geographic bounds, containment inside `context/{id}.json` `bbox`, footprint centroid agreement, and PT zone proximity (`<= 500 m`, observed max `<= 100 m`).
- GOFER: 512 × 512 grid metadata, California bbox bounds, center coordinates, 257 × 257 RGB `height.png`, and zero edge clipping of the final mask against the viewport boundary.

### 6. Source coherence (`source_coherence`)
- Read-only cross-file verification of `lab/index.json` flags (including `spectral` flags in `frontend/public/atlas/lab`), `before.json`/`after.json` vs `analysis.json`, square RGB JPEG verification, 768 × 768 ESA WorldCover code set and `coverPct` 100% sums, 512 × 512 `dnbr.png` decoded pixel-level verification against `spectral.json` (all 256 pairs within 8-bit quantization tolerance `0.0079`), Terrarium elevation PNG vs `terrain.json`, FIRMS thermal sorting / bounds / non-negative FRP / in-footprint contextual fraction, MedEU `landCoverPct` sums (`98..102%`), unexpanded PT source codes, and reciprocal `related` overlap links.

## Empirical summary (current snapshot)

Audited offline against both `data/cache/lab/stage` and `frontend/public/atlas/lab` (including all 28 gzipped `thermal.json.gz` files and `spectral` index flags); both trees produce identical check counts and signal classifications:

- **Mechanical invariant checks**: **48,553 / 48,553 passed** (**0 failed**, **0 genuine errors**).
- **Record statuses**: **253 clean** · **33 with source/cross-layer review signals** · **0 with genuine mechanical errors**.
- **Signals emitted**: **0** `genuine_error` · **48** `source_review` · **467** `coverage_difference` · **486** `expected_phenomenon`.

### Complete breakdown of the 48 `source_review` signals (33 records)

| Signal code | Domain | Records | Occurrences | Affected records |
| --- | --- | ---: | ---: | --- |
| `medeu_reported_vs_measured_area` | Areas | 5 | 6 | `medeu-10213`, `medeu-41562`, `medeu-42096`, `medeu-207561`, `medeu-209535` |
| `gofer_departed_cells` | Surface changes and contour | 4 | 4 | `gofer-2020-czu-lightning-complex`, `gofer-2020-dolan`, `gofer-2020-red-salmon-complex`, `gofer-2021-monument` |
| `medeu_contour_retraction` | Surface changes and contour | 4 | 4 | `medeu-12321`, `medeu-16176`, `medeu-18685`, `medeu-51464` |
| `pt_undated_overlaps_dated` | Surface changes and contour | 4 | 4 | `pt-007`, `pt-043`, `pt-059`, `pt-067` |
| `pt_unexpanded_source_codes` | Source coherence | 4 | 4 | `pt-047`, `pt-136`, `pt-143`, `pt-145` |
| `pt_footprint_vs_catalogue_extent` | Areas | 3 | 3 | `pt-113`, `pt-119`, `pt-152` |
| `pt_parts_reported_sum_vs_dated_ha` | Areas | 3 | 3 | `pt-112`, `pt-113`, `pt-152` |
| `pt_steps_outside_catalogue_dates` | Dates and intervals | 3 | 3 | `pt-082`, `pt-127`, `pt-145` |
| `spectral_low_or_negative_dnbr` | Coverage gaps | 3 | 3 | `medeu-42738`, `medeu-43938`, `medeu-199436` |
| `medeu_landcover_sum_off_100` | Source coherence | 2 | 7 | `medeu-217170`, `medeu-219406` |
| `medeu_mapped_area_decrease` | Surface changes and contour | 2 | 2 | `medeu-12321`, `medeu-51464` |
| `medeu_inferred_timestamp_year` | Dates and intervals | 1 | 1 | `medeu-41562` |
| `pt_catalogue_dates_reversed` | Dates and intervals | 1 | 1 | `pt-152` |
| `pt_part_missing_reported_ha` | Areas | 1 | 1 | `pt-152` |
| `pt_zone_null_timestamp` | Dates and intervals | 1 | 1 | `pt-047` |
| `pt_zone_start_large_offset` | Dates and intervals | 1 | 1 | `pt-118` |

## Downloadable outputs (`data/cache/evidence-audit/`)

Every run writes a self-contained, deterministic, checksummed bundle:

| Path | Format | Contents |
| --- | --- | --- |
| `index.json` | JSON | Master manifest for all 286 records with check counts, classification counts, status, review/error codes, and relative paths to per-record reports |
| `summary.json` | JSON | Corpus-level totals, domain aggregates, signal catalog, input index SHA-256 digests, and non-adjudication notice |
| `summary.csv` | CSV | Flat 286-row per-record table for spreadsheet or notebook filtering |
| `signals.csv` | CSV | Flat row-per-signal table across all 286 records with structured JSON evidence |
| `REPORT.md` | Markdown | Publishable corpus-level audit report |
| `records/{id}.json` | JSON | Standalone downloadable per-record machine-readable dossier (all 286 records) |
| `records/{id}.md` | Markdown | Standalone downloadable human-readable dossier with domain table, separated signal sections, and step-by-step / notable-frame breakdown |
| `SHA256SUMS` | Text | Deterministic SHA-256 checksums covering all 577 generated files |

## Reproduction and tests

Run strictly offline from the repository root using the local Python environment:

```sh
# Audit staging lab artefacts (default) and write downloadable reports to data/cache/evidence-audit/
python -m pipeline.evidence_audit --fail-on-error --include-all-gofer-steps

# Verify every generated report checksum
(cd data/cache/evidence-audit && shasum -a 256 -c SHA256SUMS)

# Audit the published frontend gzipped tree directly (read-only)
python -m pipeline.evidence_audit \
  --lab-dir frontend/public/atlas/lab \
  --out-dir data/cache/evidence-audit \
  --fail-on-error

# Run the offline unit and integration test suite
python -m pytest -v pipeline/tests/test_evidence_audit.py
```
