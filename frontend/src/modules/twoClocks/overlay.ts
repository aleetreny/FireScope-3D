import type { Engine } from '../../atlas/map/engine'
import type { Product } from './clock'
import { paint } from './clock'

// A pre-existing final perimeter, imagery, particles or thermal points can give
// away information even before our first delivery. Restore the case on exit.
export function isolate(engine: Engine) {
  const { map } = engine
  const saved = new Map<string, 'visible' | 'none' | undefined>()
  let fx = engine.fx.enabled
  let changing = false
  function hide() {
    if (changing) return
    changing = true
    try {
      if (engine.fx.enabled) {
        fx = true
        engine.setFx(false)
      }
      for (const id of map.getLayersOrder()) {
        if (!/^(case-|sel-|replay-|event-|scar-|hover-ring|sat$|pnoa$)/.test(id) || id.startsWith('case-fx-')) continue
        const visibility = map.getLayoutProperty(id, 'visibility') as 'visible' | 'none' | undefined
        if (visibility !== 'none') {
          saved.set(id, visibility)
          map.setLayoutProperty(id, 'visibility', 'none')
        }
      }
    } finally {
      changing = false
    }
  }
  hide()
  map.on('styledata', hide)
  return () => {
    map.off('styledata', hide)
    for (const [id, value] of saved) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', value ?? 'visible')
    if (fx && map.getLayer('case-scar')) engine.setFx(true)
  }
}

const id = 'v2-clocks'
export function show(engine: Engine, image: HTMLImageElement, item: Product, delta: boolean, focus: number | null) {
  const { map } = engine
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(image, 0, 0)
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height)
  paint(frame.data, delta, focus)
  ctx.putImageData(frame, 0, 0)
  const [w, s, e, n] = item.box
  const clear = () => {
    if (map.getLayer(id)) map.removeLayer(id)
    if (map.getSource(id)) map.removeSource(id)
  }
  try {
    map.addSource(id, {
      type: 'canvas',
      canvas,
      animate: false,
      coordinates: [
        [w, n],
        [e, n],
        [e, s],
        [w, s],
      ],
    })
    map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-resampling': 'nearest', 'raster-fade-duration': 0 } })
  } catch (e) {
    clear()
    throw e
  }
  return clear
}
