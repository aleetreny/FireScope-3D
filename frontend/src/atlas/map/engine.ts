// The single MapLibre map behind the whole atlas: the globe of records and, on the same canvas,
// the 3D terrain of an opened case. Nothing is rebuilt between them; the camera flies.
import { Map as MLMap, Marker, addProtocol, setWorkerUrl, type GeoJSONSource, type LngLatLike, type MapMouseEvent, type MapGeoJSONFeature, type ImageSource, type CanvasSource, type FilterSpecification, type ExpressionSpecification } from 'maplibre-gl'
import { relief } from './relief'
import { mosaicRequest, readMosaic } from './mosaic'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { basePaint, buildStyle, isBaseLayer, modeLayers, PNOA_BOUNDS, PNOA_MINZOOM, type Base } from './style'
import { anchor, polygons } from './geo'
import { photoRequest, readPhoto, stagePhoto, visiblePhoto, type PhotoState } from './photo'
import { spainInBox } from './spain'
import { FireFx, type Field, type FxStyle } from './firefx'
import { assets, json, short, type Box, type Point, type Step } from '../data'
import type { LayerId, Packed } from '../corpus'

setWorkerUrl(workerUrl)
addProtocol('fireline-photo', ({ url }, { signal }) => readPhoto(url, signal, true))
addProtocol('fireline-mosaic', ({url}, {signal}) => readMosaic(url, signal))

export interface Pick {
  layer: LayerId
  cluster: number
  ref: number
  lngLat: [number, number]
  name?: string
}
export interface Hover {
  x: number
  y: number
  layer: LayerId
  n: number
  ha: number
  name?: string
  date?: string
}
export interface Insets {
  top: number
  right: number
  bottom: number
  left: number
}
export type ImageId = 'surface' | 'after' | 'land' | 'dnbr'
export type CaseLayer = 'scar' | 'front' | 'fx' | 'iso' | 'undated' | 'missing' | 'fire' | 'compare' | ImageId | 'hills' | 'sat' | 'pnoa' | 'labels'
/** A satellite detection prepared for the map: hours since the case start, fire radiative power. */
export interface Hotspot {
  lon: number
  lat: number
  h: number
  frp: number | null
  sensor: string
  time: string
}
export interface CaseHover {
  x: number
  y: number
  lngLat: Point
  elevation: number | null
  step: number | null
  hotspot?: Hotspot
}
const IMAGE_ORDER: ImageId[] = ['surface', 'after', 'land', 'dnbr']
/** scientific layers that the illustrated fire draws in its own way while it is on */
const FX_REPLACES = new Set(['case-scar', 'case-mask', 'case-front', 'case-front-glow'])
export interface Status {
  imagery: 'loading' | 'ok' | 'fallback' | 'failed'
  vector: 'loading' | 'ok' | 'fallback' | 'failed'
  terrain: 'loading' | 'ok' | 'off'
  terrainDetail?: 'partial' | 'coarse'
}

/** Whether the Spanish orthophoto is on screen, for its visible credit. */
export type Ortho = 'off' | 'on' | 'failed'
let ortho: Ortho = 'off'
const orthoSubs = new Set<() => void>()
export const orthoStore = {
  get: () => ortho,
  subscribe: (f: () => void) => {
    orthoSubs.add(f)
    return () => orthoSubs.delete(f)
  },
}
function setOrtho(v: Ortho) {
  if (v === ortho) return
  ortho = v
  for (const f of orthoSubs) f()
}

const CORPUS: LayerId[] = ['event', 'expanded', 'scar', 'replay']
const LABELS = ['road-name', 'lake-name', 'place-local', 'water-name', 'place-village', 'place-town', 'place-city', 'place-state', 'place-country']
const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** First-mapped colour ramp: earliest maps darkest, the newest growth bright. */
export const RAMP: [number, string][] = [
  [0, '#4f160d'],
  [0.25, '#8f2a17'],
  [0.5, '#c8401f'],
  [0.75, '#e8762a'],
  [1, '#f6b443'],
]

export class Engine {
  map: MLMap
  base: Base
  ready: Promise<void>
  status: Status = { imagery: 'loading', vector: 'loading', terrain: 'loading' }
  insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 }
  onPick?: (p: Pick) => void
  onHover?: (h: Hover | null) => void
  onMove?: (moving: boolean) => void
  onStatus?: (s: Status) => void
  onCaseHover?: (h: CaseHover | null) => void
  private ok: Record<string, number> = {}
  private failed: Record<string, number> = {}
  private corpusOn = true
  private caseOn = false
  private exaggeration = 1.25
  private freshFrame = 0
  private orbitFrame = 0
  private hoverTimer = 0
  /** the illustrated fire, drawn from the extent of the current step */
  readonly fx: FireFx
  private satellite?: ReturnType<typeof stagePhoto>
  private pnoa?: ReturnType<typeof stagePhoto>
  private photoOpacity = { sat: 1, pnoa: 1 }
  private caseVis: Partial<Record<CaseLayer, boolean>> = {}
  private viewStarted = false
  private deferredLayers: string[] = []

  constructor(container: HTMLElement, base: Base, camera?: { center: [number, number]; zoom: number; pitch?: number; bearing?: number }, directCase = false) {
    this.base = base
    const style = buildStyle(base)
    if (directCase) {
      // Load the style and source metadata, but don't queue tiles covering the
      // entire globe (or the previous explorer camera in ?at) behind the loader.
      for (const layer of style.layers) {
        if (!('source' in layer) || (layer.source !== 'omt' && layer.source !== 'hs')) continue
        if (layer.layout?.visibility === 'none') continue
        this.deferredLayers.push(layer.id)
        layer.layout = { ...layer.layout, visibility: 'none' }
      }
    }
    this.map = new MLMap({
      container,
      style,
      transformRequest: url => mosaicRequest(url) ?? photoRequest(url),
      center: camera?.center ?? [4, 33],
      zoom: camera?.zoom ?? 1.55,
      pitch: camera?.pitch ?? 0,
      bearing: camera?.bearing ?? 0,
      minZoom: 0.4,
      // street level over the Spanish orthophoto (0.15 m/px at zoom 19)
      maxZoom: 19.5,
      maxPitch: 78,
      attributionControl: false,
      fadeDuration: 160,
      cancelPendingTileRequestsWhileZooming: true,
      canvasContextAttributes: { antialias: true },
      dragRotate: true,
      touchPitch: true,
      reduceMotion: reduced(),
    })
    const map = this.map
    this.fx = new FireFx(map)
    window.addEventListener('online', this.retryTerrain)
    window.addEventListener('online',this.retryArchive)
    map.on('idle', this.checkTerrain)
    map.on('moveend', this.queueTerrainCheck)
    map.keyboard.enable()
    this.ready = new Promise((resolve) => {
      // the style is enough to add our layers; tiles keep arriving after
      const start = () => {
        if (map.getLayer('replay-point')) return
        this.satellite = stagePhoto(map, 'sat', {
          status: (s) => {
            this.photoStatus('sat', s)
            if (visiblePhoto(s)) this.mark('sat', true)
            else if (s === 'failed') this.fallbackImagery()
          },
        })
        this.pnoa = stagePhoto(map, 'pnoa', {
          minZoom: PNOA_MINZOOM - 0.5,
          inView: () => this.spainVisible(),
          status: (s) => {
            this.photoStatus('pnoa', s)
            setOrtho(visiblePhoto(s) ? 'on' : s === 'failed' ? 'failed' : 'off')
          },
        })
        this.addCorpusLayers()
        this.addSelectionLayers()
        this.addCaseLayers()
        if (!directCase) this.startView()
        resolve()
      }
      if (map.isStyleLoaded()) start()
      else map.once('style.load', start)
      // the style is applied on an animation frame, which a hidden or throttled tab may hold back: once the
      // style object is parsed, the layers go in without waiting for any tile service
      const poll = setInterval(() => {
        if (map.getLayer('replay-point')) return clearInterval(poll)
        if ((map.style as unknown as { _loaded?: boolean })?._loaded) {
          clearInterval(poll)
          start()
        }
      }, 500)
    })
    map.on('sourcedata', (e) => {
      if (e.sourceId && e.sourceId !== 'sat' && e.tile && e.isSourceLoaded !== undefined) this.mark(e.sourceId, true)
    })
    map.on('error', (e) => {
      const id = (e as unknown as { sourceId?: string }).sourceId
      if (id && id !== 'sat') this.mark(id, false)
      else if (/glyph|font|pbf/i.test(String(e.error?.message))) this.mark('omt', false)
    })
    map.on('click', (e) => this.click(e))
    map.on('mousemove', (e) => this.hover(e))
    map.on('mouseout', () => {
      this.onHover?.(null)
      this.onCaseHover?.(null)
    })
    map.on('movestart', () => this.onMove?.(true))
    map.on('moveend', () => this.onMove?.(false))
  }

  /** The first real camera, or the explorer if a deep link is cancelled.
   * Service timeouts start here, never during the record lookup. */
  startView() {
    if (this.viewStarted) return
    // The loading and case panels can change the grid before MapLibre's
    // ResizeObserver runs. Fit against the current stage, not its old height.
    if (this.deferredLayers.length) this.map.resize()
    this.viewStarted = true
    for (const id of this.deferredLayers) this.map.setLayoutProperty(id, 'visibility', 'visible')
    this.deferredLayers = []
    this.setBase(this.base)
    this.setExaggeration(this.exaggeration)
    this.watchServices()
  }

  private stopWatching?: () => void
  // The lifetime of a tile is shorter than the lifetime of the atlas.
  // A previous successful valley says nothing about the current viewport.
  private terrainCheck = 0
  private terrainRetry = 0
  private triedTerrain = false
  private queueTerrainCheck = () => {
    if (this.terrainCheck || !this.caseOn) return
    this.terrainCheck = window.setTimeout(() => {
      this.terrainCheck = 0
      this.checkTerrain()
    }, 250)
  }
  private checkTerrain = () => {
    const m = this.map
    if (!m.terrain || m.isMoving() || !this.caseOn) return
    const tiles = m.style.tileManagers.dem
    if (!tiles || !m.isSourceLoaded('dem')) return
    let coarse = false
    const gaps = tiles.getIds().some(k => {
      const t = tiles.getTileByID(k)
      if (!t || t.hasData() || t.state !== 'errored') return false
      for (let z = t.tileID.overscaledZ - 1; z >= 0; z--)
        if (tiles.getLoadedTile(t.tileID.scaledTo(z))) {
          coarse = true
          return false
        }
      return true
    })
    const terrainDetail = gaps ? 'partial' : coarse ? 'coarse' : undefined
    if (terrainDetail !== this.status.terrainDetail) this.setStatus({ terrainDetail })
    // Nearby records can reuse a failed child hidden by an older parent.
    // Give each new record one bounded retry, after the camera settles.
    if (terrainDetail && !this.triedTerrain && !this.terrainRetry) {
      this.terrainRetry = window.setTimeout(() => {
        this.terrainRetry = 0
        if (m.isMoving()) return
        if (this.status.terrainDetail) this.retryTerrain()
      }, 1800)
    }
  }
  retryTerrain = () => {
    if (!this.viewStarted || !this.exaggeration || (this.status.terrain !== 'off' && !this.status.terrainDetail)) return
    clearTimeout(this.terrainRetry)
    this.terrainRetry = 0
    this.triedTerrain = true
    const off = this.status.terrain === 'off'
    this.setStatus({ terrain: 'loading', terrainDetail: undefined })
    this.ok.dem = 0
    if (off) {
      this.setExaggeration(this.exaggeration)
      this.setCaseVisible('hills', this.caseVis.hills !== false)
    }
    this.map.refreshTiles('dem')
    this.map.refreshTiles('hs')
    this.watchServices()
  }
  retryPhoto(id: 'sat' | 'pnoa') {
    const photo = id === 'sat' ? this.satellite : this.pnoa
    photo?.retry()
  }

  /** Falls back from the services that sent nothing within 14 s of drawing. The clock starts once the style is in and
   * the map has drawn a frame, and stops while the tab is hidden: a sleeping, throttled or not yet drawn tab has
   * requested nothing, so it is never taken for a failure. Delivered terrain is never switched off. */
  private watchServices() {
    this.stopWatching?.()
    const map = this.map
    let left = 14000,
      timer = 0,
      since = 0
    const pending = () => (!this.ok.sat && this.status.imagery === 'loading') || (!this.ok.omt && this.status.vector === 'loading') || (!this.ok.dem && this.status.terrain === 'loading')
    const expire = () => {
      timer = 0
      document.removeEventListener('visibilitychange', onVisibility)
      if (!this.ok.sat && this.photoStates.sat === 'loading' && this.status.imagery === 'loading') this.fallbackImagery()
      if (!this.ok.omt && this.status.vector === 'loading') this.fallbackVector()
      if (!this.ok.dem && this.status.terrain === 'loading') {
        if (this.demDelivered()) this.setStatus({ terrain: 'ok' })
        else this.terrainOff()
      }
    }
    const run = () => {
      if (timer || document.hidden || !pending()) return
      since = performance.now()
      timer = window.setTimeout(expire, Math.max(0, left))
    }
    const onVisibility = () => {
      if (!document.hidden) return void map.once('render', run)
      if (!timer) return
      clearTimeout(timer)
      timer = 0
      left -= performance.now() - since
    }
    this.stopWatching = () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      map.off('render', run)
    }
    document.addEventListener('visibilitychange', onVisibility)
    map.once('render', run)
    map.triggerRepaint()
  }
  /** Whether any elevation tile has reached the map, whatever its events said. */
  private demDelivered() {
    const t = this.map.terrain
    if (!t) return false
    const c = this.map.getCenter()
    return t.getDrawnElevationForLngLat(c) !== undefined
  }

  private photoStates: { sat: PhotoState; pnoa: PhotoState } = { sat: 'off', pnoa: 'off' }
  private photoSubs = new Set<() => void>()
  photos = {
    get: () => this.photoStates,
    subscribe: (f: () => void) => {
      this.photoSubs.add(f)
      return () => this.photoSubs.delete(f)
    },
  }
  private photoStatus(id: 'sat' | 'pnoa', state: PhotoState) {
    this.photoStates = { ...this.photoStates, [id]: state }
    for (const f of this.photoSubs) f()
  }
  private spainVisible() {
    const [w, s, e, n] = this.viewBox()
    const [W, S, E, N] = PNOA_BOUNDS
    return w < E && e > W && s < N && n > S && spainInBox([w, s, e, n])
  }
  private syncPhotos() {
    if (!this.viewStarted) return
    const satellite = this.base === 'satellite'
    this.satellite?.set(satellite && this.caseVis.sat !== false, this.photoOpacity.sat)
    this.pnoa?.set(satellite && this.caseVis.pnoa !== false, this.photoOpacity.pnoa)
  }
  /** Tile loads of the orthophoto, for its status. */
  get orthoTiles() {
    const ok = (this.ok.pnoa ?? 0) + (this.ok['pnoa-overview'] ?? 0)
    return { ok: ortho === 'on' ? ok : 0, failed: this.failed.pnoa ?? 0 }
  }

  private mark(key: string, good: boolean) {
    // Shading and terrain can request the same tile. Two early failures do not
    // tell us whether another DEM tile or the archive will cover the view.
    // Only the visible-time deadline above can turn off terrain.
    if (key === 'hs') return
    if (good) this.ok[key] = (this.ok[key] ?? 0) + 1
    else this.failed[key] = (this.failed[key] ?? 0) + 1
    const s = this.status
    if (key === 'sat' && good && s.imagery !== 'ok') this.setStatus({ imagery: 'ok' })
    if (key === 'omt' && good && s.vector === 'loading') this.setStatus({ vector: 'ok' })
    if (key === 'dem') {
      if (good && s.terrain === 'loading') this.setStatus({ terrain: 'ok' })
      // Continuous playback can prevent the map from ever reaching idle.
      this.queueTerrainCheck()
    }
    if (key === 'omt' && !good && !this.ok[key] && (this.failed[key] ?? 0) >= 2) this.fallbackVector()
  }
  private setStatus(p: Partial<Status>) {
    this.status = { ...this.status, ...p }
    this.onStatus?.(this.status)
  }

  // ---------- offline basemap: Natural Earth relief and borders shipped with the atlas ----------
  private readonly lifetime = new AbortController()
  private reliefPending = false
  private async fallbackImagery() {
    if (this.reliefPending || this.retiring) return
    this.reliefPending = true
    const map = this.map
    try {
      await this.ready
      if (this.retiring) return
      if (!map.getSource('relief')) {
        const source = await relief(assets + 'geography/relief.jpg', this.lifetime.signal)
        if (this.retiring) return
        map.addSource('relief', source)
        map.addLayer({ id: 'relief', type: 'raster', source: 'relief', paint: { 'raster-saturation': -0.15, 'raster-brightness-max': 0.92, 'raster-fade-duration':0 } }, 'sat-overview')
      }
      map.setLayoutProperty('relief','visibility',this.base==='satellite'?'visible':'none')
      if (!visiblePhoto(this.photoStates.sat)) this.setStatus({ imagery:'fallback' })
    } catch {
      if (!this.retiring && !visiblePhoto(this.photoStates.sat)) this.setStatus({imagery:'failed'})
    } finally {
      this.reliefPending=false
    }
  }
  retryArchive=()=>{
    if(this.status.imagery==='failed') this.fallbackImagery()
    if(this.status.vector==='failed') this.fallbackVector()
  }
  private async fallbackVector() {
    if (this.retiring || this.status.vector === 'fallback') return
    this.setStatus({ vector: 'fallback' })
    await this.ready
    try {
      const geo = await json<{ countries: [string, number, number, number, Point[][]][] }>('geography/map.json')
      const features: GeoJSON.Feature[] = geo.countries.map(([name, , , , rings]) => ({ type: 'Feature', properties: { name }, geometry: { type: 'MultiLineString', coordinates: rings } }))
      ;(this.map.getSource('ne') as GeoJSONSource).setData({ type: 'FeatureCollection', features })
      this.map.setLayoutProperty('ne-countries', 'visibility', 'visible')
    } catch {
      if (!this.retiring && this.status.vector!=='ok') this.setStatus({vector:'failed'})
    }
  }
  private terrainOff() {
    if (this.status.terrain === 'off') return
    this.setStatus({ terrain: 'off' })
    this.ready.then(() => {
      if (this.status.terrain !== 'off') return
      this.map.setTerrain(null)
      this.map.setLayoutProperty('hills', 'visibility', 'none')
    })
  }

  setBase(base: Base) {
    this.base = base
    if (!this.viewStarted) return
    const map = this.map
    for (const id of modeLayers) if (id !== 'sat' && id !== 'pnoa' && map.getLayer(id)) map.setLayoutProperty(id, 'visibility', isBaseLayer(id, base) ? 'visible' : 'none')
    for (const [id, prop, value] of basePaint(base)) if (map.getLayer(id)) map.setPaintProperty(id, prop as never, value as never)
    if (map.getLayer('relief')) map.setLayoutProperty('relief', 'visibility', base === 'satellite' ? 'visible' : 'none')
    map.getContainer().dataset.base = base
    if (this.caseOn) {
      for (const id of ['hills', 'labels'] as const) {
        if (this.caseVis[id] !== undefined) this.setCaseVisible(id, this.caseVis[id])
      }
    }
    this.syncPhotos()
  }

  // ---------- the corpus: three clustered layers ----------
  private addCorpusLayers() {
    const map = this.map
    for (const id of CORPUS) map.addSource('c-' + id, { type: 'geojson', data: empty, buffer: 16, tolerance: 0 })
    map.addSource('c-hover', { type: 'geojson', data: empty })
    const cluster: FilterSpecification = ['>', ['get', 'n'], 1]
    const single: FilterSpecification = ['==', ['get', 'n'], 1]
    const size = (a: number, b: number, c: number): ExpressionSpecification => ['interpolate', ['linear'], ['ln', ['get', 'n']], 0.6, a, 4.6, b, 11, c]
    // global satellite events
    map.addLayer({ id: 'event-cluster', type: 'circle', source: 'c-event', filter: cluster, paint: { 'circle-radius': size(4.5, 10, 19), 'circle-color': '#e9b154', 'circle-opacity': 0.42, 'circle-stroke-color': '#ffdc9c', 'circle-stroke-width': 0.8, 'circle-stroke-opacity': 0.7, 'circle-pitch-alignment': 'map' } })
    map.addLayer({ id: 'event-point', type: 'circle', source: 'c-event', filter: single, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 2, 9, 3.4, 13, 5], 'circle-color': '#ffc95e', 'circle-opacity': 0.85, 'circle-stroke-color': '#3a2408', 'circle-stroke-width': 0.6, 'circle-pitch-alignment': 'map' } })
    map.addLayer({ id: 'event-count', type: 'symbol', source: 'c-event', filter: ['>=', ['get', 'n'], 100], layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Regular'], 'text-size': 9.5, 'text-allow-overlap': false, 'text-ignore-placement': false, 'text-padding': 4 }, paint: { 'text-color': '#fff6e2', 'text-halo-color': 'rgba(40,24,6,0.75)', 'text-halo-width': 1 } })
    // on-demand regional archives (ICNF, Canada, AU, MTBS, NIFC, FEDS, NBAC, CEMS, ICS-209)
    map.addLayer({ id: 'expanded-cluster', type: 'circle', source: 'c-expanded', filter: cluster, paint: { 'circle-radius': size(5.5, 13, 23), 'circle-color': '#2d9ab8', 'circle-opacity': 0.42, 'circle-stroke-color': '#9fe3f5', 'circle-stroke-width': 1, 'circle-stroke-opacity': 0.78, 'circle-pitch-alignment': 'map' } })
    map.addLayer({ id: 'expanded-point', type: 'circle', source: 'c-expanded', filter: single, paint: { 'circle-radius': ['interpolate', ['linear'], ['ln', ['+', 2, ['get', 'ha']]], 0.7, 2.3, 7, 4.1, 12, 7], 'circle-color': '#45c0de', 'circle-opacity': 0.9, 'circle-stroke-color': '#0d2f3a', 'circle-stroke-width': 0.8, 'circle-pitch-alignment': 'map' } })
    map.addLayer({ id: 'expanded-count', type: 'symbol', source: 'c-expanded', filter: ['>=', ['get', 'n'], 20], layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 10, 'text-allow-overlap': false, 'text-ignore-placement': false, 'text-padding': 4 }, paint: { 'text-color': '#ecfbff', 'text-halo-color': 'rgba(10,36,46,0.82)', 'text-halo-width': 1 } })
    // perimeters and burn scars
    map.addLayer({ id: 'scar-cluster', type: 'circle', source: 'c-scar', filter: cluster, paint: { 'circle-radius': size(7, 16, 28), 'circle-color': '#f0743a', 'circle-opacity': 0.42, 'circle-stroke-color': '#ffc29a', 'circle-stroke-width': 1.2, 'circle-stroke-opacity': 0.8, 'circle-pitch-alignment': 'map' } })
    map.addLayer({ id: 'scar-point', type: 'circle', source: 'c-scar', filter: single, paint: { 'circle-radius': ['interpolate', ['linear'], ['ln', ['+', 2, ['get', 'ha']]], 0.7, 2.6, 7, 4.6, 12, 8], 'circle-color': '#ff7a35', 'circle-opacity': 0.92, 'circle-stroke-color': '#2b1208', 'circle-stroke-width': 0.9, 'circle-pitch-alignment': 'map' } })
    map.addLayer({ id: 'scar-count', type: 'symbol', source: 'c-scar', filter: ['>=', ['get', 'n'], 10], layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 10.5 }, paint: { 'text-color': '#fff4ea', 'text-halo-color': 'rgba(60,20,6,0.75)', 'text-halo-width': 1 } })
    // dated sequences: the protagonists
    map.addLayer({ id: 'replay-glow', type: 'circle', source: 'c-replay', paint: { 'circle-radius': ['case', ['>', ['get', 'n'], 1], ['interpolate', ['linear'], ['ln', ['get', 'n']], 0.6, 22, 5, 34], 17], 'circle-color': '#ff5a1f', 'circle-opacity': 0.38, 'circle-blur': 0.9, 'circle-pitch-alignment': 'map' } })
    map.addLayer({ id: 'replay-cluster', type: 'circle', source: 'c-replay', filter: cluster, paint: { 'circle-radius': ['interpolate', ['linear'], ['ln', ['get', 'n']], 0.6, 11, 5, 19], 'circle-color': '#d2402a', 'circle-stroke-color': '#ffe2b8', 'circle-stroke-width': 2, 'circle-pitch-alignment': 'map' } })
    map.addLayer({ id: 'replay-point', type: 'circle', source: 'c-replay', filter: single, paint: { 'circle-radius': 6.5, 'circle-color': '#ff6a2b', 'circle-stroke-color': '#fff1dc', 'circle-stroke-width': 2.2, 'circle-pitch-alignment': 'map' } })
    map.addLayer({ id: 'replay-count', type: 'symbol', source: 'c-replay', filter: cluster, layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-allow-overlap': true }, paint: { 'text-color': '#ffffff' } })
    map.addLayer({
      id: 'replay-label',
      type: 'symbol',
      source: 'c-replay',
      filter: single,
      minzoom: 4.5,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-anchor': 'left', 'text-offset': [1.1, 0], 'text-optional': true, 'text-max-width': 12 },
      paint: { 'text-color': '#fff3e3', 'text-halo-color': 'rgba(40,16,8,0.9)', 'text-halo-width': 1.4 },
    })
    map.addLayer({ id: 'hover-ring', type: 'circle', source: 'c-hover', paint: { 'circle-radius': ['+', 5, ['get', 'r']], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2, 'circle-pitch-alignment': 'map' } })
  }
  setCorpus(clusters: Partial<Record<LayerId, Packed[]>>) {
    for (const id of CORPUS) {
      const src = this.map.getSource('c-' + id) as GeoJSONSource | undefined
      const packed = clusters[id]
      if (!src) continue
      src.setData({
        type: 'FeatureCollection',
        features: (packed ?? []).map(([lon, lat, n, ha, cid, ref, name, date], i) => ({
          type: 'Feature',
          id: i,
          geometry: { type: 'Point', coordinates: [lon, lat] },
          properties: { n, ha, cid, ref, name, date, label: n > 1 ? short(n) : '' },
        })),
      })
    }
  }
  showCorpus(on: boolean) {
    this.corpusOn = on
    for (const l of this.map.getStyle()?.layers ?? []) if (/^(event|expanded|scar|replay)-/.test(l.id)) this.map.setLayoutProperty(l.id, 'visibility', on ? 'visible' : 'none')
    if (!on) this.setHover(null)
  }
  private pickable() {
    return this.corpusOn
      ? ['replay-point', 'replay-cluster', 'scar-point', 'scar-cluster', 'expanded-point', 'expanded-cluster', 'event-point', 'event-cluster']
      : []
  }
  private nearest(e: MapMouseEvent, pad: number): MapGeoJSONFeature | undefined {
    const layers = this.pickable().filter((l) => this.map.getLayer(l))
    if (!layers.length) return
    const { x, y } = e.point
    const found = this.map.queryRenderedFeatures([[x - pad, y - pad], [x + pad, y + pad]], { layers })
    if (!found.length) return
    const rank = (f: MapGeoJSONFeature) => (f.layer.id.startsWith('replay') ? 0 : f.layer.id.startsWith('scar') ? 1 : f.layer.id.startsWith('expanded') ? 2 : 3)
    let best: MapGeoJSONFeature | undefined, score = Infinity
    for (const f of found) {
      const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates
      const p = this.map.project([lon, lat])
      const r = f.layer.id.endsWith('cluster') ? 10 : 4
      const d = Math.max(0, Math.hypot(p.x - x, p.y - y) - r) + rank(f) * 6
      if (d < score) {
        score = d
        best = f
      }
    }
    return best
  }
  private click(e: MapMouseEvent) {
    if (this.caseOn) return
    const f = this.nearest(e, (e.originalEvent as PointerEvent)?.pointerType === 'touch' ? 16 : 8)
    if (!f) return
    const p = f.properties as { n: number; cid: number; ref: number; name?: string }
    const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates
    this.onPick?.({ layer: f.layer.id.split('-')[0] as LayerId, cluster: p.n > 1 ? p.cid : -1, ref: p.ref, lngLat: [lon, lat], name: p.name })
  }
  private hover(e: MapMouseEvent) {
    if (this.caseOn) {
      this.caseHover(e)
      return
    }
    cancelAnimationFrame(this.hoverTimer)
    this.hoverTimer = requestAnimationFrame(() => {
      const f = this.nearest(e, 6)
      this.map.getCanvas().style.cursor = f ? 'pointer' : ''
      if (!f) {
        this.setHover(null)
        this.onHover?.(null)
        return
      }
      const p = f.properties as { n: number; ha: number; name?: string; date?: string }
      const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates
      this.setHover([lon, lat], f.layer.id.endsWith('cluster') ? 14 : 6)
      this.onHover?.({ x: e.point.x, y: e.point.y, layer: f.layer.id.split('-')[0] as LayerId, n: p.n, ha: p.ha, name: p.name || undefined, date: p.date || undefined })
    })
  }
  highlight(at: [number, number] | null, r = 6) {
    this.setHover(at, r)
  }
  private setHover(at: [number, number] | null, r = 6) {
    const src = this.map.getSource('c-hover') as GeoJSONSource | undefined
    src?.setData(at ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { r }, geometry: { type: 'Point', coordinates: at } }] } : empty)
  }

  // ---------- selection: one outline or point picked on the globe ----------
  private addSelectionLayers() {
    const map = this.map
    map.addSource('sel', { type: 'geojson', data: empty })
    map.addLayer({ id: 'sel-fill', type: 'fill', source: 'sel', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#ff6a2b', 'fill-opacity': 0.22 } })
    map.addLayer({ id: 'sel-line', type: 'line', source: 'sel', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': '#ffe3b0', 'line-width': 1.6 } })
    const symbol=document.createElement('canvas')
    symbol.width=symbol.height=40
    const ink=symbol.getContext('2d')!
    ink.strokeStyle='#26231f'
    ink.lineWidth=8
    ink.strokeRect(4,4,32,32)
    ink.strokeStyle='#fff'
    ink.lineWidth=4
    ink.strokeRect(4,4,32,32)
    ink.fillStyle='#ffb05e'
    ink.fillRect(16,16,8,8)
    map.addImage('selected-record',ink.getImageData(0,0,40,40),{pixelRatio:2})
    map.addLayer({id:'sel-point',type:'symbol',source:'sel',filter:['==',['geometry-type'],'Point'],
      layout:{'icon-image':'selected-record','icon-allow-overlap':true,'icon-ignore-placement':true}})
  }
  select(rings: Point[][] | null, at?: [number, number]) {
    const features: GeoJSON.Feature[] = []
    if (rings?.length) for (const poly of polygons(rings)) features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: poly } })
    if (at && rings?.length) at = anchor(rings, at)
    if (at) features.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: at } })
    ;(this.map.getSource('sel') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features })
  }

  // ---------- camera ----------
  comparisonFrame?: () => void
  setInsets(i: Insets) {
    this.insets = i
  }
  private pad(extra = 40) {
    const { top, right, bottom, left } = this.insets
    const c = this.map.getContainer()
    const w = c.clientWidth,
      h = c.clientHeight
    // keep at least a third of the map for the target
    const fit = (a: number, b: number, total: number) => {
      const room = total - a - b - 2 * extra
      if (room > total / 3) return [a + extra, b + extra]
      const k = Math.max(0, (total * 2) / 3 - 2 * extra) / Math.max(1, a + b)
      return [a * k + extra, b * k + extra]
    }
    const [l, r] = fit(left, right, w),
      [t, b] = fit(top, bottom, h)
    return { top: t, right: r, bottom: b, left: l }
  }
  flyToBox(box: Box, opts: { pitch?: number; bearing?: number; maxZoom?: number; duration?: number; extra?: number; focus?: boolean } = {}) {
    this.startView()
    const [w, s, e, n] = box
    const map = this.map
    this.stopFit?.()
    map.off('moveend', this.settle)
    map.stop()
    this.settleBox = box
    this.settleTries = 2
    // An immediate fit (direct link or reduced motion) emits moveend
    // synchronously. Never leave a fit listener on the next user flight.
    const options = {
      padding: this.pad(opts.extra ?? 40), pitch: opts.pitch ?? map.getPitch(), bearing: opts.bearing ?? map.getBearing(),
      maxZoom: opts.maxZoom ?? 15.5, duration: reduced() ? 0 : (opts.duration ?? 2600), essential: true, curve: 1.5,
    }
    // The planar fit leaves much of the stage empty when pitched. Recover some
    // of that space only on wide displays with room at both sides of the fire.
    const size = map.getContainer()
    const focus = opts.focus && size.clientWidth > 850 && size.clientWidth > size.clientHeight * 1.4
    const camera = focus && map.cameraForBounds([[w,s],[e,n]], options)
    if (!opts.focus) map.once('moveend', this.settle)
    if (camera && camera.zoom != null) {
      const zoom = Math.min(options.maxZoom, camera.zoom + 0.4)
      map.flyTo({ ...camera, zoom, pitch: options.pitch, bearing: options.bearing, duration: options.duration, essential: true, curve: options.curve })
    } else map.fitBounds([[w,s],[e,n]], options)
    if (opts.focus) this.fitAfterTerrain(box)
  }
  // Consumed exactly once by the case that lost its renderer.
  retiring = false
  restoredCase?: string
  private stopFit?: () => void
  /** The first bounds calculation has neither the final panel height nor the
   * DEM. Recheck the projected footprint once they arrive. Never interrupt
   * navigation (including a tour, zoom buttons or a deliberate reframe). */
  private fitAfterTerrain([w, s, e, n]: Box) {
    const map = this.map
    let tries = 0
    let wait = 0
    let deadline:number
    const pause=()=>{
      clearTimeout(deadline)
      clearTimeout(wait)
      wait=0
      map.off('render', check)
    }
    const stop = () => {
      pause()
      map.off('movestart', moved)
      map.off('resize', resized)
      this.stopFit = undefined
    }
    // A layout resize synchronously emits movestart, resize, moveend.
    // Only cancel for actual navigation; the panel often resizes twice.
    let resizeEpoch = 0
    const resized = () => {
      resizeEpoch++
      // A settled view may become too small long after the DEM arrived.
      // Recheck only while the camera is automatically framing this case.
      pause()
      tries=0
      deadline=window.setTimeout(pause,18000)
      map.on('render', check)
      map.triggerRepaint()
    }
    const moved = (event: { type: string }) => {
      if ('atlasFit' in event) return
      const epoch = resizeEpoch
      queueMicrotask(() => {
        if (this.stopFit === stop && epoch === resizeEpoch) stop()
      })
    }
    const measure = () => {
      wait = 0
      if (map.isMoving()) return
      const canvas = map.getContainer()
      const { top, bottom, left, right } = this.insets
      const x = canvas.clientWidth / 2, y = canvas.clientHeight / 2
      if (x < 1 || y < 1) return
      let ratio = 1
      for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
        const pt = map.project([w + (e - w) * i / 6, s + (n - s) * j / 6])
        ratio = Math.max(ratio, (pt.x - x) / Math.max(x - right - 12, x / 2),
          (x - pt.x) / Math.max(x - left - 12, x / 2),
          (pt.y - y) / Math.max(y - bottom - 16, y / 2),
          (y - pt.y) / Math.max(y - top - 12, y / 2))
      }
      if (!Number.isFinite(ratio) || ratio <= 1.01 || tries++ >= 4) return pause()
      map.easeTo({ zoom: map.getZoom() - Math.min(1, Math.log2(ratio) + 0.045),
        duration: reduced() ? 0 : 240 }, { atlasFit: true })
    }
    const check = () => {
      if (wait || map.isMoving()) return
      if (map.terrain && (!map.isSourceLoaded('dem') || !map.style.tileManagers.dem?.getIds().length)) return
      wait = window.setTimeout(measure, 100)
    }
    deadline = window.setTimeout(pause, 18000)
    this.stopFit = stop
    map.on('movestart', moved)
    map.on('resize', resized)
    map.on('render', check)
    map.triggerRepaint()
  }
  private settleBox?: Box
  private settleTries = 0
  /** The fit is made for a flat map: tilted over relief, the near (lower) side can fall under the controls. Once the
   * flight ends, the box is projected on the terrain and the view moves just enough to keep it in the free area. */
  private settle = (ev?: { originalEvent?: unknown }) => {
    const box = this.settleBox
    if (!box || ev?.originalEvent || this.settleTries-- <= 0) return
    const map = this.map
    const c = map.getContainer()
    const { top, bottom } = this.insets
    const lo = top + 14,
      hi = c.clientHeight - bottom - 14
    const [w, s, e, n] = box
    let minY = Infinity,
      maxY = -Infinity
    for (let i = 0; i <= 4; i++)
      for (let j = 0; j <= 4; j++) {
        const y = map.project([w + ((e - w) * i) / 4, s + ((n - s) * j) / 4]).y
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    if (!Number.isFinite(maxY) || maxY <= hi) return
    const over = maxY - hi
    const duration = reduced() ? 0 : 500
    map.once('moveend', this.settle)
    // room above: slide the view up; otherwise step back until it fits
    if (minY - over >= lo) map.panBy([0, over], { duration, essential: true })
    else map.easeTo({ zoom: map.getZoom() + Math.log2(Math.max(0.5, (hi - lo) / Math.max(1, maxY - minY)) * 0.96), duration, essential: true })
  }
  flyTo(center: [number, number], zoom: number, opts: { pitch?: number; bearing?: number; duration?: number } = {}) {
    this.map.stop()
    const p = this.pad(0)
    this.map.flyTo({ center, zoom, pitch: opts.pitch ?? 0, bearing: opts.bearing ?? 0, padding: p, duration: reduced() ? 0 : (opts.duration ?? 2400), essential: true, curve: 1.6 })
  }
  zoomBy(d: number) {
    this.map.easeTo({ zoom: this.map.getZoom() + d, duration: 300 })
  }
  resetNorth() {
    this.map.easeTo({ bearing: 0, duration: 500 })
  }
  /** Bounding box of what the camera sees, for the corpus queries. */
  viewBox(): [number, number, number, number] {
    const z = this.map.getZoom()
    if (z < 2.6) return [-180, -85, 180, 85]
    const b = this.map.getBounds()
    let w = b.getWest(),
      e = b.getEast()
    if (e - w >= 359) return [-180, Math.max(-85, b.getSouth()), 180, Math.min(85, b.getNorth())]
    const wrap = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180
    w = wrap(w)
    e = wrap(e)
    return [w, Math.max(-85, b.getSouth()), e, Math.min(85, b.getNorth())]
  }

  // ---------- an opened case on 3D terrain ----------
  private caseRank: 'i' | 'deliveryRank' = 'i'
  private scarColor(): ExpressionSpecification {
    const ramp: ExpressionSpecification = ['interpolate', ['linear'], ['get', this.caseRank === 'i' ? 'f' : 'fd'], ...RAMP.flat()]
    return ['case', ['==', ['get', 'outline'], true], '#291c1a',
      ['interpolate', ['linear'], ['coalesce', ['feature-state', 'fresh'], 0], 0, ramp, 1, '#fff0b8']]
  }
  private addCaseLayers() {
    const map = this.map
    map.addSource('case', { type: 'geojson', data: empty, promoteId: 'i', tolerance: 0.2 })
    map.addSource('case-undated', { type: 'geojson', data: empty })
    map.addSource('case-missing', { type: 'geojson', data: empty })
    const fresh: ExpressionSpecification = ['coalesce', ['feature-state', 'fresh'], 0]
    map.addImage('hatch', hatch(), { pixelRatio: 2 })
    const below = 'boundary-state'
    // fills sit under the hillshade so the relief shades the burn; lines stay on top
    const fills = 'hills'
    map.addLayer({ id: 'case-missing', type: 'fill', source: 'case-missing', paint: { 'fill-pattern': 'hatch', 'fill-opacity': 0.85 } }, fills)
    map.addLayer({
      id: 'case-scar',
      type: 'fill',
      source: 'case',
      filter: ['<=', ['get', 'i'], -1],
      layout: { 'fill-sort-key': ['-', 0, ['get', 'i']] },
      paint: { 'fill-color': this.scarColor(), 'fill-opacity': 0.8, 'fill-opacity-transition': {duration:0}, 'fill-antialias': true },
    }, fills)
    map.addLayer({ id: 'case-iso', type: 'line', source: 'case', filter: ['<', ['get', 'i'], -1], paint: { 'line-color': '#ffd9a0', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.4, 14, 1.1], 'line-opacity': 0.55 } }, below)
    map.addLayer({ id: 'case-undated', type: 'fill', source: 'case-undated', layout: { visibility: 'none' }, paint: { 'fill-color': '#62cce4', 'fill-opacity': 0.5, 'fill-outline-color': '#a9eeff' } }, fills)
    map.addLayer({ id: 'case-front-glow', type: 'line', source: 'case', filter: ['==', ['get', 'i'], -1], layout: { 'line-join': 'round' }, paint: { 'line-color': '#ff6a1a', 'line-width': ['+', 6, ['*', 10, fresh]], 'line-blur': ['+', 5, ['*', 6, fresh]], 'line-opacity': ['+', 0.7, ['*', 0.3, fresh]] } }, below)
    map.addLayer({ id: 'case-front', type: 'line', source: 'case', filter: ['==', ['get', 'i'], -1], layout: { 'line-join': 'round' }, paint: { 'line-color': '#ffe7b5', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1, 14, 2.2] } }, below)
    // another record at the same scale, centred on this one
    map.addSource('case-cmp', { type: 'geojson', data: empty })
    map.addLayer({ id: 'case-cmp-fill', type: 'fill', source: 'case-cmp', layout: { visibility: 'none' }, paint: { 'fill-color': '#7fd3ea', 'fill-opacity': 0.12 } }, fills)
    map.addLayer({ id: 'case-cmp', type: 'line', source: 'case-cmp', layout: { visibility: 'none', 'line-join': 'round' }, paint: { 'line-color': '#a8ecff', 'line-width': 2, 'line-dasharray': [2, 1.4] } }, below)
    // Final outlines from an independent register stay in geographic coordinates.
    map.addSource('case-reference', { type: 'geojson', data: empty })
    map.addLayer({ id: 'case-reference-edge', type: 'line', source: 'case-reference', paint: { 'line-color': '#16303d', 'line-width': 4, 'line-opacity': 0.8 } }, below)
    map.addLayer({ id: 'case-reference', type: 'line', source: 'case-reference', paint: { 'line-color': '#9aeeff', 'line-width': 2.5, 'line-dasharray': [3, 1.6] } }, below)
    // satellite detections, revealed as the replay clock passes them
    map.addSource('case-fire', { type: 'geojson', data: empty })
    const age: ExpressionSpecification = ['-', 0, ['get', 'h']]
    map.addLayer({ id: 'case-fire-glow', type: 'circle', source: 'case-fire', filter: ['<=', ['get', 'h'], -1e9], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 7, 14, 22], 'circle-color': '#ff7a1c', 'circle-blur': 1, 'circle-opacity': ['interpolate', ['linear'], age, 0, 0.75, 6, 0.3, 24, 0], 'circle-pitch-alignment': 'map' } })
    map.addLayer({
      id: 'case-fire-ring', type: 'circle', source: 'case-fire', filter: ['<=', ['get', 'h'], -1e9],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 4, 14, 9],
        'circle-opacity': 0, 'circle-stroke-color': '#ffce85', 'circle-stroke-width': 1.2,
        'circle-pitch-alignment': 'viewport', 'circle-pitch-scale': 'viewport',
      },
    })
    map.addLayer({
      id: 'case-fire',
      type: 'circle',
      source: 'case-fire',
      filter: ['<=', ['get', 'h'], -1e9],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, ['interpolate', ['linear'], ['coalesce', ['get', 'frp'], 0], 0, 1.6, 100, 3.2], 14, ['interpolate', ['linear'], ['coalesce', ['get', 'frp'], 0], 0, 4, 100, 8]],
        'circle-color': ['interpolate', ['linear'], age, 0, '#fff3b0', 3, '#ffb02e', 12, '#e0461c', 48, '#5a2614'],
        'circle-opacity': ['interpolate', ['linear'], age, 0, 1, 48, 0.55],
        'circle-stroke-color': 'rgba(40,12,4,0.65)',
        'circle-stroke-width': 0.6,
        'circle-pitch-alignment': 'viewport', 'circle-pitch-scale': 'viewport',
      },
    })
  }

  private caseSteps = 0
  /** Load an opened case: every dated outline as one feature, coloured by when it was first mapped. */
  setCase(steps: Step[] | null, undated?: Point[][], delivered?: number[]) {
    const map = this.map
    clearTimeout(this.terrainRetry)
    this.terrainRetry = 0
    this.triedTerrain = false
    this.caseOn = !!steps
    if (!steps) {
      this.stopFit?.()
      if (this.status.terrainDetail) this.setStatus({ terrainDetail: undefined })
    }
    if (steps) {
      this.retryTerrain()
      this.satellite?.reset()
      this.pnoa?.reset()
    }
    this.showCorpus(!steps)
    if (map.getLayer('peak')) map.setLayoutProperty('peak', 'visibility', steps ? 'none' : 'visible')
    this.select(null)
    const src = map.getSource('case') as GeoJSONSource | undefined
    if (!src) return
    if (!steps) {
      src.setData(empty)
      ;(map.getSource('case-undated') as GeoJSONSource).setData(empty)
      ;(map.getSource('case-missing') as GeoJSONSource).setData(empty)
      this.caseSteps = 0
      this.stopOrbit()
      for (const id of IMAGE_ORDER) this.setImage(id, null)
      this.setMask(null)
      this.setThermal([])
      this.setCompare(null)
      this.setFootprints(null)
      this.setReference(null)
      this.setFx(false)
      this.fx.setField(null)
      this.caseVis = {}
      this.setBase(this.base)
      this.setCaseOpacity('sat', 1)
      this.setCaseOpacity('pnoa', 1)
      map.getCanvas().style.cursor = ''
      return
    }
    // Source IDs always refer to acquisition order. Revisions can arrive out
    // of sequence, so delivery needs its own rank even on the very same tile.
    const order = delivered?.map((_, i) => i).sort((a, b) => delivered[a] - delivered[b] || a - b)
    const first = delivered ? Math.min(...delivered) : 0
    const span = delivered ? Math.max(...delivered) - first : 0
    const t0 = Date.parse(steps[0]?.time),
      t1 = Date.parse(steps[steps.length - 1]?.time)
    const features: GeoJSON.Feature[] = []
    steps.forEach((s, i) => {
      const f = steps.length > 1 ? (Number.isFinite(t1 - t0) && t1 > t0 ? (Date.parse(s.time) - t0) / (t1 - t0) : i / (steps.length - 1)) : 0.85
      const polys = polygons(s.rings)
      const axis = delivered && order ? { deliveryRank: order.indexOf(i), fd: (delivered[i] - first) / (span || 1) } : {}
      if (polys.length) features.push({ type: 'Feature', id: i, properties: { i, f, outline: steps.length === 1, ...axis }, geometry: { type: 'MultiPolygon', coordinates: polys } })
    })
    src.setData({ type: 'FeatureCollection', features })
    this.caseSteps = steps.length
    const und = undated?.length ? polygons(undated).map((p) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: p } })) : []
    ;(map.getSource('case-undated') as GeoJSONSource).setData({ type: 'FeatureCollection', features: und })
  }
  setStep(k: number, missing?: Point[][], animate = true, order?: number[], snapshot = false) {
    const map = this.map
    if (!map.getLayer('case-scar')) return
    const rank = order ? 'deliveryRank' : 'i'
    if (this.caseRank !== rank) {
      this.caseRank = rank
      map.setLayoutProperty('case-scar', 'fill-sort-key', ['-', 0, ['get', rank]])
      map.setPaintProperty('case-scar', 'fill-color', this.scarColor())
    }
    map.setFilter('case-scar', snapshot ? ['==', ['get', rank], k] : ['<=', ['get', rank], k])
    map.setFilter('case-iso', ['<', ['get', rank], k])
    map.setFilter('case-front-glow', ['==', ['get', rank], k])
    map.setFilter('case-front', ['==', ['get', rank], k])
    ;(map.getSource('case-missing') as GeoJSONSource).setData(
      missing?.length ? { type: 'FeatureCollection', features: polygons(missing).map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: p } })) } : empty,
    )
    cancelAnimationFrame(this.freshFrame)
    for (let i = 0; i < this.caseSteps; i++) map.setFeatureState({ source: 'case', id: i }, { fresh: 0 })
    if (!animate || k < 0 || reduced()) return
    // The newest map flares when its recorded time is reached, then cools into the ramp.
    const t0 = performance.now()
    const tick = (now: number) => {
      const v = Math.max(0, 1 - (now - t0) / 1600)
      map.setFeatureState({ source: 'case', id: order?.[k] ?? k }, { fresh: v * v })
      if (v > 0) this.freshFrame = requestAnimationFrame(tick)
    }
    this.freshFrame = requestAnimationFrame(tick)
  }
  setCaseVisible(id: CaseLayer, on: boolean) {
    const map = this.map
    this.caseVis[id] = on
    if (id === 'sat' || id === 'pnoa') return this.syncPhotos()
    if (id === 'fx') return this.setFx(on)
    if (id === 'scar' || id === 'front') this.fx.setStyle({ [id]: on })
    const ids: Record<Exclude<CaseLayer, 'fx' | 'sat' | 'pnoa'>, string[]> = {
      scar: ['case-scar', 'case-mask'],
      front: ['case-front', 'case-front-glow'],
      iso: ['case-iso'],
      undated: ['case-undated'],
      missing: ['case-missing'],
      fire: ['case-fire', 'case-fire-glow', 'case-fire-ring'],
      compare: ['case-cmp', 'case-cmp-fill'],
      surface: ['case-surface'],
      after: ['case-after'],
      land: ['case-land'],
      dnbr: ['case-dnbr'],
      hills: ['hills'],
      labels: LABELS,
    }
    for (const l of ids[id])
      if (map.getLayer(l))
        map.setLayoutProperty(l, 'visibility', on && !(this.fx.enabled && FX_REPLACES.has(l)) && !(l === 'case-mask' && map.getLayer('case-zones')) ? 'visible' : 'none')
  }
  setCaseOpacity(id: CaseLayer, v: number) {
    const map = this.map
    if (id === 'scar') this.fx.setStyle({ char: v })
    if (id === 'fx') this.fx.setStyle({ glow: v })
    if (id === 'scar' && map.getLayer('case-scar')) map.setPaintProperty('case-scar', 'fill-opacity', v)
    if (id === 'scar' && map.getLayer('case-mask')) map.setPaintProperty('case-mask', 'raster-opacity', Math.min(1, v * 1.12))
    if (id === 'sat' || id === 'pnoa') {
      this.photoOpacity[id] = v
      this.syncPhotos()
    }
    if (id === 'hills' && map.getLayer('hills')) map.setPaintProperty('hills', 'hillshade-exaggeration', v * (this.base === 'satellite' ? 0.4 : 0.6))
    for (const k of IMAGE_ORDER) if (id === k && map.getLayer('case-' + k)) map.setPaintProperty('case-' + k, 'raster-opacity', v)
  }
  /** Drape a georegistered image (lab Sentinel-2 scenes, land cover, spectral change) over its box. */
  setImage(id: ImageId, url: string | null, box?: Box, opacity = 1) {
    const map = this.map
    const layer = 'case-' + id
    if (!url || !box) {
      if (map.getLayer(layer)) map.setLayoutProperty(layer, 'visibility', 'none')
      return
    }
    const [w, s, e, n] = box
    const coordinates: [[number, number], [number, number], [number, number], [number, number]] = [[w, n], [e, n], [e, s], [w, s]]
    const src = map.getSource(layer) as ImageSource | undefined
    if (src) src.updateImage({ url, coordinates })
    else {
      // stacking: scenes under land cover under spectral change, all under the hillshade and the fire
      const later = IMAGE_ORDER.slice(IMAGE_ORDER.indexOf(id) + 1).map((k) => 'case-' + k).find((l) => map.getLayer(l))
      map.addSource(layer, { type: 'image', url, coordinates })
      map.addLayer({ id: layer, type: 'raster', source: layer, paint: { 'raster-fade-duration': 0, 'raster-opacity': opacity, 'raster-resampling': id === 'land' ? 'nearest' : 'linear' } }, later ?? 'case-missing')
    }
    map.setPaintProperty(layer, 'raster-opacity', opacity)
    map.setLayoutProperty(layer, 'visibility', 'visible')
  }
  /** A bitmap of the burned extent painted in the browser (hourly reconstructions), under the hillshade. */
  setMask(canvas: HTMLCanvasElement | null, box?: Box, opacity = 0.82) {
    const map = this.map
    if (!canvas || !box) {
      if (map.getLayer('case-mask')) map.removeLayer('case-mask')
      if (map.getSource('case-mask')) map.removeSource('case-mask')
      return
    }
    const [w, s, e, n] = box
    const coordinates: [[number, number], [number, number], [number, number], [number, number]] = [[w, n], [e, n], [e, s], [w, s]]
    if (map.getLayer('case-mask')) map.removeLayer('case-mask')
    if (map.getSource('case-mask')) map.removeSource('case-mask')
    map.addSource('case-mask', { type: 'canvas', canvas, coordinates, animate: false })
    // above every draped image, under the vector burn and the hillshade
    map.addLayer({ id: 'case-mask', type: 'raster', source: 'case-mask', paint: { 'raster-fade-duration': 0, 'raster-opacity': opacity, 'raster-opacity-transition': {duration:0}, 'raster-resampling': 'linear' } }, 'case-scar')
    if (this.fx.enabled || this.caseVis.scar === false) map.setLayoutProperty('case-mask', 'visibility', 'none')
  }
  /** Illustrated fire: its char and contour replace the scientific fill, edge and bitmap while it is on. */
  setFx(on: boolean) {
    if (on === this.fx.enabled) return
    this.fx.enable(on, 'case-iso', 'water-name')
    const map = this.map
    const vis = (l: string, key: CaseLayer) => map.getLayer(l) && map.setLayoutProperty(l, 'visibility', !on && this.caseVis[key] !== false ? 'visible' : 'none')
    for (const l of ['case-scar', 'case-mask']) vis(l, 'scar')
    for (const l of ['case-front', 'case-front-glow']) vis(l, 'front')
  }
  /** The extent the illustration is drawn from: the current step only. */
  setFxField(field: Field | null) {
    this.fx.setField(field)
  }
  setFxStyle(p: Partial<FxStyle>) {
    this.fx.setStyle(p)
  }
  /** Upload the canvas again after it was redrawn. */
  refreshMask() {
    const src = this.map.getSource('case-mask') as CanvasSource | undefined
    if (!src) return
    src.play()
    src.pause()
  }
  private fireCount = -1
  private fireHours: number[] = []
  /** Detections sorted by time; the clock decides how many are shown. Dense sets (hourly
   * reconstructions with every VIIRS pixel) draw smaller dots so the extent stays readable. */
  setThermal(spots: Hotspot[], scale = 1) {
    const src = this.map.getSource('case-fire') as GeoJSONSource | undefined
    this.fireDense = scale < 1
    if (this.map.getLayer('case-fire')) {
      this.map.setPaintProperty('case-fire', 'circle-radius', [
        'interpolate', ['linear'], ['zoom'],
        8, ['interpolate', ['linear'], ['coalesce', ['get', 'frp'], 0], 0, 1.2 * scale, 100, 2.1 * scale],
        14, ['interpolate', ['linear'], ['coalesce', ['get', 'frp'], 0], 0, 2 * scale, 100, 4 * scale],
      ])
      // dense pixel grids read as heat at regional scale; single dots come back when zoomed in
      this.map.setPaintProperty('case-fire-glow', 'circle-radius', ['interpolate', ['linear'], ['zoom'], 8, this.fireDense ? 4 : 7, 14, this.fireDense ? 12 : 22])
    }
    const sorted = [...spots].sort((a, b) => a.h - b.h)
    this.fireHours = sorted.map((p) => p.h)
    this.fireCount = -1
    this.fireFrom = -1
    src?.setData({ type: 'FeatureCollection', features: sorted.map((p, i) => ({ type: 'Feature', id: i, properties: { ...p, i }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })) })
  }
  private fireFrom = -1
  private fireDense = false
  /** Show detections up to `hours` after the start (and no older than `window` hours); colour and
   * glow fade with their age. */
  setThermalClock(hours: number, window = Infinity) {
    const map = this.map
    if (!map.getLayer('case-fire')) return
    const upto = (h: number) => {
      let lo = 0, hi = this.fireHours.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (this.fireHours[mid] <= h) lo = mid + 1
        else hi = mid
      }
      return lo
    }
    const lo = upto(hours)
    const from = Number.isFinite(window) ? upto(hours - window) : 0
    const age: ExpressionSpecification = ['-', hours, ['get', 'h']]
    if (lo !== this.fireCount || from !== this.fireFrom) {
      this.fireCount = lo
      this.fireFrom = from
      for (const layer of ['case-fire', 'case-fire-ring', 'case-fire-glow']) {
        map.setFilter(layer, ['all', ['>=', ['get', 'i'], from], ['<', ['get', 'i'], lo]])
      }
    }
    map.setPaintProperty('case-fire', 'circle-color', ['interpolate', ['linear'], age, 0, '#fff3b0', 3, '#ffb02e', 12, '#e0461c', 36, '#7a3418'])
    const fade: ExpressionSpecification = ['interpolate', ['linear'], age, 0, 1, 24, 0.75, 72, 0.22]
    const ring: ExpressionSpecification = ['interpolate', ['linear'], age, 0, 1, 72, 0.2]
    const glow: ExpressionSpecification = this.fireDense ? ['interpolate', ['linear'], age, 0, 0.2, 4, 0.08, 12, 0] : ['interpolate', ['linear'], age, 0, 0.75, 6, 0.3, 24, 0]
    map.setPaintProperty('case-fire', 'circle-opacity', this.fireDense ? ['interpolate', ['linear'], ['zoom'], 10.8, 0, 12.4, fade] : fade)
    map.setPaintProperty('case-fire', 'circle-stroke-opacity', this.fireDense ? ['interpolate', ['linear'], ['zoom'], 10.8, 0, 12.4, ring] : ring)
    map.setPaintProperty('case-fire-ring', 'circle-stroke-opacity', this.fireDense || lo - from > 300
      ? ['interpolate', ['linear'], ['zoom'], 12.4, 0, 14.5, ring] : ring)
    map.setPaintProperty('case-fire-glow', 'circle-opacity', glow)
    return lo
  }
  // Final comparison is mutually exclusive with the advancing day mask.
  setFootprints(surface: import('./footprints').Surface | null, rings?: Point[][], reported?: Point) {
    const map = this.map
    if (map.getLayer('case-report')) map.removeLayer('case-report')
    if (map.getSource('case-report')) map.removeSource('case-report')
    if (map.getLayer('case-zones')) map.removeLayer('case-zones')
    if (map.getSource('case-zones')) map.removeSource('case-zones')
    if (map.getLayer('case-world-edge')) map.removeLayer('case-world-edge')
    if (map.getSource('case-world-edge')) map.removeSource('case-world-edge')
    if (map.getLayer('case-mask')) map.setLayoutProperty('case-mask','visibility',
      surface || this.fx.enabled || this.caseVis.scar === false ? 'none' : 'visible')
    if (!surface || !rings) return
    const {canvas, box:[w,s,e,n]} = surface
    map.addSource('case-zones', { type: 'canvas', canvas, coordinates: [[w,n],[e,n],[e,s],[w,s]], animate: false })
    map.addLayer({id:'case-zones',type:'raster',source:'case-zones',paint:{
      'raster-fade-duration':0, 'raster-resampling':'nearest', 'raster-opacity':0.72,
    }},'hills')
    map.addSource('case-world-edge', {type:'geojson',data:{type:'Feature',properties:{},
      geometry:{type:'MultiLineString', coordinates:rings.map(r=>[...r,r[0]])}}})
    map.addLayer({id:'case-world-edge',type:'line',source:'case-world-edge',
      paint:{'line-color':'#ffb66b','line-width':1.7}},'case-reference-edge')
    if (reported) {
      map.addSource('case-report', {type:'geojson', data:{type:'Feature',properties:{},
        geometry:{type:'Point',coordinates:reported}}})
      map.addLayer({id:'case-report',type:'circle',source:'case-report',paint:{
        'circle-radius':5,'circle-color':'#473491','circle-stroke-color':'#ffffff',
        'circle-stroke-width':2,'circle-pitch-alignment':'viewport',
      }})
    }
  }

  setReference(rings: Point[][] | null) {
    const features: GeoJSON.Feature[] = rings?.length ? polygons(rings).map(p => ({
      type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: p },
    })) : []
    ;(this.map.getSource('case-reference') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features })
  }

  setCompare(rings: Point[][] | null) {
    const features: GeoJSON.Feature[] = rings?.length ? polygons(rings).map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: p } })) : []
    ;(this.map.getSource('case-cmp') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features })
    for (const l of ['case-cmp', 'case-cmp-fill']) if (this.map.getLayer(l)) this.map.setLayoutProperty(l, 'visibility', features.length ? 'visible' : 'none')
  }
  setExaggeration(x: number) {
    this.exaggeration = x
    if (!x && this.status.terrainDetail) this.setStatus({ terrainDetail: undefined })
    if (!this.viewStarted) return
    if (this.status.terrain === 'off') {
      if (x > 0 && this.caseOn) this.retryTerrain()
      return
    }
    // setTerrain destroys the existing terrain, including its drawn coverage.
    // Mounting the controls must not rebuild an identical terrain a second time.
    if ((this.map.getTerrain()?.exaggeration ?? 0) !== x)
      this.map.setTerrain(x > 0 ? { source: 'dem', exaggeration: x } : null)
  }
  orbit(on: boolean) {
    this.stopOrbit()
    if (!on || reduced()) return
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(64, now - last)
      last = now
      if (!this.map.isMoving() || this.map.isRotating()) this.map.setBearing(this.map.getBearing() + dt * 0.006)
      this.orbitFrame = requestAnimationFrame(tick)
    }
    this.orbitFrame = requestAnimationFrame(tick)
  }
  private stopOrbit() {
    cancelAnimationFrame(this.orbitFrame)
    this.orbitFrame = 0
  }
  private caseHover(e: MapMouseEvent) {
    cancelAnimationFrame(this.hoverTimer)
    this.hoverTimer = requestAnimationFrame(() => {
      const map = this.map
      const ll = e.lngLat
      const z = map.queryTerrainElevation(ll)
      const { x, y } = e.point
      let step: number | null = null
      for (const f of map.getLayer('case-scar') ? map.queryRenderedFeatures([x, y], { layers: ['case-scar'] }) : []) {
        const i = Number(f.properties?.[this.caseRank])
        if (Number.isFinite(i) && (step == null || i < step)) step = i
      }
      let hotspot: Hotspot | undefined
      const near = map.getLayer('case-fire') ? map.queryRenderedFeatures([[x - 6, y - 6], [x + 6, y + 6]], { layers: ['case-fire'] }) : []
      if (near.length) hotspot = near[0].properties as Hotspot
      map.getCanvas().style.cursor = hotspot ? 'pointer' : ''
      this.onCaseHover?.({ x, y, lngLat: [ll.lng, ll.lat], elevation: z == null ? null : z / Math.max(0.01, this.exaggeration), step, hotspot })
    })
  }
  marker(el: HTMLElement, at: LngLatLike, anchor: 'center' | 'left' | 'bottom' | 'top-left' = 'center') {
    const m = new Marker({ element: el, anchor, subpixelPositioning: true }).setLngLat(at).addTo(this.map)
    return () => m.remove()
  }
  destroy() {
    this.retiring = true
    this.lifetime.abort()
    this.stopFit?.()
    this.stopWatching?.()
    window.removeEventListener('online', this.retryTerrain)
    window.removeEventListener('online',this.retryArchive)
    this.map.off('idle', this.checkTerrain)
    this.map.off('moveend', this.queueTerrainCheck)
    clearTimeout(this.terrainCheck)
    clearTimeout(this.terrainRetry)
    this.stopOrbit()
    this.satellite?.destroy()
    this.pnoa?.destroy()
    setOrtho('off')
    this.fx.destroy()
    cancelAnimationFrame(this.freshFrame)
    this.map.remove()
  }
}

/** Diagonal hatching for areas outside an analysed image footprint. */
function hatch() {
  const s = 16,
    data = new Uint8Array(s * s * 4)
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const k = (y * s + x) * 4,
        on = (x + y) % 8 < 2
      data[k] = 242
      data[k + 1] = 238
      data[k + 2] = 222
      data[k + 3] = on ? 150 : 36
    }
  return { width: s, height: s, data }
}
