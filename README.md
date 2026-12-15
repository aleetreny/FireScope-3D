# Fireline Atlas

[![Fireline Atlas — Wildfire history in 3D. A globe showing historical fire records.](docs/fireline-atlas.png)](https://fireline-atlas.pages.dev/)

**How did a fire grow, what did each sensor see and when did that information become available?**

[Open the atlas](https://fireline-atlas.pages.dev/) · [Larouco 3D](https://fireline-atlas.pages.dev/?incident=larouco-2025-08) · [Pinhão UAV](https://fireline-atlas.pages.dev/?incident=pinhao-2019-03-01) · [Download for QGIS](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-lab-v2.1)

Fireline Atlas helps wildfire analysts, researchers and instructors study historical incidents. Start with [Covilhã](https://fireline-atlas.pages.dev/?atlas=europe&case=pt-081), follow the dated perimeters and compare them with terrain, satellite imagery and hourly weather. The two detailed incident dashboards below add a satellite reconstruction and a drone computer vision study.

[Inspect La Carolina in 3D](https://fireline-atlas.pages.dev/?layers=replay,scar,event&at=-3.6207,38.2780,13.32&case=effis-281119). Switch between the reference aerial photograph and the 6 and 14 September Sentinel-2 images. Use the [terrain guide](docs/TERRAIN.md) to interpret the relief and [scene search](docs/SCENE_SEARCH.md) to find other dates. This record has a single mapped outline.

[Download the georeferenced case](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-effis-export-v1/effis-281119.zip) · [All EFFIS records for GIS](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-effis-export-v1) · [Extract a case by ID](docs/EFFIS_EXPORT.md)

### Reconstruct, check and compare

[Compare temperature and precipitation before Covilhã](https://fireline-atlas.pages.dev/?case=pt-081&tool=dossier&climate=before-30-1991) with the same dates in other years, then switch to the 90 days after the record ends. [Read the scientific record for Covilhã](https://fireline-atlas.pages.dev/?case=pt-081&tool=dossier) to inspect each capture, compare the footprint with a local land-cover sample and check which monthly VIIRS burn dates fall outside the record. [Laza](https://fireline-atlas.pages.dev/?case=effis-209585&tool=dossier) illustrates the week before the first EFFIS map. [Methods](https://fireline-atlas.pages.dev/methods.html#observation-calendar) · [Product priorities and acceptance criteria in Spanish](docs/PRODUCTO.md)

Each record offers tools suited to its evidence. [Measure a hillside](https://fireline-atlas.pages.dev/?case=effis-216098&tool=twin3d) or [compare two satellite images](https://fireline-atlas.pages.dev/?case=pt-029&tool=twin3d&cv=side&cva=lab-b&cvb=lab-a). Save measurements and notes as a private project, or share a link to the public map. The prediction lab and video analysis are separate atlas tools. [Product guide and validation results in Spanish](docs/PRODUCTO_CARTOGRAFICO.md)

For an example of why publication order matters, open [Ourense at 22:30 UTC on 26 August](https://fireline-atlas.pages.dev/?case=ourense&clock=delivery&time=2025-08-26T22%3A30%3A00Z). The fourth available map was number eight by capture order. Switch clocks to see how later deliveries fill the gaps.

* **[Case file](https://fireline-atlas.pages.dev/?case=effis-281119&tool=dossier&lang=es)** shows the available evidence in 14 sections. The edition indexes 13,363,239 source records with another 9,557 aliases. A single event can have several records. Related records retain their identifiers, source dates and disagreements.
* **[Copernicus timeline](https://fireline-atlas.pages.dev/?case=ourense&tool=twoClocks)** separates observation and delivery for 480 maps of 152 areas. Compare changes over the common footprint in 328 consecutive pairs, then examine newly visible ground.
* **[Compare](https://fireline-atlas.pages.dev/?case=pt-081&tool=compare)** ranks similar cases and shows how much each measurement contributes. The quick world sample contains 49,102 records. The opt-in search streams all 24 years, with fewer comparable variables. **[Ask the analyst](https://fireline-atlas.pages.dev/?case=pt-081&tool=analyst&lang=es)** calculates supported quantities in the browser and links to their map steps.
* **[Prediction laboratory](https://fireline-atlas.pages.dev/?tool=lab)** compares seven historical baselines and models. On 820,182 held-out MODIS windows, 80.72% overall coverage fell to 57.08% when restricted to windows that added cells. The [protocol](pipeline/prediction_lab/README.md) reports transfer, timing, thresholds and an exploratory wider envelope. No live forecast is provided.
* **[Terrain profile](https://fireline-atlas.pages.dev/?case=pt-081&tool=twin3d&lang=es)** samples a transect, with slope, height and the interval between mapped observations. **[Field tools](https://fireline-atlas.pages.dev/?case=pt-081&tool=proTools&lang=es)** keeps notes and imports local to the browser. [Export details and limits](frontend/src/modules/proTools/README.md) cover PDF, CSV, video, GeoJSON, GeoPackage, GeoTIFF and GeoParquet.
* **[Vision](https://fireline-atlas.pages.dev/?tool=vision)** processes a local video in your browser. Burned-area evaluation covers one flight. Smoke evaluation holds out four sites. The exported smoke model marked more than 1% of pixels in 59 of 89 negative controls. [Model cards and reproduction](pipeline/vision_v2/README.md) explain why this remains experimental.

[Distribution and coverage](infra/README.md) · [GeoParquet and analytical tables](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-science-v2) · [Python reader](sdk/README.md) · [Research files](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-research-v2) · [Daily NOAA-20 archive](https://github.com/aleetreny/fireline-atlas/releases/tag/observations-2026)

### Watch a mapped change on the terrain

[Covilhã, map 34 of 40](https://fireline-atlas.pages.dev/?case=pt-081&step=34&fx=1) shows the largest jump in mapped area in that series. Step back once and compare the outlines. [Ourense, fifth mapped burn day](https://fireline-atlas.pages.dev/?case=21391187&gy=2025&step=5&fx=1) shows a daily MODIS estimate. The two clocks have different resolutions. In both views the flame button switches between the mapped evidence and an illustration anchored to it. Flame height, light and movement are artistic choices. A single outline such as La Carolina has no timed spread replay.

## Cite Fireline Atlas

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25231715.svg)](https://doi.org/10.5281/zenodo.25231715) [![Software version](https://img.shields.io/badge/software-v1.0.0-403c36)](https://github.com/aleetreny/fireline-atlas/releases/tag/v1.0.0) · [Citation metadata](CITATION.cff) · [Reproduce two results](REPRODUCIBILITY.md) · [Changelog](CHANGELOG.md)

Treny Ortega, A. (2026). *Fireline Atlas: An Interactive Platform for Global Wildfire Reconstruction, Geospatial Analysis and Reproducible Research* (Version 1.0.0) [Computer software]. Zenodo. [https://doi.org/10.5281/zenodo.25231715](https://doi.org/10.5281/zenodo.25231715)

Use this DOI for version 1.0.0. The [all-versions DOI](https://doi.org/10.5281/zenodo.25231714) points to the latest software release.

Choose **Cite** on the map to include the record, visible evidence and data edition. For a figure or analysis, credit the original data providers separately. The software version and each dataset have independent release histories.

## Evidence available for analysis

| Source | Coverage in the releases | What it can establish |
|---|---|---|
| [GlobFire](docs/GLOBAL_GEOMETRY.md) | 12,567,011 event records with final perimeters, 2002–2025 | Final mapped extent at roughly 463 m resolution. There are no intermediate maps in this source. |
| [Daily estimates and thermal evidence](docs/CHRONICLE.md) | 10,607,050 multi-date GlobFire records, 143,384,347 FIRMS links | Retrospective MODIS burned cells, coverage gaps, thermal acquisition times and confidence. [Open an example in Ourense](https://fireline-atlas.pages.dev/?case=21391187&gy=2025) or [inspect its GIS files](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-chronicle-v2/event-2025-21391187.zip). |
| [Date uncertainty](docs/EVENT_QUALITY.md) | 12,567,007 summaries and four records with no unambiguous date | Compare median, 95th percentile and maximum uncertainty across dated cells. |
| [Global MODIS audit](docs/NATIVE_MODIS_STUDY.md) | 77,184 granules and 21,332,437 positive location-days outside the event crosswalk | Inspect original QA, granule hashes and observations retained separately. |
| [EFFIS](docs/EFFIS_PROFILES.md) | 109,675 records, February 2016 to 11 December 2026 | Dated satellite products, cover classes and source identifiers. Two degenerate records have locations only. |
| [EFFIS and thermal detections](docs/EFFIS_PROFILES.md) | 89,485 searchable windows through 2025 | Separate 631,365 matches on mapping dates from 25,448 during the preceding week. |
| [La Carolina](https://fireline-atlas.pages.dev/?case=effis-281119) | 9 municipal records with 18 dated Sentinel-2 scenes | Check each footprint and 24 hours of ERA5 weather against a detailed orthophoto. |
| [Mainland Portugal](docs/PORTUGAL_OFFICIAL.md) | 68,435 ICNF perimeters, 1975–2025 | Annual mapping and, where linked from 2014, official incident codes, reports of cause and timings. [Download the GIS archive](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-portugal-v1). |
| [Portugal, map by map](docs/PORTUGAL_LINKS.md) | [1,028 dated steps](data/processed/portugal-evidence/steps.csv) across 155 studies | Contrast mapped area, ERA5, nearby thermal detections and independent ICNF chronology. |
| [Spain](docs/SPAIN_ATLAS.md) | 10,654 perimeters, 302 approximate historical points and 151 links to 148 reports | Bombers, MITECO / EGIF and Spanish EFFIS evidence. The 9,557 Spanish EFFIS records also appear in EFFIS. |
| [European and Mediterranean studies](docs/EURO_ATLAS.md) | 258 records, 1,348 dated maps, 238 multi-map sequences | Terrain, 258 pairs of dated satellite images, weather and 256 cloud-screened spectral comparisons. |
| [GOFER-Combined](docs/ATLAS_LAB.md#california) | 20,302 hourly estimates for 28 California fires | Satellite-derived progressions for retrospective playback. |
| [US situation reports](docs/US_REPORTS.md) | 182,826 reports on 34,622 records from the 1999–2020 ICS-209-PLUS wildfire archive | Downloadable report chronology and 17 candidate links to California reconstructions, including four requiring review. |
| [Reconstruction audit](docs/EVIDENCE_AUDIT.md) | 286 dossiers covering 21,650 steps | Trace coverage gaps and review discrepancies for any research record. [Get the reports](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-evidence-v1/reconstruction-audit.zip). |
| [Source reconciliation](docs/SOURCE_RECONCILIATION.md) | 48 signals across 33 records | Trace map, date and area differences back to primary files. |
| [Copernicus changes](docs/CEMS_CHANGES.md) | 328 pairwise change maps | Compare equal-area cells, revisions and changes in the observed footprint at each delivery. [Download all GeoTIFFs](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-evidence-v1/cems-changes.zip). |
| [Copernicus emergency mapping](docs/ATLAS_LAB.md#versioned-emergency-mapping) | 480 first-version deliveries for 152 areas in 94 activations | Acquisition, delivery and spatial support for historical model evaluation. |

**Research and training only.** These are overlapping source records. Adding their counts or hectares can double-count incidents. Small fires can be missed, nearby events can merge and mapped changes can reflect new coverage or revisions. The research downloads contain additional layers beyond what the web interface displays.

## What did the delivery-time experiment find?

At 12 hours, a simple distance-based probability model reduced average Brier loss by 8.2% relative to holding the last map unchanged across 13 held-out activations. The three models had the same mean total-mask IoU at a 0.5 threshold. For the eight activations where a six-hour delay left a usable older map, timely persistence beat delayed trees in all eight activation averages. The nominal 80% envelope covered only seven of 13 activations. The experiment measures mapped change within a fixed domain. It cannot support operational forecasts.

[Protocol and limitations](docs/LAB_PROTOCOL.md) · [Methods and results](docs/ATLAS_LAB.md) · [Portable GIS layers](docs/GIS.md) · [Research archive](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-lab-v2.1) · [Global geometry](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-shapes-v1) · [Base catalogue](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-data-v1)

## Detailed incident dashboards

| | Larouco wildfire | Pinhão drone burn |
|---|---|---|
| **What** | Ourense, Spain, 13–27 Aug 2025: **33,132 ha** in 14 days, 42 × 41 km of terrain | Torre do Pinhão, Portugal, 1 Mar 2019: a prescribed burn, 15 min from a hovering drone |
| **Rebuilt from** | NASA FIRMS detections + 12 dated Copernicus EMS perimeters + Meteosat every 15 min; Sentinel-2 severity and true colour; ERA5 weather | BurnedAreaUAV drone video, camera pose and hand-drawn masks |
| **Checked against** | Three intermediate maps held out individually within the known scar, tuned in-sample, **IoU 0.78 / 0.85 / 0.94** | 46 same-flight validation masks, **IoU 0.92** in the image, **0.90** on the ground |
| **Also** | Sentinel-2 image of each pass draped by date · burn severity · daily fronts · a spread hindcast scored against reality (IoU 0.25, shown as what it is) | Video synced to the map · rate of spread · live analysis of the video in the browser |

Switch with the incident menu or `?incident=pinhao-2019-03-01`. The **Tour** button walks through each incident (16 and 20 chapters), and each tour ends by offering the other.

<table><tr>
<td><img src="docs/img/larouco-sentinel2.jpg" alt="Sentinel-2 image of 16 August 2025 draped on the terrain, with the smoke plume and pyrocumulus over the reconstructed scar"></td>
<td><img src="docs/img/pinhao-live.jpg" alt="Pinhão: the drone video with live analysis drawn over it, burned ground in red and flames in yellow"></td>
</tr><tr>
<td>Larouco on 16 Aug at 11:29 UTC: the Sentinel-2 image of that pass, plume and pyrocumulus included, on the reconstructed scar.</td>
<td>Pinhão: the drone video with <b>Live AI</b>, the burned-area model running in the browser at ~40 fps.</td>
</tr></table>

## What you can do

- **Scrub through time.** The timeline is the single clock for the map, charts, events, video and panels. Zoom into any hour (wheel, pinch or the −/+ buttons), with nights shaded and the real sun and night on the terrain.
- **Read the evidence.** Each layer can be turned off and names its source: the arrival-time front, burn severity, daily isochrones, dated EMS perimeters, FIRMS detections, Sentinel-2 on the day, vegetation that chars, smoke that leans with the hourly wind.
- **Ask.** "When did it grow fastest?", "¿Cuántas hectáreas se quemaron?". The analyst is rule-based: it answers from the data in the browser and cites the moments it used. No language model, nothing generated.
- **Search.** Use keywords over the events and measurements. Optional **visual search** (≈50 MB once) searches what Sentinel-2 or the drone camera saw: "smoke plume", "burn scar", "humo denso". It says "no clear match" when something is not there.
- **Analyse a video.** Live AI runs on the Pinhão footage, or on a video file of your own, which is never uploaded.
- **Rehearse the response.** A simulated fleet (aircraft, drones, crews) works the real front, and every part of it is tagged SIM.
- **Share the view.** A link opens the same instant, camera and panel. It works on phones and tablets (bottom sheet, drawer) and can reopen cached views offline. Video and unvisited data require a connection.

## How it works

```
 OFFLINE, once per incident (Python)                         STATIC SITE (Cloudflare Pages)
 pipeline/larouco/   FIRMS · EMS · Meteosat · Sentinel-2 ·   incidents/<id>/  incident · timeline · events ·
                     ERA5 · MDT25/PNOA → arrival-time field   ───────────────▶  observations · weather · eval ·
                     severity · scenario · basemap · passes   export-static     manifest (methods) · basemap ·
 pipeline/pinhao/    video → learned masks → camera + DEM     (offline build)   Sentinel-2 · visual index · video
                     → polygons · events · eval · frames                        models/  (segmenter, MobileCLIP text)
                                                                                     │
 frontend/  React 19 · TypeScript · Vite · Three.js (custom terrain, fire and sun shaders) · Zustand
            analyst + search (src/agent) · in-browser models (src/ai, ONNX Runtime Web) · simulated ops (src/sim)
```

The full method, the validation tables and every source with its licence are on the [methods page](https://fireline-atlas.pages.dev/methods.html) (source: [`frontend/methods.html`](frontend/methods.html)). The pipelines are documented in [`pipeline/larouco/README.md`](pipeline/larouco/README.md) and [`pipeline/pinhao/README.md`](pipeline/pinhao/README.md).

## Run it

```bash
cd frontend
npm ci
npm run dev      # http://localhost:5173, atlas and replays
npm run build    # → dist/, static client (relative paths, works under any sub-path)
```

`npm run build` creates a client under 50 MB. It reads data on demand from the version pinned in `infra/data-base.json`. The [live atlas](https://fireline-atlas.pages.dev/) uses a [direct Cloudflare upload](infra/README.md#cloudflare-pages-deployment) with a separate packaging step for the WebAssembly runtime. A Worker serves versioned data from R2. GitHub Releases still hosts scientific downloads and the original offline input archives. Legacy GitHub Pages links forward to Cloudflare, including links to a specific fire or guide section.

`npm run dev` and `npm run build:offline` prepare the local data trees, including the incident packages, model weights and hash-verified release archives. Use Node 22, curl and unzip. Allow disk space for the download cache, public tree, offline build and any independent staging copies. The offline build contains about 3.4 GB of data. Regional imagery and live scene catalogues require a network connection. Browsing the published edition requires no API keys.

## Rebuild the data

See [atlas pipelines and checksums](docs/ATLAS_DATA.md) for catalogue processing. For the two detailed replays use the following instructions.

Python 3.13 and `pip install -r pipeline/requirements.txt`, from the repository root:

```bash
# Larouco: open data, no accounts (Meteosat needs a free EUMETSAT LSA SAF account and is optional)
python -m pipeline.larouco.download && python -m pipeline.larouco.progression && python -m pipeline.larouco.severity
python -m pipeline.larouco.scenario && python -m pipeline.larouco.basemap && python -m pipeline.larouco.s2series
python -m pipeline.larouco.package

# Pinhão: BurnedAreaUAV from Zenodo 7944963 (≈1 GB, CC BY 4.0), unpacked in data/raw/burnedareauav/
python -m pipeline.pinhao.segmenter train      # fine-tune and evaluate the burned-area segmenter (~7 min on a laptop GPU)
python -m pipeline.pinhao.replay               # masks → ground → timeline, events, eval
python -m pipeline.pinhao.frames               # frames for visual search

cd frontend && node scripts/ai/embed.mjs       # image vectors for visual search
```

## Tests

For the consolidated client, start with the [local validation commands](docs/VALIDACION_ATLAS.md),
[release evidence](docs/ENTREGA_CONSOLIDACION.md), and [architecture and ownership map](docs/ARQUITECTURA_ATLAS.md).

```bash
python -m pytest pipeline/tests -q                                         # pipelines and packages
cd frontend
node scripts/atlas-test.mjs  # after npm run build:offline, with Chrome installed
node scripts/archive-flows-test.mjs  # regional filters, record links, missing locations and partial dates
node scripts/replay-controls-test.mjs  # original Larouco and Pinhão controls on desktop and mobile
node scripts/atlas-ortho-test.mjs  # live regional imagery and 3D elevation checks
FIRE=1 ALL_PROVIDERS=1 MOTION=1 node scripts/atlas-ortho-test.mjs  # particle heights and step navigation
SCENE_SEARCH_OFFLINE=1 node scripts/scene-search-test.mjs  # omit the flag for the live catalogue test
node scripts/e2e.mjs 'http://localhost:4173/?incident=pinhao-2019-03-01&nointro'   # 87 functional checks
URL='http://localhost:4173/?nointro' node scripts/present-test.mjs out             # the tour (either incident)
node scripts/audit/devices.mjs '<url>' out                                 # 8 phones and tablets: overlaps, clipping
node scripts/audit/states.mjs '<url>' out                                  # 11 states × 5 desktop sizes
node scripts/audit/ai.mjs && node scripts/audit/live.mjs                   # visual search · live analysis vs the pipeline
node --experimental-strip-types scripts/ai/calibrate.mjs                   # visual-search match strength
```

The audit scripts are described in [`frontend/scripts/audit/README.md`](frontend/scripts/audit/README.md). Pushes to `main` run the [verification workflows](.github/workflows/). Cloudflare Pages is published independently after validation.

### About the cover

The [social preview](docs/fireline-atlas.png) uses Natural Earth outlines and all 24 annual [GlobFire grids](docs/GLOBAL_ATLAS.md) from the European Commission JRC / GWIS. Dots represent archive record counts in one-degree cells, grouped as 1–9, 10–99, 100–999 or 1,000 and above. They show neither area burned nor current fire risk. To regenerate both formats from the checked-in data, run `node frontend/scripts/social-card.mjs` after installing the frontend dependencies. The script writes the PNG and the compressed sharing image to `data/cache/social/`.

## Limits

- **Larouco:**
  - Timing between satellite passes (about six a day) is interpolated, and the first detection is not the ignition.
  - The method was tuned on the same perimeters it is scored against, and uses the final scar. The magnitude of optimism is unknown.
  - There is no data on people or houses.
- **Pinhão:**
  - The camera is RGB only, so there are no temperatures.
  - Positions are approximate, and their error in metres could not be measured with this footage.
  - The segmenter was trained on this one flight.
- **Both:** the fleet, the extra drones and the Pinhão large-fire scenario are simulated.

The [methods page](https://fireline-atlas.pages.dev/methods.html#larouco) lists the limits in full.

## History

The original FireScope 3D prototype was built in a day at the **VAST Builders Challenge (17 Oct 2026)**, on NVIDIA Cosmos models running on the event's cluster ([docs/historia-hackathon.md](docs/historia-hackathon.md)). This public version needs none of that:
- everything is recomputed from open data;
- it runs as a static site;
- its AI runs in the visitor's browser.

How the hackathon prototype was audited and turned into this is in [docs/PLAN_DE_MEJORA.md](docs/PLAN_DE_MEJORA.md) (Spanish); the pitch is in [docs/PITCH_Y_FUNCIONAMIENTO.md](docs/PITCH_Y_FUNCIONAMIENTO.md).

## Credits and licence

**Code:** MIT ([LICENSE](LICENSE)).

Data and models retain their own licences. See [atlas sources and transformations](docs/ATLAS_DATA.md) and [research dataset credits](docs/EURO_ATLAS.md#attribution-and-reuse). Additional replay sources include
- BurnedAreaUAV, Ribeiro et al. 2023 (CC BY 4.0)
- Copernicus Emergency Management Service (© 2025 European Union), EMSR837
- NASA FIRMS (LANCE)
- Contains modified Copernicus Sentinel data (2025)
- EUMETSAT LSA SAF FRP-PIXEL
- ERA5 (Copernicus C3S) via Open-Meteo
- IGN/CNIG MDT25 and PNOA (CC BY 4.0)
- ESA WorldCover (CC BY 4.0)
- Sentinel-2 cloudless 2016 by EOX (CC BY 4.0)
- [© Mapterhorn and contributors](https://mapterhorn.com/attribution) and AWS Terrain Tiles
- DGT Portugal, IGN France and USGS [regional orthophotos](docs/REGIONAL_ORTHO.md)
- Esri World Imagery
- MobileCLIP-S0 (Apple)
- LR-ASPP MobileNetV3 (torchvision)

**Interface:** inspired by the FireTrace prototype by Dilum Sanjaya; the implementation is independent.
