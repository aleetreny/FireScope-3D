import { useEffect } from 'react'
import type { GeoJSONSource, Map } from 'maplibre-gl'

// Tool-owned geometry only. Never mutate the case's sources, camera or picking callbacks.
export function useOverlay(map: Map, id: string, features: GeoJSON.Feature[]) {
  useEffect(() => {
    map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
    map.addLayer({
      id: id + '-fill',
      source: id,
      type: 'fill',
      filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': '#1ad7dc', 'fill-opacity': 0.18 },
    })
    map.addLayer({ id: id + '-base', source: id, type: 'line', paint: { 'line-color': '#173137', 'line-width': 5 } })
    map.addLayer({ id: id + '-edge', source: id, type: 'line', paint: { 'line-color': '#7affff', 'line-width': 2 } })
    map.addLayer({
      id: id + '-pin',
      source: id,
      type: 'circle',
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-radius': ['case', ['has', 'cursor'], 7, 4],
        'circle-color': ['case', ['has', 'cursor'], '#ffce43', '#7affff'],
        'circle-stroke-color': '#163538',
        'circle-stroke-width': 2,
      },
    })
    return () => {
      for (const suffix of ['-pin', '-edge', '-base', '-fill']) if (map.getLayer(id + suffix)) map.removeLayer(id + suffix)
      if (map.getSource(id)) map.removeSource(id)
    }
  }, [map, id])
  useEffect(() => {
    const src = map.getSource(id) as GeoJSONSource | undefined
    src?.setData({ type: 'FeatureCollection', features })
  }, [map, id, features])
}
