// High-resolution national orthophoto for cases outside Spain (Spain keeps IGN PNOA, handled elsewhere).
// One raster layer, installed above the 2016 mosaic and the PNOA layer and below every case layer, so a
// geographic reference never covers evidence of the fire. Sources are public, keyless, CORS * and were
// checked live (see docs/REGIONAL_ORTHO.md). A failing source leaves its tiles empty: the EOX mosaic stays.
import { useEffect, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { MapSourceDataEvent, RasterSourceSpecification } from 'maplibre-gl'
import type { Engine } from './map/engine'
import type { Base } from './map/style'
import type { Entry } from './data'
import './regional-ortho.css'

export interface OrthoRegion {
  key: 'pt' | 'fr' | 'us'
  /** ISO 3166-1 alpha-2 codes the record must carry: the boxes overlap neighbours (Spain, Canada, Mexico). */
  countries: string[]
  /** [W, S, E, N] of the published coverage; nothing is requested outside it. */
  bounds: [number, number, number, number]
  label: string
  provider: string
  product: string
  /** Ground sample distance as published by the provider. */
  gsd: string
  /** Acquisition period of the mosaic. It is never the date of the fire. */
  period: string
  licence: string
  credit: string
  phone: string
  link: string
  tiles: string
  tileSize: number
  maxzoom: number
  swatch: string
}

const retina = typeof devicePixelRatio === 'number' && devicePixelRatio >= 1.5
const ID = 'regional-ortho'
/** Same hand-over zoom as PNOA: below it the 10 m mosaic is the right scale. */
export const ORTHO_MINZOOM = 11
/** Installed right above the PNOA layer of the style, under the land cover, hillshade and all case layers. */
const BEFORE = 'land-grass'

export const ORTHO_REGIONS: OrthoRegion[] = [
  {
    key: 'pt',
    countries: ['PT'],
    // continental Portugal only (Azores and Madeira are not in Ortos 2025)
    bounds: [-9.6, 36.9, -6.1, 42.2],
    label: 'Orthophoto DGT · 2025',
    provider: 'Direção-Geral do Território',
    product: 'Ortos 2025 Portugal Continente (RGB)',
    gsd: '25 cm',
    period: '2025',
    licence: 'CC BY 4.0',
    credit: 'Ortofotos 2025 © Direção-Geral do Território · CC BY 4.0',
    phone: 'Ortos 2025 © DGT · CC BY 4.0',
    link: 'https://www.dgterritorio.gov.pt/',
    // WMS with a transparent PNG: outside Portugal the answer is empty, so Spain and the sea stay untouched
    tiles:
      'https://cartografia.dgterritorio.gov.pt/wms/ortos2025?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=Ortos2025-RGB&STYLES=&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&FORMAT=image/png&TRANSPARENT=TRUE' +
      (retina ? '&WIDTH=512&HEIGHT=512' : '&WIDTH=256&HEIGHT=256'),
    tileSize: 256,
    maxzoom: 19,
    swatch: 'linear-gradient(135deg,#6f7448,#c4b993 50%,#4f5a3a)',
  },
  {
    key: 'fr',
    countries: ['FR'],
    // metropolitan France and Corsica
    bounds: [-5.3, 41.3, 9.7, 51.2],
    label: 'Orthophoto IGN-F · latest',
    provider: 'IGN France · Géoplateforme',
    product: 'BD ORTHO® (ORTHOIMAGERY.ORTHOPHOTOS)',
    gsd: '20 cm',
    period: 'latest departmental coverage, 2021–2025',
    licence: 'Licence Ouverte 2.0 (Etalab)',
    credit: 'BD ORTHO® © IGN – Géoplateforme · Licence Ouverte 2.0',
    phone: 'BD ORTHO® © IGN · Licence Ouverte',
    link: 'https://geoservices.ign.fr/bdortho',
    tiles:
      'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILECOL={x}&TILEROW={y}&FORMAT=image/jpeg',
    tileSize: retina ? 128 : 256,
    maxzoom: 19,
    swatch: 'linear-gradient(135deg,#66704a,#bdb58e 50%,#4c5638)',
  },
  {
    key: 'us',
    countries: ['US'],
    bounds: [-179.2, 18.8, -66.9, 71.5],
    label: 'Orthophoto USGS · NAIP',
    provider: 'U.S. Geological Survey · The National Map',
    product: 'USGS Imagery Only (NAIP and high-resolution orthoimagery)',
    gsd: '0.3–1 m',
    period: 'latest NAIP cycle (service updated 2024)',
    licence: 'Public domain',
    credit: 'USGS The National Map: Orthoimagery (NAIP / HRO) · public domain',
    phone: 'USGS National Map · public domain',
    link: 'https://www.usgs.gov/programs/national-geospatial-program/national-map',
    tiles: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
    tileSize: retina ? 128 : 256,
    // z17 and deeper answer 404: MapLibre enlarges z16 instead
    maxzoom: 16,
    swatch: 'linear-gradient(135deg,#7a7150,#cdbf98 50%,#5a5236)',
  },
]

/** The region of a record, or null where no reliable public orthophoto has been verified. */
export function orthoRegionFor(entry: Pick<Entry, 'country' | 'lon' | 'lat'> | null | undefined): OrthoRegion | null {
  if (!entry) return null
  const cc = String(entry.country ?? '').slice(0, 2).toUpperCase()
  for (const r of ORTHO_REGIONS) {
    const [w, s, e, n] = r.bounds
    if (r.countries.includes(cc) && entry.lon > w && entry.lon < e && entry.lat > s && entry.lat < n) return r
  }
  return null
}

// ---------- shared state between the map layer and its control ----------

/** off: switched off · below: enabled, camera above the hand-over zoom · away: coverage not in view ·
 *  loading: first tiles requested · ok: tiles arrived · failed: the provider does not answer. */
export type OrthoStatus = 'off' | 'below' | 'away' | 'loading' | 'ok' | 'failed'
interface State {
  on: boolean
  opacity: number
  status: OrthoStatus
  region: OrthoRegion | null
  base: Base
}
let state: State = { on: true, opacity: 1, status: 'off', region: null, base: 'satellite' }
const subs = new Set<() => void>()
function patch(p: Partial<State>) {
  const next = { ...state, ...p }
  if ((Object.keys(p) as (keyof State)[]).every((k) => next[k] === state[k])) return
  state = next
  for (const f of subs) f()
}
const store = {
  get: () => state,
  subscribe: (f: () => void) => {
    subs.add(f)
    return () => {
      subs.delete(f)
    }
  },
}
/** Read-only view of the regional orthophoto, e.g. to decide defaults of other layers. */
export const useRegionalOrtho = () => useSyncExternalStore(store.subscribe, store.get)

// ---------- map layer ----------

function opacityPaint(v: number) {
  return ['interpolate', ['linear'], ['zoom'], ORTHO_MINZOOM - 0.5, 0, ORTHO_MINZOOM + 0.5, v] as unknown as number
}

export function RegionalOrtho({ engine, entry, base }: { engine: Engine; entry: Entry; base: Base }) {
  const region = orthoRegionFor(entry)
  const s = useRegionalOrtho()
  const key = region?.key ?? null

  // install and remove the source and layer
  useEffect(() => {
    if (!region) {
      patch({ region: null, status: 'off' })
      return
    }
    const map = engine.map
    let ok = 0
    let failed = 0
    let alive = true
    patch({ region, status: 'loading' })

    const install = () => {
      if (!alive || map.getSource(ID)) return
      const src: RasterSourceSpecification = {
        type: 'raster',
        tiles: [region.tiles],
        tileSize: region.tileSize,
        minzoom: ORTHO_MINZOOM - 1,
        maxzoom: region.maxzoom,
        bounds: region.bounds,
        attribution: region.credit,
      }
      try {
        map.addSource(ID, src)
        map.addLayer(
          {
            id: ID,
            type: 'raster',
            source: ID,
            minzoom: ORTHO_MINZOOM - 0.5,
            layout: { visibility: 'none' },
            paint: { 'raster-opacity': opacityPaint(state.opacity), 'raster-fade-duration': 180, 'raster-resampling': 'linear' },
          },
          map.getLayer(BEFORE) ? BEFORE : undefined,
        )
      } catch {
        // style not ready yet: the next styledata installs it
        return
      }
      apply()
    }

    const inView = () => {
      const b = map.getBounds()
      const [W, S, E, N] = region.bounds
      return b.getWest() < E && b.getEast() > W && b.getSouth() < N && b.getNorth() > S
    }
    const apply = () => {
      if (!alive || !map.getLayer(ID)) return
      const { on, base } = state
      const show = on && base === 'satellite'
      map.setLayoutProperty(ID, 'visibility', show ? 'visible' : 'none')
      let status: OrthoStatus
      if (!show) status = 'off'
      else if (map.getZoom() < ORTHO_MINZOOM - 0.5) status = 'below'
      else if (!inView()) status = 'away'
      else if (!ok && failed >= 2) status = 'failed'
      else status = ok ? 'ok' : 'loading'
      patch({ status })
    }

    const onData = (e: MapSourceDataEvent) => {
      if (e.sourceId !== ID || !e.tile) return
      ok++
      if (ok === 1) apply()
    }
    const onError = (e: unknown) => {
      if ((e as { sourceId?: string }).sourceId !== ID) return
      failed++
      if (!ok) apply()
    }
    const onStyle = () => {
      if (!map.getSource(ID)) install()
    }

    const run = () => {
      install()
      map.on('sourcedata', onData)
      map.on('error', onError)
      map.on('moveend', apply)
      map.on('styledata', onStyle)
    }
    // never block start-up: wait for the engine without awaiting it in render
    if (map.isStyleLoaded()) run()
    else engine.ready.then(run, run)
    const unsub = store.subscribe(apply)

    return () => {
      alive = false
      unsub()
      map.off('sourcedata', onData)
      map.off('error', onError)
      map.off('moveend', apply)
      map.off('styledata', onStyle)
      try {
        if (map.getLayer(ID)) map.removeLayer(ID)
        if (map.getSource(ID)) map.removeSource(ID)
      } catch {
        // map already destroyed
      }
      patch({ region: null, status: 'off' })
    }
    // region is derived from key; the layer is rebuilt only when the coverage changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, key])

  useEffect(() => patch({ base }), [base])

  useEffect(() => {
    const map = engine.map
    if (map.getLayer(ID)) map.setPaintProperty(ID, 'raster-opacity', opacityPaint(s.opacity))
  }, [engine, s.opacity, s.status])

  if (!region || s.status !== 'ok') return null
  const host = engine.map.getContainer()
  return createPortal(
    <a className="fa-rortho-credit" href={region.link} target="_blank" rel="noreferrer" title={`${region.product} · ${region.gsd} · ${region.period}. Geographic reference: not an image of the fire.`}>
      <span className="full">{region.credit}</span>
      <span className="short">{region.phone}</span>
    </a>,
    host,
  )
}

// ---------- control row (sibling of the LayerRow entries) ----------

const STATUS_TEXT: Record<OrthoStatus, string> = {
  off: '',
  below: 'zoom in',
  away: 'out of view',
  loading: 'loading',
  ok: '',
  failed: 'no answer',
}

export function RegionalOrthoControl({ entry }: { entry: Entry }) {
  const region = orthoRegionFor(entry)
  const s = useRegionalOrtho()
  if (!region) return null
  const available = s.base === 'satellite'
  const on = s.on && available
  const note =
    `${region.product}, ${region.provider}. ${region.gsd} per pixel, ${region.period}; ${region.licence}. ` +
    `Shown from zoom ${ORTHO_MINZOOM}. A geographic reference: its date is not the date of the fire. ` +
    'If the provider does not answer, the 2016 mosaic stays.'
  const hint = available ? STATUS_TEXT[s.status] : 'satellite only'
  return (
    <div className="fa-rortho">
      <label className={'layer' + (on ? '' : ' off') + (available ? '' : ' na')} title={note}>
        <input type="checkbox" className="cb" checked={on} disabled={!available} onChange={(e) => patch({ on: e.target.checked })} />
        <span className="sw" style={{ background: region.swatch }} />
        <span>{region.label}</span>
        <input
          type="range"
          className="rng"
          min={0}
          max={1}
          step={0.05}
          value={s.opacity}
          disabled={!on}
          aria-label="Orthophoto opacity"
          onChange={(e) => patch({ opacity: Number(e.target.value) })}
        />
        <span className="pct">{Math.round(s.opacity * 100)}%</span>
      </label>
      <p className={'fa-rortho-meta' + (s.status === 'failed' && on ? ' bad' : '')}>
        <span className="tag">Reference</span>
        <span className="src">
          {region.gsd} · {region.period} ·{' '}
          <a href={region.link} target="_blank" rel="noreferrer">
            {region.licence}
          </a>
        </span>
        {hint && <span className="st">{s.status === 'failed' && on ? 'No answer · 2016 mosaic kept' : hint}</span>}
      </p>
    </div>
  )
}
