import { LngLat, type MapMovementEvent } from 'maplibre-gl'
import type { Engine } from '../../atlas/map/engine'
import { camera, type Route } from './route'

export interface Playback {
  index: number
  playing: boolean
  reduced: boolean
  terrain: boolean
  finished: boolean
}

/** One session owns only camera transitions. MapLibre interpolates bearing,
 * the short way round the globe, and ground elevation on its render loop. */
export function inspect(engine: Engine, path: Route, phone: () => boolean, report: (s: Playback) => void) {
  const map = engine.map
  const canvas = map.getCanvas()
  const media = matchMedia('(prefers-reduced-motion: reduce)')
  const saved = {
    center: map.getCenter().toArray(), zoom: map.getZoom(), bearing: map.getBearing(),
    pitch: map.getPitch(), roll: map.getRoll(), padding: map.getPadding(),
  }
  const available = () => engine.status.terrain !== 'off' && !!map.getTerrain()
    && map.terrain.getDrawnElevationForLngLat(map.getCenter()) !== undefined
  const state: Playback = { index: 0, playing: !media.matches && !document.hidden, reduced: media.matches, terrain: available(), finished: false }
  const last = path.stops.length - 1
  const publish = () => report({ ...state })
  const token = {}
  const ours = (e: MapMovementEvent) => 'inspection' in e && e.inspection === token
  let disposed = false
  let moving = false
  let arrived = false
  let timer = 0
  let due = 0
  let remaining = 0

  function cancel() {
    clearTimeout(timer)
    if (moving) {
      // stop() sends moveend synchronously, even on interruption.
      moving = false
      remaining = Math.max(450, due - performance.now())
      map.stop()
    }
  }
  function pause() {
    cancel()
    state.playing = false
    publish()
  }
  function land(e: MapMovementEvent) {
    if (!moving || !ours(e)) return
    moving = false
    arrived = true
    if (state.index === last) {
      state.finished = true
      return pause()
    }
    if (!state.playing) return
    timer = window.setTimeout(() => go(state.index + 1), 1300)
  }
  function go(index: number, manual = false, resume = false) {
    if (disposed || index < 0 || index > last) return
    cancel()
    state.index = index
    state.finished = false
    state.terrain = available()
    const { clientWidth, clientHeight } = map.getContainer()
    const to = camera(path, index, clientWidth, clientHeight, phone(), state.terrain)
    // A flight between two distant islands can traverse many levels of
    // zoom, even when its endpoints have exactly the same scale.
    const distance = map.getCenter().distanceTo(LngLat.convert(to.center))
    const travel = Math.log2(1 + distance / (path.stops[index].span ?? 4000))
    const levels = Math.max(Math.abs(to.zoom - map.getZoom()), travel)
    const duration = resume && remaining ? remaining
      : manual ? Math.min(2500, 1350 + levels * 120)
      : Math.min(9500, (index === 0 ? 2400 : 4650) + levels * 560)
    arrived = false
    moving = true
    due = performance.now() + duration
    publish()
    if (state.reduced || document.hidden) map.jumpTo(to, { inspection: token })
    else map.flyTo({ ...to, duration, curve: 1.14, easing: t => t * t * (3 - 2 * t) }, { inspection: token })
  }
  function toggle() {
    if (state.reduced) return go(0)
    if (state.playing) return pause()
    state.playing = true
    if (!arrived) go(state.index, false, true)
    else go(state.index === last ? 0 : state.index + 1)
  }
  function motion() {
    state.reduced = media.matches
    pause()
  }
  function visibility() {
    if (document.hidden) pause()
  }
  function external(e: MapMovementEvent) {
    if (!ours(e) && state.playing) {
      // A drag, compass click or another map tool has taken control.
      moving = false
      arrived = false
      remaining = 0
      pause()
    }
  }
  function terrain() {
    // Do not turn an unavailable or disabled DEM back on. A late tile can
    // restore the oblique perspective on the next leg, never during a pause.
    if (state.terrain && (!map.getTerrain() || engine.status.terrain === 'off')) {
      state.terrain = false
      pause()
      map.jumpTo({ pitch: 0, bearing: 0 }, { inspection: token })
    }
  }
  function remove() {
    if (disposed) return
    disposed = true
    clearTimeout(timer)
    map.off('movestart', external)
    map.off('moveend', land)
    map.off('terrain', terrain)
    map.off('remove', remove)
    canvas.removeEventListener('pointerdown', pause)
    canvas.removeEventListener('wheel', pause)
    media.removeEventListener('change', motion)
    document.removeEventListener('visibilitychange', visibility)
  }
  map.stop()
  map.on('movestart', external)
  map.on('moveend', land)
  map.on('terrain', terrain)
  map.on('remove', remove)
  canvas.addEventListener('pointerdown', pause, { passive: true })
  canvas.addEventListener('wheel', pause, { passive: true })
  media.addEventListener('change', motion)
  document.addEventListener('visibilitychange', visibility)
  go(0)
  return {
    toggle,
    step: (delta: number) => go(state.index + delta, true),
    destroy() {
      if (disposed) return
      remove()
      map.stop()
      map.jumpTo(saved)
    },
  }
}
