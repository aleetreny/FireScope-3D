import { archived } from '../atlas/map/reliefArchive'
import { mosaicTemplate } from '../atlas/map/mosaic'
import { latToTileY, lonToTileX } from './geo'

const TERRARIUM = (z: number, x: number, y: number) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`
export const MOSAIC = (z: number, x: number, y: number) =>
  mosaicTemplate.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))

export async function loadImage(url: string, signal: AbortSignal, timeout = 12000) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)])
  const r = await fetch(url, { signal: deadline })
  if (!r.ok) throw new Error('Cannot load map image (' + r.status + ')')
  const im = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  if (signal.aborted) {
    im.close()
    signal.throwIfAborted()
  }
  return im
}

export interface Mosaic {
  canvas: HTMLCanvasElement
  z: number
  x0: number // first tile x
  y0: number
  /** lon/lat -> pixel in the mosaic canvas */
  px: (lon: number, lat: number) => [number, number]
}

type Bounds = [number, number, number, number]
type Tiles = (z: number, x: number, y: number) => string
/** Only return complete mosaics. Rebuild the entire elevation grid from the
 * archive on failure, never mix packed channels or draw a transparent tile. */
export async function loadMosaic(
  bbox: Bounds,
  z: number,
  url: Tiles,
  signal: AbortSignal,
  tileSize = 256,
  useArchive = false,
): Promise<Mosaic> {
  const [w, s, e, n] = bbox
  const x0 = Math.floor(lonToTileX(w, z)),
    x1 = Math.floor(lonToTileX(e, z))
  const y0 = Math.floor(latToTileY(n, z)),
    y1 = Math.floor(latToTileY(s, z))
  const canvas = document.createElement('canvas')
  canvas.width = (x1 - x0 + 1) * tileSize
  canvas.height = (y1 - y0 + 1) * tileSize
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const abort = new AbortController()
  const scoped = AbortSignal.any([signal, abort.signal])
  const jobs: Array<() => Promise<void>> = []
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++)
      jobs.push(async () => {
        scoped.throwIfAborted()
        const im = useArchive
          ? await archived(x, y, z, scoped)
          : await loadImage(url(z, x, y), scoped, url === TERRARIUM ? 3200 : url === MOSAIC ? 4000 : 9000)
        try {
          if (im.width !== tileSize || im.height !== tileSize) throw new Error('Incomplete tile')
          ctx.drawImage(im, (x - x0) * tileSize, (y - y0) * tileSize)
        } finally {
          im.close()
        }
      })
  try {
    await Promise.all(
      Array.from({ length: Math.min(4, jobs.length) }, async () => {
        while (jobs.length) await jobs.shift()!()
      }),
    )
    const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) throw Error('Incomplete coverage')
  } catch (e) {
    abort.abort()
    throw e
  }
  return { canvas, z, x0, y0, px: (lon, lat) => [(lonToTileX(lon, z) - x0) * tileSize, (latToTileY(lat, z) - y0) * tileSize] }
}

export async function elevationMosaic(bbox: Bounds, z: number, signal: AbortSignal) {
  try {
    return await loadMosaic(bbox, z, TERRARIUM, signal)
  } catch {
    signal.throwIfAborted()
    return { ...(await loadMosaic(bbox, z, TERRARIUM, signal, 512, true)), archived: true }
  }
}

/** Decode a Terrarium mosaic to metres. */
export function decodeTerrarium(m: Mosaic) {
  const { width, height } = m.canvas
  const d = m.canvas.getContext('2d')!.getImageData(0, 0, width, height).data
  const h = new Float32Array(width * height)
  for (let i = 0; i < h.length; i++) {
    if (!d[i * 4 + 3]) throw new Error('Terrain tile unavailable. Reconnect and reload this replay.')
    h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768
  }
  const sample = (px: number, py: number) => {
    const x = Math.min(width - 1.001, Math.max(0, px - 0.5)),
      y = Math.min(height - 1.001, Math.max(0, py - 0.5))
    const xi = Math.floor(x),
      yi = Math.floor(y),
      fx = x - xi,
      fy = y - yi,
      i = yi * width + xi
    return (h[i] * (1 - fx) + h[i + 1] * fx) * (1 - fy) + (h[i + width] * (1 - fx) + h[i + width + 1] * fx) * fy
  }
  return { sample }
}

/** Crop a mosaic to a bbox-aligned canvas of the given size (lat treated linearly — fine for a few km). */
export function cropToBBox(m: Mosaic, bbox: [number, number, number, number], size: number): HTMLCanvasElement {
  const [w, s, e, n] = bbox
  const [ax, ay] = m.px(w, n),
    [bx, by] = m.px(e, s)
  const c = document.createElement('canvas')
  c.width = c.height = size
  c.getContext('2d')!.drawImage(m.canvas, ax, ay, bx - ax, by - ay, 0, 0, size, size)
  return c
}

/** A packaged image covering a lon/lat box (equirectangular, north up), wrapped as a Mosaic. */
export async function imageMosaic(url: string, bbox: Bounds, signal: AbortSignal): Promise<Mosaic> {
  const im = await loadImage(url, signal, 20000)
  if (!im) throw new Error('packaged map file missing: ' + url)
  const canvas = document.createElement('canvas')
  canvas.width = im.width
  canvas.height = im.height
  canvas.getContext('2d', { willReadFrequently: true })!.drawImage(im, 0, 0)
  im.close()
  const [w, s, e, n] = bbox,
    W = canvas.width,
    H = canvas.height
  return { canvas, z: 0, x0: 0, y0: 0, px: (lon, lat) => [((lon - w) / (e - w)) * W, ((n - lat) / (n - s)) * H] }
}
