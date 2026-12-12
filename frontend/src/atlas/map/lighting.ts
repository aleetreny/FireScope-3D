import type { Map as MLMap } from 'maplibre-gl'

// Display lighting only. Keep the terrain relief, photographs, optical scenes,
// vectors and fire field in the same map, with labels and data above the wash.
export function twilight(map: MLMap, opacity: number) {
  const id = 'case-dusk'
  if (!map.getLayer(id)) {
    map.addLayer({
      id, type: 'background',
      paint: { 'background-color': '#071321', 'background-opacity': opacity },
    }, 'case-missing')
  }
  map.setPaintProperty('hills', 'hillshade-shadow-color', '#040915')
  map.setPaintProperty('hills', 'hillshade-highlight-color', 'rgba(169,191,200,0.5)')
  map.setPaintProperty('hills', 'hillshade-illumination-direction', 302)
  return () => {
    if (!map.getLayer(id)) return
    map.removeLayer(id)
    const sat = map.getLayoutProperty('sat', 'visibility') !== 'none'
    map.setPaintProperty('hills', 'hillshade-shadow-color', sat ? '#0d0a06' : '#5e5040')
    map.setPaintProperty('hills', 'hillshade-highlight-color', sat ? 'rgba(255,248,230,0.35)' : '#fffaf0')
    map.setPaintProperty('hills', 'hillshade-illumination-direction', 335)
  }
}
