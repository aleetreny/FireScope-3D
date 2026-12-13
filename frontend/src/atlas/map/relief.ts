// The archived 2,048 px reference belongs to the entire Earth. Draping it
// as a single z0 image loses triangle coverage on detailed terrain. Feed
// the same pixels to the terrain renderer in its own local tile coordinates.
import { addProtocol, type RasterSourceSpecification } from 'maplibre-gl'

const grids = new Map<string, HTMLCanvasElement>()
let serial = 0
const size = 2048
addProtocol('fireline-relief', async ({ url }, { signal }) => {
  const match = /^fireline-relief:\/\/(\d+)\/(\d+)\/(\d+)\/(\d+)$/.exec(url)
  const grid = match && grids.get(match[1])
  if (!match || !grid) throw Error('Missing archived map')
  signal.throwIfAborted()
  const width = size / 2 ** Number(match[2])
  const tile = document.createElement('canvas')
  // No reason to allocate a full-size texture for a fraction of a source pixel.
  tile.width = tile.height = Math.min(512, Math.max(16, width))
  const g = tile.getContext('2d')!
  g.drawImage(grid, width * Number(match[3]), width * Number(match[4]), width, width, 0, 0, tile.width, tile.height)
  const data = await createImageBitmap(tile)
  if (signal.aborted) {
    data.close()
    signal.throwIfAborted()
  }
  return { data }
})

export async function relief(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw Error('Archived map unavailable')
  const img = await createImageBitmap(await response.blob())
  const grid = document.createElement('canvas')
  grid.width = grid.height = size
  try {
    signal.throwIfAborted()
    const g = grid.getContext('2d')!
    for (let y = 0; y < size; y++) {
      const m = Math.PI * (1 - (2 * (y + 0.5)) / size)
      const lat = (Math.atan(Math.sinh(m)) * 180) / Math.PI
      g.drawImage(img, 0, ((90 - lat) / 180) * img.height, img.width, 1, 0, y, size, 1)
    }
  } finally {
    img.close()
  }
  const key = String(++serial)
  grids.set(key, grid)
  signal.addEventListener('abort', () => grids.delete(key), { once: true })
  const source: RasterSourceSpecification = {
    type: 'raster',
    tiles: ['fireline-relief://' + key + '/{z}/{x}/{y}'],
    tileSize: 512,
    maxzoom: 12,
  }
  return source
}
