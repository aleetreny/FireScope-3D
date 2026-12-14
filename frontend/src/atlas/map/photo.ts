import type { Map as MLMap, RasterSourceSpecification } from 'maplibre-gl'
import { evaluatePhotoTile, tileKeyFromCanonical, tileKeyFromUrl } from './orthoTile.ts'

export type PhotoState = 'off' | 'below' | 'away' | 'loading' | 'refining' | 'ok' | 'limited' | 'failed'
export const visiblePhoto = (state: PhotoState) => state === 'ok' || state === 'refining' || state === 'limited'

interface Options {
  minZoom?: number
  inView?: () => boolean
  status: (state: PhotoState) => void
}

const photoURL = /^https:\/\/(?:data\.geopf\.fr|www\.ign\.es|cartografia\.dgterritorio\.gov\.pt|irig-sig\.madeira\.gov\.pt|basemap\.nationalmap\.gov|tiles\.maps\.eox\.at)\//
const scheme = 'fireline-photo://'
// Multiple failed tiles must not turn a provider outage into hundreds of
// retries down the pyramid. A successful response clears the short pause.
const outages = new Map<string, { errors: number; until: number; limited?: boolean }>()
// Track whether loaded tiles contain real imagery or legitimate edge transparency
// so a viewport where every tile is 100% transparent is never treated as covered.
const tileContent = new Map<string, 'content' | 'transparent'>()

function rememberTile(key: string | null, kind: 'content' | 'transparent') {
  if (!key) return
  if (tileContent.has(key)) tileContent.delete(key)
  tileContent.set(key, kind)
  if (tileContent.size > 1024) {
    const oldest = tileContent.keys().next().value
    if (oldest !== undefined) tileContent.delete(oldest)
  }
}

function clearHostTiles(host: string) {
  const prefix = host + '|'
  for (const key of tileContent.keys()) {
    if (key.startsWith(prefix)) tileContent.delete(key)
  }
}

/** Reset cached outage windows and tile classifications (for deterministic tests). */
export function resetPhotoState() {
  outages.clear()
  tileContent.clear()
}

export function photoRequest(url: string) {
  if (photoURL.test(url)) return { url: scheme + url }
}

// An unanswered tile otherwise occupies one of the map's shared image slots
// indefinitely. Give transient failures one retry. Don't retry rate limits,
// missing coverage, deterministic HTTP 200 empty tiles or cancelled requests.
export async function readPhoto(request: string, signal: AbortSignal, reuseImage=false) {
  const url = request.slice(scheme.length)
  if (!photoURL.test(url)) throw Error('Invalid imagery address')
  const host = new URL(url).hostname
  const wms = url.includes('SERVICE=WMS')
  const overviewWms = wms && url.includes('WIDTH=384')
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    if ((outages.get(host)?.until ?? 0) > Date.now()) throw Error('Imagery provider unavailable')
    const controller = new AbortController()
    const abort = () => controller.abort()
    const wmts = host === 'data.geopf.fr'
    const timeout = overviewWms ? 9000 : wms ? 12000 : wmts ? [1000, 1800, 5000][attempt] : attempt ? 5000 : 1800
    const timer = setTimeout(abort, timeout)
    signal.addEventListener('abort', abort)
    let retry = true
    try {
      const response = await fetch(url, { signal: controller.signal })
      const contentType = response.headers.get('content-type') ?? ''
      if (!response.ok || !contentType.startsWith('image/')) {
        if (response.status === 429) outages.set(host, { errors: 5, until: Date.now() + 30000, limited: true })
        retry = response.status >= 500
        throw Error('Imagery unavailable')
      }
      const data = await response.arrayBuffer()
      signal.throwIfAborted()
      // Let MapLibre upload the bitmap we just validated, once per request.
      let decoded: ImageBitmap|undefined
      const verdict = await evaluatePhotoTile(url,data,contentType,reuseImage ? {take:image=>{decoded=image}} : undefined)
      if(signal.aborted){decoded?.close();signal.throwIfAborted()}
      if (!verdict.ok) {
        retry = verdict.retryable
        throw Error('Empty imagery: ' + verdict.reason)
      }
      rememberTile(tileKeyFromUrl(url), verdict.kind)
      const pause = outages.get(host)
      if (verdict.kind === 'content' && (!pause?.limited || pause.until <= Date.now())) outages.delete(host)
      return { data: decoded??data, cacheControl: response.headers.get('cache-control'), expires: response.headers.get('expires') }
    } catch (error) {
      signal.throwIfAborted()
      if (!retry) throw error
      // Only a stalled small tile gets a last, longer attempt. A slow
      // generated WMS image should not be put back in the server's queue.
      const retries = controller.signal.aborted ? (wmts ? 2 : wms ? 0 : 1) : 1
      if (attempt >= retries) {
        const errors = (outages.get(host)?.errors ?? 0) + 1
        if (!outages.get(host)?.limited) outages.set(host, { errors, until: errors >= 5 ? Date.now() + 8000 : 0 })
        throw error
      }
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
    }
  }
}

// isSourceLoaded alone also returns true for empty or failed sources. Inspect
// only the tiles retained for this view, including pitched terrain levels, and
// ensure at least one tile carries real imagery rather than all-transparent PNGs.
function tileHasRealContent(template: string, z: number, x: number, y: number) {
  return tileContent.get(tileKeyFromCanonical(template, z, x, y)) !== 'transparent'
}

// Nominal Mercator sampling at the centre. Always use the tile actually
// loaded there. Camera zoom alone overstates detail during parent fallback.
export function centreSampling(map: MLMap, source: string, overview:boolean) {
  const id=source+(overview?'-overview':'')
  const manager=map.style.tileManagers[id]
  const spec=map.getSource(id)?.serialize() as RasterSourceSpecification|undefined
  const template=spec?.tiles?.[0]
  if(!manager || !template)return
  const {lng,lat}=map.getCenter().wrap()
  const u=(lng+180)/360, v=(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2
  const width=Number(/WIDTH=(\d+)/.exec(template)?.[1]??256)
  let level=-1
  for(const key of manager.getIds()){
    const tile=manager.getTileByID(key)
    if(!tile?.hasData())continue
    const {x,y,z}=tile.tileID.canonical
    if(z<=level||Math.floor(u*2**z)!==x||Math.floor(v*2**z)!==y)continue
    if(tileHasRealContent(template,z,x,y))level=z
  }
  if(level<0)return
  return 40075016.686*Math.cos(lat*Math.PI/180)/(2**level*width)
}

function coverage(map: MLMap, id: string, template: string, backing?: string, backingTemplate?: string) {
  const manager = map.style.tileManagers[id]
  if (!manager || !map.isSourceLoaded(id)) return 'pending'
  const keys = manager.getIds()
  if (!keys.length) return 'pending'
  let good = 0, covered = 0, content = 0
  for (const key of keys) {
    const tile = manager.getTileByID(key)
    if (tile?.hasData()) {
      good++
      const { z, x, y } = tile.tileID.canonical
      if (tileHasRealContent(template, z, x, y)) content++
    } else if (tile) {
      // A failed request can still be covered by a retained parent.
      for (let z = tile.tileID.overscaledZ - 1; z >= 0; z--) {
        const parent = tile.tileID.scaledTo(z)
        const own = manager.getLoadedTile(parent)
        const back = !own && backing ? map.style.tileManagers[backing]?.getLoadedTile(parent) : undefined
        if (own || back) {
          covered++
          const { z: pz, x: px, y: py } = parent.canonical
          if (tileHasRealContent(own ? template : (backingTemplate ?? template), pz, px, py)) content++
          break
        }
      }
    }
  }
  if (good === keys.length) return content > 0 ? 'full' : 'empty'
  if (good + covered === keys.length) return content > 0 ? 'covered' : 'empty'
  return good ? 'partial' : 'empty'
}

// Terrain disables per-tile raster fades. Keep the two levels independent:
// even a complete set of parent tiles may be culled prematurely as the DEM
// changes. Both are native rasters, draped below the perimeter and imagery
// layers. The overview comes from the very same product, never a screenshot.
export function stagePhoto(map: MLMap, id: string, options: Options) {
  const { minZoom = 0, inView, status } = options
  const overview = id + '-overview'
  const src = map.getSource(id)!.serialize() as RasterSourceSpecification
  const detailTemplate = src.tiles![0]
  const overviewTiles = src.tiles!.map(url => url.replace(/(WIDTH|HEIGHT)=\d+/g, '$1=384'))
  const overviewTemplate = overviewTiles[0]
  const wms = detailTemplate.includes('SERVICE=WMS')
  map.addSource(overview, {
    ...src, tileSize: wms ? 2048 : minZoom ? 1536 : 768, minzoom: minZoom ? 6 : 0,
    maxzoom: Math.max(0, (src.maxzoom ?? 19) - 2),
    tiles: overviewTiles,
  })
  map.addLayer({
    id: overview, type: 'raster', source: overview, minzoom: minZoom,
    layout: { visibility: 'none' },
    paint: {
      'raster-opacity': 0, 'raster-opacity-transition': { duration: 0 }, 'raster-fade-duration': 0,
      ...(minZoom ? {} : { 'raster-saturation': -0.08, 'raster-contrast': 0.06 }),
    },
  }, id)

  // Lower WMTS levels can use a different acquisition. Use one overview
  // level across the terrain instead of changing colour towards the horizon.
  map.setSourceTileLodParams(1, wms ? 1 : 3, overview)
  let enabled = false, opacity = 1
  let firstChoice = 0
  let preparing = false
  let state: PhotoState = 'off'
  let dirty = false, active = false, detailed = false
  let coarse = false, fine = false
  const host = new URL(src.tiles![0]).hostname
  let delayed = 0, retried = false
  let terrainDeadline = 0, terrainTimer = 0
  const refreshCoverage = () => {
    terrainTimer = 0
    dirty = true
    map.triggerRepaint()
  }
  let lastView: { center: [number, number]; zoom: number } | undefined
  const report = (next: PhotoState) => {
    if (state === next) return
    state = next
    status(next)
    if (next === 'ok') retried = false
    // A new view can inherit a short provider pause from the previous
    // fire. Without another camera movement those tiles would stay failed.
    const pause = outages.get(host)
    if (next === 'failed' && !retried && pause?.until) {
      retried = true
      clearTimeout(delayed)
      delayed = window.setTimeout(() => retry(), Math.max(0, pause.until - Date.now()) + 50)
    }
  }
  const paint = (layer: string, show: boolean) => {
    map.setPaintProperty(layer, 'raster-opacity', !show ? ['*', 0, opacity]
      : minZoom ? ['interpolate', ['linear'], ['zoom'], minZoom, 0, minZoom + 1, opacity] : opacity)
  }
  const reveal = (low: boolean, high: boolean, force = false) => {
    // A full-strength photo can hold its parent underneath while panning.
    // Never compound the user's opacity or the hand-over zoom ramp.
    if (high && (opacity < 1 || (minZoom && map.getZoom() < minZoom + 1))) low = false
    if (force || coarse !== low) paint(overview, low)
    if (force || fine !== high) paint(id, high)
    coarse = low
    fine = high
  }
  const visibility = (layer: string, on: boolean) => {
    const value = on ? 'visible' : 'none'
    if (map.getLayoutProperty(layer, 'visibility') !== value) map.setLayoutProperty(layer, 'visibility', value)
  }
  const sync = () => {
    if (!map.getLayer(id)) return
    const inactive = !enabled || !opacity ? 'off' : map.getZoom() < minZoom ? 'below' : inView && !inView() ? 'away' : null
    // Large jumps have no useful overlap. Re-arm before the next paint;
    // ordinary drags and rotation can retain the existing sharper tiles.
    if (!inactive && lastView && (coarse || fine)) {
      const { x, y } = map.project(lastView.center)
      const canvas = map.getCanvas()
      if (x < 0 || y < 0 || x > canvas.clientWidth || y > canvas.clientHeight || lastView.zoom - map.getZoom() > 1) {
        active = false
        detailed = false
        reveal(false, false)
      }
    }
    if (!inactive && !active && minZoom) {
      clearTimeout(firstChoice)
      terrainDeadline = performance.now() + 2400
      // On uncached WMS, a full burst of large PNGs also slows the overview.
      preparing = true
      firstChoice = window.setTimeout(() => {
        preparing = false
        dirty = true
        map.triggerRepaint()
      }, wms ? 700 : 280)
    }
    if (inactive) {
      clearTimeout(firstChoice)
      clearTimeout(terrainTimer)
      terrainTimer = 0
    }
    active = !inactive
    detailed = active && detailed
    visibility(overview, active)
    visibility(id, detailed)
    if (inactive) {
      reveal(false, false)
      report(inactive)
    } else if (!coarse && !fine) report('loading')
    dirty = active
  }
  const ramp = () => {
    if (coarse && fine && minZoom && map.getZoom() < minZoom + 1) reveal(false, true)
  }
  // The automatic DEM fit can expand a three-tile overview to four tiles
  // in a single frame. Re-check the whole footprint before presenting it.
  // A deliberate pan or zoom keeps the normal continuous LOD handover.
  let fitting = false
  const beginFit = (event: { type: string }) => {
    if (!minZoom || !active || !('atlasFit' in event)) return
    fitting = true
    reveal(false, false)
    report('loading')
  }
  const endMove = () => {
    fitting = false
    sync()
  }
  const changed = (e: { sourceId?: string }) => {
    if (e.sourceId === id || e.sourceId === overview || (e.sourceId === 'dem' && minZoom && !coarse && !fine)) dirty = true
  }
  let settled = false
  const render = () => {
    if (!dirty || !active || fitting) return
    dirty = false
    // Put the overview into MapLibre's bounded request queue FIRST. Otherwise
    // a hundred high-DPI requests can block the six tiles needed to show it.
    const level = (key: string, tpl: string) =>
      settled && !map.style.tileManagers[key]?.getIds().length ? 'empty' : coverage(map, key, tpl)
    const low = level(overview, overviewTemplate)
    if (!detailed && !map.isMoving() && map.getSource(overview)?.loaded() && (!preparing || low !== 'pending')) {
      clearTimeout(firstChoice)
      preparing = false
      detailed = true
      dirty = true
      visibility(id, true)
    }
    const high = detailed ? level(id, detailTemplate) : 'pending'
    // Fetch both levels in parallel with elevation. Before the first aerial
    // reveal allow the camera to follow the DEM, including a slow fallback.
    // The global background is independent and an outage cannot block either.
    const remaining = terrainDeadline - performance.now()
    if (!coarse && !fine && remaining > 0 && map.terrain &&
        (!map.isSourceLoaded('dem') || !map.style.tileManagers.dem?.getIds().length)) {
      if (!terrainTimer) terrainTimer = window.setTimeout(refreshCoverage, remaining)
      return
    }
    if (terrainTimer) {
      clearTimeout(terrainTimer)
      terrainTimer = 0
    }
    // Once anchored, an edge tile added by auto-framing need not hold up
    // the complete aerial view while its own elevation is being fetched.
    terrainDeadline = 0
    const backing = low === 'full' || low === 'covered'
    if (backing || high === 'full' || high === 'covered') {
      lastView = { center: map.getCenter().toArray(), zoom: map.getZoom() }
    }
    if (high === 'full') {
      reveal(backing, true)
      report('ok')
    } else if (backing) {
      // Once on screen, retain detail through active panning/refining. If detail
      // settles as partial, covered-by-parent or empty, keep only the continuous
      // uniform overview so no sharp/coarse checkerboard mosaic is ever shown.
      const keep = fine && high === 'pending'
      reveal(true, keep)
      report(high === 'pending' ? 'refining' : 'limited')
    } else if (high === 'covered') {
      reveal(false, true)
      report('limited')
    } else if (low !== 'pending' && high !== 'pending') {
      reveal(false, false)
      report('failed')
    } else if (!map.isMoving() && (low === 'partial' || high === 'partial')) {
      reveal(false, false)
      report('loading')
    }
  }
  // A failed final request can leave a stationary camera with no further
  // render events. Reconcile once at idle, including sources with no tiles.
  const idle = () => {
    if (!active || (!dirty && state !== 'loading' && state !== 'refining')) return
    settled = true
    dirty = true
    render()
    settled = false
  }
  const failed = () => {
    if (!active) return
    dirty = true
    map.triggerRepaint()
  }
  const retry = () => {
    if (!active || (state !== 'failed' && state !== 'limited')) return
    const pause = outages.get(host)
    if (pause?.limited && pause.until > Date.now()) {
      clearTimeout(delayed)
      delayed = window.setTimeout(retry, pause.until - Date.now())
      return
    }
    clearTimeout(delayed)
    outages.delete(host)
    clearHostTiles(host)
    report(coarse || fine ? 'refining' : 'loading')
    if (!coarse) map.refreshTiles(overview)
    if (detailed) map.refreshTiles(id)
    dirty = true
    map.triggerRepaint()
  }
  const online = () => retry()
  map.on('idle', idle)
  window.addEventListener('online', online)
  map.on('error', failed)
  map.on('zoom', ramp)
  map.on('movestart', beginFit)
  map.on('moveend', endMove)
  map.on('resize', sync)
  map.on('sourcedataloading', changed)
  map.on('sourcedata', changed)
  map.on('render', render)
  return {
    retry,
    set(on: boolean, value: number) {
      if (enabled === on && opacity === value) return
      enabled = on
      const changed = opacity !== value
      opacity = value
      sync()
      if (changed) reveal(coarse, fine, true)
    },
    reset() {
      detailed = false
      reveal(false, false)
      sync()
    },
    destroy() {
      clearTimeout(terrainTimer)
      clearTimeout(delayed)
      map.off('idle', idle)
      clearTimeout(firstChoice)
      window.removeEventListener('online', online)
      map.off('error', failed)
      map.off('zoom', ramp)
      map.off('movestart', beginFit)
      map.off('moveend', endMove)
      map.off('resize', sync)
      map.off('sourcedataloading', changed)
      map.off('sourcedata', changed)
      map.off('render', render)
      if (map.getLayer(overview)) map.removeLayer(overview)
      if (map.getSource(overview)) map.removeSource(overview)
    },
  }
}
