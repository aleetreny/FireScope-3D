import type { GeoJSONSource, Map as MLMap } from 'maplibre-gl'
import { near, segments, type LngLat, type Mode, type XY } from './core'

export interface Scene {
  points: LngLat[]
  mode: Mode
  sel: number | null
  guide: LngLat | null
  active: boolean
  /** finger-sized handles */
  coarse: boolean
}

// Measurement blue on a paper casing, ink handles: legible over orthophoto, relief and the vector base.
const BLUE = '#3e7fc4',
  INK = '#26231f',
  PAPER = '#f7f5f1'
const parts = ['fill', 'casing', 'line', 'guide', 'mid', 'vx', 'label'] as const

/** Midpoint of a segment in lon/lat, which is what the map draws. */
export const midpoint = (a: LngLat, b: LngLat): LngLat => {
  const c = near(b, a)
  return [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2]
}

/** Insert positions and lon/lat of the segment midpoints whose segment is long enough on screen. */
export function mids(points: LngLat[], mode: Mode, project: (p: LngLat) => XY, minPx: number) {
  return segments(points, mode).flatMap(([a, b]) => {
    const pa = project(points[a]),
      pb = project(points[b])
    return Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) < minPx ? [] : [{ at: b || points.length, p: midpoint(points[a], points[b]) }]
  })
}

function data(s: Scene, project: (p: LngLat) => XY): GeoJSON.FeatureCollection {
  const f: GeoJSON.Feature[] = []
  const { points: p, mode } = s
  const line = (coordinates: LngLat[], kind: string) => f.push({ type: 'Feature', properties: { kind }, geometry: { type: 'LineString', coordinates } })
  if (mode === 'polygon' && p.length >= 3) {
    const ring = [...p, p[0]]
    f.push({ type: 'Feature', properties: { kind: 'shape' }, geometry: { type: 'Polygon', coordinates: [ring] } })
    line(ring, 'shape')
  } else if (mode !== 'point' && p.length >= 2) line(p, 'shape')
  if (s.active && s.guide && mode !== 'point' && p.length) {
    const g = near(s.guide, p[p.length - 1])
    line(mode === 'polygon' && p.length >= 2 ? [p[p.length - 1], g, p[0]] : [p[p.length - 1], g], 'guide')
  }
  if (s.active)
    for (const m of mids(p, mode, project, s.coarse ? 64 : 40))
      f.push({ type: 'Feature', properties: { kind: 'mid', at: m.at, big: s.coarse }, geometry: { type: 'Point', coordinates: m.p } })
  if (s.active || mode === 'point')
    p.forEach((c, i) =>
      // a single point needs no number next to it
      f.push({ type: 'Feature', properties: { kind: 'vx', i, n: mode === 'point' ? '' : String(i + 1), sel: i === s.sel, big: s.coarse }, geometry: { type: 'Point', coordinates: c } }),
    )
  return { type: 'FeatureCollection', features: f }
}

function add(map: MLMap, id: string) {
  const kind = (k: string) => ['==', ['get', 'kind'], k] as ['==', ['get', string], string]
  const big = ['get', 'big'] as ['get', string]
  map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  map.addLayer({ id: id + '-fill', type: 'fill', source: id, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': BLUE, 'fill-opacity': 0.16 } })
  const lineFilter = ['all', kind('shape'), ['==', ['geometry-type'], 'LineString']] as never
  map.addLayer({ id: id + '-casing', type: 'line', source: id, filter: lineFilter, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': PAPER, 'line-width': 5, 'line-opacity': 0.9 } })
  map.addLayer({ id: id + '-line', type: 'line', source: id, filter: lineFilter, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': BLUE, 'line-width': 2.5 } })
  map.addLayer({ id: id + '-guide', type: 'line', source: id, filter: kind('guide'), paint: { 'line-color': INK, 'line-width': 1.25, 'line-dasharray': [3, 2] } })
  map.addLayer({ id: id + '-mid', type: 'circle', source: id, filter: kind('mid'), paint: { 'circle-radius': ['case', big, 6.5, 4], 'circle-pitch-scale': 'viewport', 'circle-color': PAPER, 'circle-stroke-color': BLUE, 'circle-stroke-width': 1.5 } })
  map.addLayer({
    id: id + '-vx',
    type: 'circle',
    source: id,
    filter: kind('vx'),
    paint: {
      'circle-radius': ['+', ['case', big, 8, 5.5], ['case', ['get', 'sel'], 2, 0]],
      'circle-color': ['case', ['get', 'sel'], INK, '#fff'],
      'circle-stroke-color': ['case', ['get', 'sel'], '#fff', INK],
      'circle-stroke-width': 1.5,
      // handles keep their size in a tilted view, near or far
      'circle-pitch-scale': 'viewport',
    },
  })
  map.addLayer({
    id: id + '-label',
    type: 'symbol',
    source: id,
    filter: ['all', kind('vx'), ['!=', ['get', 'n'], '']],
    layout: { 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-offset': ['case', big, ['literal', [0, -1.6]], ['literal', [0, -1.3]]], 'text-optional': true, 'text-allow-overlap': false },
    paint: { 'text-color': INK, 'text-halo-color': PAPER, 'text-halo-width': 1.5 },
  })
}

/** Draw the scene, creating the source on first use or after a style reload. Returns false if the style is not ready yet. */
export function paint(map: MLMap, id: string, s: Scene, project: (p: LngLat) => XY) {
  try {
    if (!map.getSource(id)) add(map, id)
    const source = map.getSource(id) as GeoJSONSource
    source.setData(data(s, project))
    return true
  } catch {
    return false
  }
}

export function drop(map: MLMap, id: string) {
  try {
    for (const p of parts) if (map.getLayer(id + '-' + p)) map.removeLayer(id + '-' + p)
    if (map.getSource(id)) map.removeSource(id)
  } catch {
    /* the map was already destroyed */
  }
}
