# Regional orthophoto (Portugal, France, United States)

Module: `frontend/src/atlas/RegionalOrtho.tsx` and `frontend/src/atlas/regional-ortho.css`.
Spain uses IGN PNOA separately (`map/style.ts`, `pnoa` layer).

## What it does

Inside a case, it adds a high-resolution national orthophoto under every layer of the fire. Above
zoom 11 it replaces the Sentinel-2 cloudless 2016 mosaic from EOX, which is 10 m and too soft beyond
z13. The orthophoto is a **geographic reference**. Its acquisition date is independent of the fire, and the
panel and the credit both say so. The dated images of the fire (before/after scenes, `surface`,
`after`, `dnbr`) stay above it.

## Sources (checked live on 2026-12-12, no key, `Access-Control-Allow-Origin: *`)

| Region | Provider and product | Endpoint | GSD | Period | Max zoom | Licence |
|---|---|---|---|---|---|---|
| Madeira, Porto Santo and Desertas | DROTe, Ortofotomapas 2023 | WMS `irig-sig.madeira.gov.pt`, layer `Ortos`, EPSG:3857 | 10 cm native | June–October 2023 | 19 | [HVD, service and geographic limits](COBERTURA_ORTO.md) |
| Continental Portugal | Direção-Geral do Território, Ortos 2025 RGB | WMS 1.3.0 `cartografia.dgterritorio.gov.pt/wms/ortos2025`, layer `Ortos2025-RGB`, EPSG:3857, transparent PNG | 25 cm | 2025 | 19 | CC BY 4.0 (capabilities: `Fees: no conditions apply`, `AccessConstraints: None`) |
| Metropolitan France and Corsica | IGN France Géoplateforme, BD ORTHO® | WMTS `data.geopf.fr/wmts`, `ORTHOIMAGERY.ORTHOPHOTOS`, matrix set `PM` | 20 cm | latest departmental coverage (2021–2025) | 19 | Licence Ouverte 2.0 (Etalab) |
| United States | USGS The National Map, USGSImageryOnly (NAIP and HRO) | ArcGIS tiles `basemap.nationalmap.gov/.../USGSImageryOnly/MapServer/tile/{z}/{y}/{x}` | 0.3–1 m | latest NAIP cycle (service updated 2024) | 16 (z17+ answers 404) | Public domain |

Live checks: Portugal z15 at Oleiros (−7.91, 39.91) returned 200 `image/png` (64 KB) with ACAO `*`.
France z15 returned 200 `image/jpeg` with ACAO `*`. USGS z15 returned 200 `image/jpeg` with ACAO `*`.
The latency, sharpness and coverage measurements are in `data/cache/neon-imagery/REPORT.md`.

These were left out on purpose:
- **Esri World Imagery**: its terms require an ArcGIS key or subscription and forbid offline caching.
- **EOX s2cloudless 2025**: the licence is CC BY-NC-SA.
- **Other countries** (Italy, Algeria, Greece, and others): no keyless, CORS-open national service was
  verified. These cases show no control (see the rules below) and keep the EOX mosaic.

## Rules

- **Region.** A case gets a region only when the record's ISO country (first two letters, so `US-CA`
  counts) matches and its point lies inside the published coverage. The country check matters because
  the coverage boxes overlap Spain, Canada and Mexico. No region means no control and no layer.
- **Layer order.** Source and layer `regional-ortho` go before `land-grass`. That puts them right
  above `pnoa` and under the hillshade, labels and every `case-*` layer. Nothing requested by the user
  is ever covered.
- **Hand-over.** The layer fades in between zoom 10.5 and 11.5, as PNOA does. Tiles are requested
  only inside `bounds`.
- **Sharpness.** On retina screens, WMTS/XYZ sources use `tileSize: 128`, one zoom deeper, the same
  trick as PNOA. The Portugal WMS keeps 256 px tiles but asks for 512×512 images, so each tile is one
  request.
- **Basemap.** The layer shows only on the Satellite basemap. On Map, the row is disabled with
  "satellite only".
- **Failures.** When no tile has arrived and two have failed, the status is `failed`. The row then
  says "No answer · 2016 mosaic kept" and the EOX mosaic below stays visible. Errors on this source
  never trigger the engine's imagery fallback, which only watches `sat`, `omt` and `dem`.
- **Start-up.** Nothing awaits the provider. The layer installs after `engine.ready` and reinstalls
  itself if the style reloads.
- **Credit.** A visible chip inside the map container (bottom-left, above the attribution line)
  appears only while tiles are actually on screen (`status === 'ok'`). On phones it switches to a
  short form, placed so it does not cover the PNOA phone credit. The full credit is also set as the
  source `attribution`.

## Contract for `Case.tsx`

```tsx
import { RegionalOrtho, RegionalOrthoControl } from './RegionalOrtho'

// always mounted while a case is open
<RegionalOrtho engine={engine} entry={data.entry} base={base} />

// inside LayersTab, next to the other LayerRow (after PNOA is a natural place)
<RegionalOrthoControl entry={data.entry} />
```

Both components share one small module store (on/off, opacity, status, region, basemap). Each
renders nothing when the record has no region.

The module also exports these helpers: `orthoRegionFor(entry)`, `useRegionalOrtho()`,
`ORTHO_REGIONS` and `ORTHO_MINZOOM`.

## Integration checks

The Spanish provider uses transparent WMS requests at the border. The imagery from Sentinel-2 starts hidden so it cannot mask finer photography when zooming in. The viewer can enable the dated images explicitly. See the [terrain and photography checks](TERRAIN.md) for site-level tests that require successful image responses in all four regions. The attribution identifies the active provider. Reference imagery alone cannot be used to date a burn.
