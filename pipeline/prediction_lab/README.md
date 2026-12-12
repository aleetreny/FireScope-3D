# Prediction lab · December 2026 run

[Design and limitations](DESIGN.md) · [Unchanged CEMS protocol](../../docs/LAB_PROTOCOL.md) · [Chronicle](../../docs/CHRONICLE.md) · [Native MODIS audit](../../docs/NATIVE_MODIS_STUDY.md)

**Historical product reconstruction only.** The new experiment predicts whether a positive MCD64A1 entry will appear within a fixed 11×11 window. Neither today's availability nor the actual progression of a flame front can be inferred. The CEMS study forecasts a different outcome with delivery times. Do not combine its sample, scores or calibration with this run.

## Cohort and denominators

Rebuilt all **445,483,242** distinct positive location-days in the 24 annual [MCD64A1.061](https://doi.org/10.5067/MODIS/MCD64A1.061) archives. Annual cardinalities must agree with the native audit, including 21,332,437 observations outside [GlobFire](https://gwis.jrc.ec.europa.eu/apps/country.profile/downloads). Restored dates from conflicts and previous-year tails before extracting windows. This removes the final perimeter as a spatial filter. The retrospective register still affects eligibility, incident identity and the day-one anchor. Detection, date uncertainty of days, possible merging and splitting, nearby correlated incidents and the observed dense-core requirement limit interpretation.

Of 12,567,011 register entries, 12,500,393 unique first-date anchors had calendar room for the fixed horizon. 3,144,438 met the local day-one screen. Removing overlapping space-time windows left 2,975,145 distinct IDs. There is no activity or completeness test on later days. Train 2002–15 (1,820,335), calibration 2016–18 (334,628), test 2019–25 (820,182). Among test windows 368,499 had at least one day-three addition. Growth Brier omits three fully occupied origins. Where defined it scores **all** previously unmarked cells. Every episode weighs equally after averaging over its own eligible cells.

| Model | Common Brier | Growth Brier | Whole-window target covered | Mean added km² | GOFER common Brier |
|---|---:|---:|---:|---:|---:|
| Persistence | .015382 | .017617 | 100%* | 23.72 | .092562 |
| Radial | .014541 | .016615 | 83.89% | 4.54 | .084018 |
| Rothermel scenarios | .062218 | .069153 | 83.89% | 4.54 | .070923 |
| Extra Trees | .014193 | .016182 | 80.84% | 3.41 | .076031 |
| Temporal CNN | .013655 | .015541 | 80.72% | 3.11 | .082648 |
| Physics correction | .014489 | .016541 | 81.30% | 3.71 | .081964 |
| Equal ensemble | .013855 | .015778 | 80.72% | 3.23 | .079740 |

*Persistence needs the whole domain and is withheld. The other models use fixed thresholds from rank 267,704 in calibration. Width is the mean area of previously unmarked cells included. The criterion is simultaneous inclusion of every marked cell in an episode. The ensemble covered 662,039 of 820,182 and included all cells in 78 windows. No guarantee under temporal shift.

**Exploratory subgroup check added after the pooled scores.** With the same threshold the ensemble covered 274,132/348,349 (78.69%) when the second map had added marks and 387,907/471,833 (82.21%) otherwise. The panel withholds example envelopes if aggregate coverage or coverage in that example's day-two group is below 80%. This is a retrospective reporting decision. There is no refit, test-based threshold or claim of future selective coverage.

Withholding day two raises common Brier from .015382 to .032444 for persistence, .014193 to .028730 for trees, and .013655 to .027921 for the net. Delayed net minus timely persistence was +.012539, positive in each test year. This compares one simulated delay against a particular model change. No real delivery time exists here.

**Source shift.** Only 25 of 28 [GOFER-Combined](https://zenodo.org/records/10442843) incidents have all three specified hours. Rasterize the original polygons around a point of the first snapshot, never the atlas image or final bounding box. Count the union of the three samples. Growth Brier has 23 eligible origins. Every nontrivial transferred envelope covered only 15/25, so all are withheld. This also changes event selection, geometry, geography and label construction. Some physical events could be in the MODIS test period. No cross-source pooling.

**CEMS remains separate.** Fixed 12 h study has 13 test activations and 42 pairs. The secondary 24 h study has 9 and 21. The displayed differences use the corresponding observed common or growth denominator. The separate sharp bounds divide by the entire origin domain, including hidden cells. For the six-hour delay the 12 h observed contrast +.04450 exceeds the whole-domain upper bound +.04346. Neither is a confidence limit for the other. Source, protocol, maps and forecasts remain unchanged.

## Models and evidence

The net receives day-one marks, additions and an availability channel. Six AdamW epochs, seed 417, 3×3 convolutions with dilation 1/2/1 and a 1×1 head. Randomly hide day two on half the training presentations. Extra Trees uses one uniformly drawn location per episode in each arm, 32 trees, depth 12 and minimum leaf 100. Export exact probabilities on the finite feature grid. Train radial isotonic regression and hybrid frequencies only on timely training rows. The hybrid uses 32 pseudo-observations at the physical scenario frequency per bin as shrinkage, never as evaluation labels.

The [Rothermel single dead fuel equations](https://www.fs.usda.gov/rm/pubs_series/rmrs/gtr/rmrs_gtr371.pdf#page=18) use the Albini adjustment, 0.034 lb/ft² dry grass, depth 1 ft, surface-to-volume ratio 3500 ft⁻¹, extinction 12%, still air and no slope. Cross 3/6/9/12% moisture with 3/6/12/24 active hours. These assumed scenarios do not measure incident fuel, wind or suppression. The ensemble averages trees, net and corrected physics. No hyperparameter search on calibration or test.

The three display maps are cumulative observations, probability (rounded to a per-thousand display grid with square-root colour intensity), and recorded outcome. Fourteen Iberian-sector examples use the first ID in each test year in two day-two strata (≥5 additions and none). All 42 maps were checked against the HDF rasters. All 25 eligible GOFER examples are navigable. No example is selected by forecast error. Aggregate scores use unrounded predictions.

## How much does coverage cost when a window grows?

An unchanged window already fits inside a region that contains the previous footprint. For the ensemble, coverage among windows with new marks is 210,356 / 368,499 (57.08%), compared with 662,039 / 820,182 (80.72%) overall. On GOFER it is 5 / 15 with additions and 15 / 25 overall. This breakdown uses the outcome and cannot identify a forecast subgroup in advance.

An exploratory sensitivity analysis, added after reviewing the scores, calibrates the same rank rule on just the 159,015 windows in 2016–18 with additions. It applies the resulting fixed threshold to **all** test windows. No forecast or model changed. On MODIS the mean additional area rises from 3.23 to 8.47 km² per window. Coverage among windows with additions reaches 292,218 / 368,499 (79.30%). GOFER reaches 11 / 15 (73.33%), with mean additional area increasing from 3.80 to 8.07 km². This trade-off needs confirmation on fresh data. The main example map still uses the original calibration and abstention rules.

## Reproduce from the staged source archive

Run at the repository root. The preparation interpreter needs NumPy, PyArrow, pyogrio, GeoPandas, Shapely 2.1+ and pyproj. The read-only context interpreter used here already has them. Training uses Modal 1.6.3 and the remote packages pinned in cloud.py. Local inference uses Python 3.12, NumPy 2.2.6, SciPy 1.15.3 and torch 2.8.0. No package changes in the host project are needed.

```sh
export ATLAS_DATA=/Users/alejandrotreny/Proyectos/fireline-atlas/data
export ATLAS_PUBLIC=/Users/alejandrotreny/Proyectos/fireline-atlas/frontend/public/atlas
P="$ATLAS_DATA/cache/context/env/bin/python"
"$P" -B -m pipeline.prediction_lab.prepare
modal run pipeline/prediction_lab/cloud.py
uv venv --python "$P" data/cache/v2/env
uv pip install --python data/cache/v2/env/bin/python numpy==2.2.6 scipy==1.15.3 torch==2.8.0
data/cache/v2/env/bin/python -B -m pipeline.prediction_lab.issue
data/cache/v2/env/bin/python -B -m pipeline.prediction_lab.evaluate
"$P" -B -m unittest pipeline.prediction_lab.test_lab -v
LAB_BROWSER=chrome node frontend/src/modules/lab/test-panel.mjs
```

For UI QA the checkout needs its locked frontend dependencies. The Playwright harness intercepts requests and uses the generated JSON and project styles without a server. It tests the panel in isolation, including route arguments. The parent shell owns case loading, scrolling and mounting. Stage **only** the two files from `data/cache/v2/dist/atlas/v2/lab/` into `atlas/v2/lab/` under the distribution root. Keep `data/cache/v2/lab/` local, including the roughly 5.2 GiB of aligned predictions, archives and models. The output is plain JSON.

## Modal accounting and checksums

App `fireline-forecast-v2`. Estimated function compute **USD 0.0443 total** at [published rates](https://modal.com/pricing), excluding image build, startup, I/O, credits and taxes. No invoice or spend ceiling. CPU task 4 cores and 16 GiB, neural task L4 plus 2 cores and 8 GiB. Per-second rates used were USD 0.0000131/core, 0.00000222/GiB and 0.000206/L4.

- [First attempt](https://modal.com/apps/alejandrotreny100/main/ap-fLq485Yp3IPD2ORUIU4X6I) failed before scoring on the isotonic keyword. Allow USD 0.01553 for both tasks over the 45.95 s remaining after removing the 87.05 s image build from 133 s app time. This is a conservative approximation.
- [Completed fit](https://modal.com/apps/alejandrotreny100/main/ap-kyZrxWcUdtp5pXlkquCp8H) took 21.995 s CPU task and 47.860 s GPU task, USD 0.01390.
- [Exact repeat after replacing three dict constructors with literals](https://modal.com/apps/alejandrotreny100/main/ap-XvarwFiuY5ICtJhzWjMGt0) took 25.289 s and 50.501 s, USD 0.01485. Both model files matched byte-for-byte. Evidence records the repeat matching the committed source. Original reports remain under `data/cache/v2/lab/first-run/`. The forecast manifest and benchmark were unchanged.

| File | SHA-256 |
|---|---|
| inputs.json | e158f02762bd96fb535a674da8f76c574628adbc8de61a5b7d68ca7ce1b5a49f |
| issued/manifest.json | d325d6bc6d29acb2cd0eff1ec2e3a8a35da1fa618cc0cc85981a43098c55e536 |
| cnn.pt | 980278882a1f07bff3ea9c7c014a9ccad057c1219685967b7fb0304ef3aacc12 |
| tables.npz | 4cc13e7f81d0b6a9835158ae4d840a1c4c56324820a55707949983987cffead0 |
| v2 benchmark.json | 651a54088f2fe3b753b255d686226907fb61f95087e8b72e543b898a3fdcef65 |
| v2 evidence.json | cca09779d7680019390f98f8035c502f69c0421cb7d0e71c54722b5f2b8b381e |
| published CEMS benchmark.json | 0c8a25e7cac5ac683f7d736b038de497bdfd5b00e318e44f0d0de4deaa72b093 |
