import type { Engine } from '../../atlas/map/engine'
import type { RecordRow } from './engine'
import { identity } from './engine'

const id = 'v2-analogs'
export function markers(
  engine: Engine,
  query: RecordRow,
  rows: RecordRow[],
  selected: RecordRow | undefined,
  pick: (key: string) => void,
) {
  const { map } = engine
  if (map.getLayer(id)) map.removeLayer(id)
  if (map.getSource(id)) map.removeSource(id)
  const features = [query, ...rows]
    .filter((r) => Number.isFinite(r.lon) && Number.isFinite(r.lat))
    .map((r) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [r.lon, r.lat] },
      properties: { key: identity(r), query: r === query, selected: r === selected },
    }))
  map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features } })
  map.addLayer({
    id,
    source: id,
    type: 'circle',
    paint: {
      'circle-color': ['case', ['get', 'query'], '#d2402a', ['get', 'selected'], '#ffb624', '#176767'],
      'circle-radius': ['case', ['get', 'query'], 8, ['get', 'selected'], 9, 5],
      'circle-stroke-width': 2,
      'circle-stroke-color': '#fff8ed',
    },
  })
  const sub = map.on('click', id, (e) => {
    const hit = e.features?.[0]?.properties
    if (hit && !hit.query) pick(hit.key)
  })
  return () => {
    sub.unsubscribe()
    if (map.getLayer(id)) map.removeLayer(id)
    if (map.getSource(id)) map.removeSource(id)
  }
}
export function locate(engine: Engine, anchor: RecordRow, others: RecordRow[]) {
  const valid = others.filter((r) => Number.isFinite(r.lon) && Number.isFinite(r.lat))
  if (!Number.isFinite(anchor.lon) || !Number.isFinite(anchor.lat)) return
  const lon = [anchor.lon, ...valid.map((r) => anchor.lon + (((r.lon - anchor.lon + 540) % 360) - 180))]
  const lat = [anchor.lat, ...valid.map((r) => r.lat)]
  engine.flyToBox([Math.min(...lon) - 0.01, Math.min(...lat) - 0.01, Math.max(...lon) + 0.01, Math.max(...lat) + 0.01], {
    pitch: 0,
    bearing: 0,
    duration: 0,
    extra: 20,
    maxZoom: 12,
  })
}
