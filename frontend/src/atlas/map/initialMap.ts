import {Map as MapLibre, addProtocol, type MapOptions, type StyleSpecification} from 'maplibre-gl'

// Loading an inline style waits for requestAnimationFrame. A suspended tab can
// therefore block its entire record even though both the style and data are
// local. Deliver that same object through MapLibre's asynchronous URL path.
// The registry holds only pending handoffs, never loaded styles or maps.
const pending = new Map<string, StyleSpecification>()
let sequence = 0
addProtocol('fireline-style', async ({url}) => {
  const data = pending.get(url)
  if (!data) throw new Error('Unknown local map style')
  pending.delete(url)
  return {data}
})

export function initialMap(options: MapOptions & {style:StyleSpecification}) {
  const url = 'fireline-style://local/' + ++sequence
  pending.set(url, options.style)
  try {
    const map = new MapLibre({...options, style:url})
    map.once('remove', () => pending.delete(url))
    return map
  } catch(error) {
    pending.delete(url)
    throw error
  }
}
