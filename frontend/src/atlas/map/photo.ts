import type { Map as MLMap, RasterSourceSpecification } from 'maplibre-gl'

export type PhotoState = 'off' | 'below' | 'away' | 'loading' | 'refining' | 'ok' | 'limited' | 'failed'
export const visiblePhoto = (state: PhotoState) => state === 'ok' || state === 'refining' || state === 'limited'

interface Options {
  minZoom?: number
  inView?: () => boolean
  deferDetail?: boolean
  status: (state: PhotoState) => void
}

const photoURL = /^https:\/\/(?:data\.geopf\.fr|www\.ign\.es|cartografia\.dgterritorio\.gov\.pt|basemap\.nationalmap\.gov|tiles\.maps\.eox\.at)\//
const scheme = 'fireline-photo://'
// Multiple failed tiles must not turn a provider outage into hundreds of
// retries down the pyramid. A successful response clears the short pause.
const outages = new Map<string, { errors: number; until: number }>()
export function photoRequest(url: string) {
  if (photoURL.test(url)) return { url: scheme + url }
}

// An unanswered tile otherwise occupies one of the map's shared image slots
// indefinitely. Give transient failures one retry. Don't retry rate limits,
// missing coverage or requests cancelled by a new camera or provider.
export async function readPhoto(request: string, signal: AbortSignal) {
  const url = request.slice(scheme.length)
  if (!photoURL.test(url)) throw Error('Invalid imagery address')
  const host = new URL(url).hostname
  const wms = url.includes('SERVICE=WMS')
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    if ((outages.get(host)?.until ?? 0) > Date.now()) throw Error('Imagery provider unavailable')
    const controller = new AbortController()
    const abort = () => controller.abort()
    const wmts = host === 'data.geopf.fr'
    const timeout = wms ? 12000 : wmts ? [1000, 1800, 5000][attempt] : attempt ? 5000 : 1800
    const timer = setTimeout(abort, timeout)
    signal.addEventListener('abort', abort)
    let retry = true
    try {
      const response = await fetch(url, { signal: controller.signal })
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) {
        if (response.status === 429) outages.set(host, { errors: 5, until: Date.now() + 30000 })
        retry = response.status >= 500
        throw Error('Imagery unavailable')
      }
      const data = await response.arrayBuffer()
      if (!data.byteLength) throw Error('Empty imagery')
      outages.delete(host)
      return { data, cacheControl: response.headers.get('cache-control'), expires: response.headers.get('expires') }
    } catch (error) {
      signal.throwIfAborted()
      if (!retry) throw error
      // Only a stalled small tile gets a last, longer attempt. A slow
      // generated WMS image should not be put back in the server's queue.
      const retries = controller.signal.aborted ? (wmts ? 2 : wms ? 0 : 1) : 1
      if (attempt >= retries) {
        const errors = (outages.get(host)?.errors ?? 0) + 1
        outages.set(host, { errors, until: errors >= 5 ? Date.now() + 8000 : 0 })
        throw error
      }
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
    }
  }
}

// isSourceLoaded alone also returns true for empty or failed sources. Inspect
// only the tiles retained for this view, including pitched terrain levels.
function coverage(map: MLMap, id: string, backing?: string) {
  const manager = map.style.tileManagers[id]
  if (!manager || !map.isSourceLoaded(id)) return 'pending'
  const keys = manager.getIds()
  if (!keys.length) return 'pending'
  let good = 0, covered = 0
  for (const key of keys) {
    const tile = manager.getTileByID(key)
    if (tile?.hasData()) good++
    else if (tile) {
      // A failed request can still be covered by a retained parent.
      for (let z = tile.tileID.overscaledZ - 1; z >= 0; z--) {
        const parent = tile.tileID.scaledTo(z)
        if (manager.getLoadedTile(parent) || (backing && map.style.tileManagers[backing].getLoadedTile(parent))) {
          covered++
          break
        }
      }
    }
  }
  return good === keys.length ? 'full' : good + covered === keys.length ? 'covered' : good ? 'partial' : 'empty'
}

// Terrain disables per-tile raster fades. Keep the two levels independent:
// even a complete set of parent tiles may be culled prematurely as the DEM
// changes. Both are native rasters, draped below the perimeter and imagery
// layers. The overview comes from the very same product, never a screenshot.
export function stagePhoto(map: MLMap, id: string, options: Options) {
  const { minZoom = 0, inView, status } = options
  const overview = id + '-overview'
  const src = map.getSource(id)!.serialize() as RasterSourceSpecification
  const wms = src.tiles![0].includes('SERVICE=WMS')
  map.addSource(overview, {
    ...src, tileSize: wms ? 2048 : 768, minzoom: minZoom ? 6 : 0,
    maxzoom: Math.max(0, (src.maxzoom ?? 19) - 2),
    tiles: src.tiles!.map(url => url.replace(/(WIDTH|HEIGHT)=\d+/g, '$1=384')),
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
  let defer = !!options.deferDetail
  const startup = defer ? window.setTimeout(() => {
    defer = false
    dirty = true
    map.triggerRepaint()
  }, 1400) : 0
  let firstChoice = 0
  let preparing = false
  let state: PhotoState = 'off'
  let dirty = false, active = false, detailed = false
  let coarse = false, fine = false
  let lastView: { center: [number, number]; zoom: number } | undefined
  const report = (next: PhotoState) => {
    if (state === next) return
    state = next
    status(next)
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
    if (!inactive && !active && wms) {
      // On uncached WMS, a full burst of large PNGs also slows the overview.
      preparing = true
      firstChoice = window.setTimeout(() => {
        preparing = false
        dirty = true
        map.triggerRepaint()
      }, 700)
    }
    if (inactive) clearTimeout(firstChoice)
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
  const changed = (e: { sourceId?: string }) => {
    if (e.sourceId === id || e.sourceId === overview) dirty = true
  }
  const render = () => {
    if (!dirty || !active) return
    dirty = false
    // Put the overview into MapLibre's bounded request queue FIRST. Otherwise
    // a hundred high-DPI requests can block the six tiles needed to show it.
    const low = coverage(map, overview)
    if (!defer && !detailed && !map.isMoving() && map.getSource(overview)?.loaded() && (!preparing || low !== 'pending')) {
      clearTimeout(firstChoice)
      preparing = false
      detailed = true
      dirty = true
      visibility(id, true)
    }
    const high = detailed ? coverage(map, id) : 'pending'
    const backing = low === 'full' || low === 'covered'
    if (backing || high === 'full' || high === 'covered') {
      lastView = { center: map.getCenter().toArray(), zoom: map.getZoom() }
    }
    if (high === 'full' || high === 'covered') {
      reveal(backing, true)
      report(high === 'full' ? 'ok' : 'limited')
    } else if (backing) {
      // Once on screen, retain detail through camera movement. Dropping an
      // entire level every time a single edge tile loads makes the map blink.
      const keep = fine && high === 'pending'
      reveal(true, keep || (high === 'partial' && opacity === 1 && map.getZoom() >= minZoom + 1))
      report(high === 'pending' ? 'refining' : 'limited')
    } else if (high === 'partial' && low === 'partial' && opacity === 1 && map.getZoom() >= minZoom + 1
        && coverage(map, id, overview) === 'covered') {
      // Disjoint outages: each missing detail cell has a real parent in the
      // overview, and all overview holes are covered by detail. Swap together.
      reveal(true, true)
      report('limited')
    } else if (low !== 'pending' && high !== 'pending') {
      reveal(false, false)
      report('failed')
    }
  }
  const failed = () => { dirty = true }
  const online = () => {
    if (!active || (state !== 'failed' && state !== 'limited')) return
    outages.delete(new URL(src.tiles![0]).hostname)
    if (!coarse) map.refreshTiles(overview)
    map.refreshTiles(id)
  }
  window.addEventListener('online', online)
  map.on('error', failed)
  map.on('zoom', ramp)
  map.on('moveend', sync)
  map.on('resize', sync)
  map.on('sourcedataloading', changed)
  map.on('sourcedata', changed)
  map.on('render', render)
  return {
    set(on: boolean, value: number) {
      if (enabled === on && opacity === value) return
      enabled = on
      const changed = opacity !== value
      opacity = value
      sync()
      if (changed) reveal(coarse, fine, true)
    },
    reset() {
      clearTimeout(startup)
      defer = false
      detailed = false
      reveal(false, false)
      sync()
    },
    destroy() {
      clearTimeout(startup)
      clearTimeout(firstChoice)
      window.removeEventListener('online', online)
      map.off('error', failed)
      map.off('zoom', ramp)
      map.off('moveend', sync)
      map.off('resize', sync)
      map.off('sourcedataloading', changed)
      map.off('sourcedata', changed)
      map.off('render', render)
      if (map.getLayer(overview)) map.removeLayer(overview)
      if (map.getSource(overview)) map.removeSource(overview)
    },
  }
}
