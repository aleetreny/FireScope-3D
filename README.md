# Fireline Atlas

**How did a fire grow, what did each sensor see, and which past fires are worth comparing?**

[Open Fireline Atlas](https://aleetreny.github.io/fireline-atlas/) · [Methods and sources](https://aleetreny.github.io/fireline-atlas/methods.html#atlas) · [Download data release 1](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-data-v1)

Fireline Atlas helps wildfire behaviour analysts, researchers and instructors reconstruct past events. Start with [Covilhã](https://aleetreny.github.io/fireline-atlas/?atlas=europe&case=pt-081), select an interval on the map timeline and compare it with another fire at the same elapsed time and scale. Switch to the Sentinel-2 divider to examine changes in the imagery.

![First mapped dates and measured intervals in Covilhã](docs/img/atlas-covilha.jpg)

| Workspace | What you can inspect | Coverage |
|---|---|---|
| [Case library](https://aleetreny.github.io/fireline-atlas/) | Dated outlines on terrain, hourly ERA5 context, area changes, comparisons and 18 Sentinel-2 pairs | 258 research records, 1,348 dated maps, 238 multi-map sequences |
| [Ourense](https://aleetreny.github.io/fireline-atlas/?atlas=europe&case=ourense) | Image dates, delivery order and unanalysed areas | Ten EMS products across a multi-fire window |
| [Spain](https://aleetreny.github.io/fireline-atlas/?atlas=spain) | Bombers, MITECO / EGIF and Spanish EFFIS records, 151 links to 148 reports | 10,654 perimeters and 302 approximate historical points |
| [EFFIS](https://aleetreny.github.io/fireline-atlas/?atlas=effis) | European and neighbouring burn scars, cover classes and linked research cases | 109,675 records, February 2016 to 11 December 2026 |
| [World](https://aleetreny.github.io/fireline-atlas/?atlas=world) | Select a 1° cell, filter by country, year or area and inspect source IDs | 12,567,011 GlobFire events from 2002–2025. 26,583 have simplified outlines here |
| [Larouco](https://aleetreny.github.io/fireline-atlas/?incident=larouco-2025-08) and [Pinhão](https://aleetreny.github.io/fireline-atlas/?incident=pinhao-2019-03-01) | Two detailed dashboards for satellite reconstruction and drone computer vision | One regional wildfire and one prescribed burn |

**Research and training only.** The atlas does not supply operational warnings or forecasts. It cannot enumerate every fire. The collections overlap, including 9,557 Spanish EFFIS records visible in both workspaces. Satellite products can miss small fires or merge burns. Mapping times, acquisition times and delivery times answer different questions. A rise in mapped hectares per hour can reflect additional coverage or a revision.

[Data formats and attribution](docs/ATLAS_DATA.md) · [GlobFire](docs/GLOBAL_ATLAS.md) · [European studies](docs/EURO_ATLAS.md) · [Spain](docs/SPAIN_ATLAS.md) · [Phase 1 engineering decisions](docs/ATLAS_ENGINEERING.md)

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
 OFFLINE, once per incident (Python)                         STATIC SITE (GitHub Pages)
 pipeline/larouco/   FIRMS · EMS · Meteosat · Sentinel-2 ·   incidents/<id>/  incident · timeline · events ·
                     ERA5 · MDT25/PNOA → arrival-time field   ───────────────▶  observations · weather · eval ·
                     severity · scenario · basemap · passes   export-static     manifest (methods) · basemap ·
 pipeline/pinhao/    video → learned masks → camera + DEM     (npm run build)   Sentinel-2 · visual index · video
                     → polygons · events · eval · frames                        models/  (segmenter, MobileCLIP text)
                                                                                     │
 frontend/  React 19 · TypeScript · Vite · Three.js (custom terrain, fire and sun shaders) · Zustand
            analyst + search (src/agent) · in-browser models (src/ai, ONNX Runtime Web) · simulated ops (src/sim)
```

The full method, the validation tables and every source with its licence are on the [methods page](https://aleetreny.github.io/fireline-atlas/methods.html) (source: [`frontend/methods.html`](frontend/methods.html)). The pipelines are documented in [`pipeline/larouco/README.md`](pipeline/larouco/README.md) and [`pipeline/pinhao/README.md`](pipeline/pinhao/README.md).

## Run it

```bash
cd frontend
npm ci
npm run dev      # http://localhost:5173, atlas and replays
npm run build    # → dist/, what GitHub Pages serves (relative paths, works under any sub-path)
```

`npm run dev` and `npm run build` first run `scripts/export-static.mjs`. It publishes `data/processed/` and `media/` as incident packages, and fetches MobileCLIP's text encoder at a pinned revision, checking its hashes.

The first build needs Node 22, curl, unzip and a network connection. The atlas exporter verifies and caches three derived archives from the GitHub release, totalling about 168 MB. The full site occupies about 636 MB and loads data on demand. No API keys are needed to serve it.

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

```bash
python -m pytest pipeline/tests -q                                         # pipelines and packages
cd frontend
node scripts/atlas-test.mjs  # after npm run build, with Chrome installed
node scripts/e2e.mjs 'http://localhost:4173/?incident=pinhao-2019-03-01&nointro'   # 87 functional checks
URL='http://localhost:4173/?nointro' node scripts/present-test.mjs out             # the tour (either incident)
node scripts/audit/devices.mjs '<url>' out                                 # 8 phones and tablets: overlaps, clipping
node scripts/audit/states.mjs '<url>' out                                  # 11 states × 5 desktop sizes
node scripts/audit/ai.mjs && node scripts/audit/live.mjs                   # visual search · live analysis vs the pipeline
node --experimental-strip-types scripts/ai/calibrate.mjs                   # visual-search match strength
```

The audit scripts are described in [`frontend/scripts/audit/README.md`](frontend/scripts/audit/README.md). Every push to `main` runs the pipeline tests and deploys the site ([`.github/workflows/`](.github/workflows/)).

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

The [methods page](https://aleetreny.github.io/fireline-atlas/methods.html#larouco) lists the limits in full.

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
- AWS Terrain Tiles
- Esri World Imagery
- MobileCLIP-S0 (Apple)
- LR-ASPP MobileNetV3 (torchvision)

**Interface:** inspired by the FireTrace prototype by Dilum Sanjaya; the implementation is independent.
