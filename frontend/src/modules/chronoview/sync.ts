// The host map stays the camera of record. A second MapLibre view for side B is a copy of the
// host's base map (photo, relief, terrain, labels), never of its case layers, and follows the
// host camera every frame. Leaving restores the host exactly: layers, padding and nothing else.
import { initialMap } from '../../atlas/map/initialMap'
import { type Map as MLMap, type LayerSpecification, type PaddingOptions, type SourceSpecification, type StyleSpecification } from 'maplibre-gl'
import type { Engine } from '../../atlas/map/engine'
import { mosaicRequest } from '../../atlas/map/mosaic'
import { photoRequest } from '../../atlas/map/photo'

// Case layers, the record selection, the corpus and the illustration of the host.
// The base photo and the regional orthophotos stay: both sides share that reference.
const HOST_CASE = /^(case-|sel-|replay-|event-|expanded-|scar-|hover-ring|inspection-)/
const BASE_SOURCES = new Set(['vector', 'raster', 'raster-dem'])

/** Hide what the host draws for its own clock. Re-applied if the host redraws a layer. */
export function hideHost(engine: Engine) {
  const { map } = engine
  const saved = new Map<string, 'visible' | 'none' | undefined>()
  let fx = false, busy = false
  const hide = () => {
    if (busy || !map.style) return
    busy = true
    try {
      if (engine.fx.enabled) {
        fx = true
        engine.setFx(false)
      }
      for (const id of map.getLayersOrder()) {
        if (!HOST_CASE.test(id)) continue
        const v = map.getLayoutProperty(id, 'visibility') as 'visible' | 'none' | undefined
        if (v === 'none') continue
        if (!saved.has(id)) saved.set(id, v)
        map.setLayoutProperty(id, 'visibility', 'none')
      }
    } finally {
      busy = false
    }
  }
  hide()
  map.on('styledata', hide)
  return () => {
    map.off('styledata', hide)
    if (!map.style) return
    for (const [id, v] of saved) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v ?? 'visible')
    if (fx && map.getLayer('case-scar')) engine.setFx(true)
  }
}

function baseLayer(l: LayerSpecification, sources: Record<string, SourceSpecification>) {
  if (l.id.startsWith('cv-') || HOST_CASE.test(l.id)) return false
  if (l.type === 'background') return l.id === 'background'
  const src = 'source' in l && typeof l.source === 'string' ? sources[l.source] : undefined
  return !!src && BASE_SOURCES.has(src.type)
}
/** The host's base map at this moment, without any dated or case content. */
export function baseStyle(host: MLMap): StyleSpecification {
  const style = host.getStyle()
  const layers = style.layers.filter(l => baseLayer(l, style.sources))
  const used = new Set(layers.map(l => ('source' in l ? l.source : undefined)).filter((s): s is string => typeof s === 'string'))
  if (style.terrain?.source) used.add(style.terrain.source)
  const sources = Object.fromEntries(Object.entries(style.sources).filter(([id]) => used.has(id)))
  return { ...style, layers, sources }
}

const PAINT: Record<string, string[]> = {
  raster: ['raster-opacity', 'raster-saturation', 'raster-contrast', 'raster-brightness-max'],
  hillshade: ['hillshade-exaggeration', 'hillshade-shadow-color', 'hillshade-highlight-color', 'hillshade-illumination-direction'],
  background: ['background-color'],
  line: ['line-color', 'line-opacity'],
  symbol: ['text-color', 'text-halo-color'],
  fill: ['fill-color', 'fill-opacity'],
}
/** Keep visibility and paint of the shared base in step with the host (staged photos, base switch). */
function mirror(host: MLMap, view: MLMap) {
  if (!host.style || !view.style || !view.isStyleLoaded()) return
  const order = host.getLayersOrder()
  for (const [i, id] of order.entries()) {
    const l = host.getLayer(id)
    if (!l || id.startsWith('cv-') || HOST_CASE.test(id)) continue
    if (!view.getLayer(id)) {
      // A regional orthophoto can arrive after the comparison opened.
      if (l.type !== 'raster' || !l.source) continue
      const src = host.getSource(l.source)
      if (!src || !BASE_SOURCES.has(src.type)) continue
      if (!view.getSource(l.source)) view.addSource(l.source, src.serialize() as SourceSpecification)
      const next = order.slice(i + 1).find(n => view.getLayer(n))
      view.addLayer(l.serialize() as LayerSpecification, next)
    }
    const v = host.getLayoutProperty(id, 'visibility') ?? 'visible'
    if (view.getLayoutProperty(id, 'visibility') !== v) view.setLayoutProperty(id, 'visibility', v)
    for (const p of PAINT[l.type] ?? []) {
      const value = host.getPaintProperty(id, p as never)
      if (value !== undefined && JSON.stringify(value) !== JSON.stringify(view.getPaintProperty(id, p as never))) view.setPaintProperty(id, p as never, value as never)
    }
  }
  for (const id of view.getLayersOrder()) if (!id.startsWith('cv-') && !host.getLayer(id)) view.removeLayer(id)
  const a = host.getTerrain(), b = view.getTerrain()
  if ((a?.exaggeration ?? 0) !== (b?.exaggeration ?? 0) || a?.source !== b?.source) view.setTerrain(a ? { ...a } : null)
}

/** Copy the host camera. Equal containers and padding give pixel-equal views, terrain included. */
export function follow(from: MLMap, to: MLMap, padding?: PaddingOptions) {
  to.jumpTo({
    center: from.getCenter(), zoom: from.getZoom(), bearing: from.getBearing(), pitch: from.getPitch(), roll: from.getRoll(),
    ...(from.getTerrain() ? { elevation: from.getCenterElevation() } : {}),
    padding: padding ?? from.getPadding(),
  })
}

export interface Second {
  map: MLMap
  ready: Promise<void>
  /** null: copy the host padding (curtain); else the padding of the second view (two views) */
  setPadding(p: PaddingOptions | null): void
  /** Two views: gestures on the second view move the host. Curtain: the host leads alone. */
  setInteractive(on: boolean): void
  destroy(): void
}
const HANDLERS = ['scrollZoom', 'boxZoom', 'dragRotate', 'dragPan', 'keyboard', 'doubleClickZoom', 'touchZoomRotate', 'touchPitch'] as const
/** A second view inside `container`, following the host camera. */
export function secondView(engine: Engine, container: HTMLElement): Second {
  const host = engine.map
  const map = initialMap({
    container, style: baseStyle(host), attributionControl: false,
    transformRequest: url => mosaicRequest(url) ?? photoRequest(url),
    center: host.getCenter(), zoom: host.getZoom(), pitch: host.getPitch(), bearing: host.getBearing(),
    minZoom: 0.4, maxZoom: 19.5, maxPitch: 78, fadeDuration: 0,
    canvasContextAttributes: { antialias: true },
    reduceMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  })
  // Reachable by the browser checks, which compare both cameras and layer stacks.
  Object.defineProperty(container, 'cvMap', { value: map, configurable: true })
  let padding: PaddingOptions | null = null
  let lock = false
  const fromHost = () => {
    if (lock) return
    lock = true
    try { follow(host, map, padding ?? undefined) } finally { lock = false }
  }
  const toHost = () => {
    if (lock) return
    lock = true
    try { follow(map, host, host.getPadding()) } finally { lock = false }
  }
  let timer = 0
  const later = () => {
    if (timer) return
    timer = window.setTimeout(() => { timer = 0; mirror(host, map) }, 250)
  }
  host.on('move', fromHost)
  host.on('resize', fromHost)
  host.on('styledata', later)
  host.on('render', later)
  host.on('terrain', later)
  map.on('move', toHost)
  const ready = new Promise<void>(resolve => {
    let done = false
    const start = () => {
      if (done) return
      done = true
      mirror(host, map)
      fromHost()
      resolve()
    }
    if (map.isStyleLoaded()) start()
    else {
      map.once('style.load', start)
      map.once('load', start)
    }
  })
  return {
    map, ready,
    setPadding(p) {
      padding = p
      map.resize()
      fromHost()
    },
    setInteractive(on) {
      for (const h of HANDLERS) {
        if (on) map[h].enable()
        else map[h].disable()
      }
      map.getCanvas().tabIndex = on ? 0 : -1
    },
    destroy() {
      clearTimeout(timer)
      host.off('move', fromHost)
      host.off('resize', fromHost)
      host.off('styledata', later)
      host.off('render', later)
      host.off('terrain', later)
      map.remove()
    },
  }
}
