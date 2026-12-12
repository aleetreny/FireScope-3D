// DEM transport only. RGB represents packed Terrarium elevations. Interpolating
// colour channels on a parent tile would mix the high byte of unrelated heights.
import { addProtocol, type RasterDEMSourceSpecification } from 'maplibre-gl'
import { archived } from './reliefArchive'
import index from './dem-index.json'

const maxZoom: Record<string, number> = index.regions
const service = 'https://tiles.mapterhorn.com'
const backup = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium'
const pending = new Map<string, Promise<Blob>>()
const recent = new Map<string, Blob>()
const absent = new Set<string>()

// Combine identical requests from terrain, hillshade and nearby overzoomed tiles.
// Bound both in-flight time and the number of retained compressed images.
function getTile(url: string): Promise<Blob> {
  const saved = recent.get(url)
  if (saved) return Promise.resolve(saved)
  const previous = pending.get(url)
  if (previous) return previous
  const job = (async () => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 4700)
    try {
      const response = await fetch(url, { signal: controller.signal })
      if (!response.ok) {
        if (response.status === 404) {
          if (absent.size >= 384) absent.clear()
          absent.add(url)
        }
        throw Error('Elevation tile unavailable')
      }
      const blob = await response.blob()
      if (!blob.size || !blob.type.startsWith('image/')) throw Error('Missing elevation raster')
      if (recent.size >= 48) recent.delete(recent.keys().next().value!)
      recent.set(url, blob)
      return blob
    } finally {
      clearTimeout(timeout)
      pending.delete(url)
    }
  })()
  pending.set(url, job)
  return job
}

async function readDEM(x: number, y: number, z: number, signal: AbortSignal) {
  const slot = (y >> Math.max(z - 6, 0)) * 64 + (x >> Math.max(z - 6, 0))
  const best = Math.min(z, maxZoom[String(slot)] ?? 12)
  // The archive index gives a regional ceiling. A particular point can be
  // coarser. Fall back to a real parent window, never to a constant elevation.
  for (const source of [service, backup]) {
    const limit = source === service ? best : Math.min(z, 14)
    for (let level = limit; level >= Math.min(12, limit); level--) {
      signal.throwIfAborted()
      const scale = 2 ** (z - level)
      const ext = source === service ? 'webp' : 'png'
      const url = source + '/' + level + '/' + Math.floor(x / scale) + '/' + Math.floor(y / scale) + '.' + ext
      if (absent.has(url)) continue
      try {
        const blob = await getTile(url)
        signal.throwIfAborted()
        const size = source === service ? 512 : 256
        const w = size / scale
        const bitmap = await createImageBitmap(blob, {
          colorSpaceConversion: 'none',
          premultiplyAlpha: 'none',
        })
        if (bitmap.width !== size || bitmap.height !== size) {
          bitmap.close()
          throw Error('Unexpected elevation dimensions')
        }
        if (w === 512) return bitmap
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 512
        const context = canvas.getContext('2d')!
        context.imageSmoothingEnabled = false
        context.drawImage(bitmap, (x % scale) * w, (y % scale) * w, w, w, 0, 0, 512, 512)
        bitmap.close()
        if (source === backup) {
          // Missing PNG pixels would otherwise turn into -32,768 m pits.
          const pixels = context.getImageData(0, 0, 512, 512).data
          let valid = true
          for (let i = 3; i < pixels.length; i += 4) {
            if (pixels[i] !== 255) {
              valid = false
              break
            }
          }
          if (!valid) {
            recent.delete(url)
            if (absent.size >= 384) absent.clear()
            absent.add(url)
            continue
          }
        }
        return await createImageBitmap(canvas, { colorSpaceConversion: 'none' })
      } catch {
        signal.throwIfAborted()
        if (!absent.has(url)) break
      }
    }
  }
  return archived(x,y,z,signal)
}

addProtocol('fireline-dem', async ({ url }, { signal }) => {
  const m = /^fireline-dem:\/\/(\d+)\/(\d+)\/(\d+)$/.exec(url)
  if (!m) throw Error('Invalid elevation address')
  return { data: await readDEM(Number(m[2]), Number(m[3]), Number(m[1]), signal) }
})

export function elevation(maxzoom: number): RasterDEMSourceSpecification {
  return { type: 'raster-dem', tiles: ['fireline-dem://{z}/{x}/{y}'], tileSize: 512, maxzoom, encoding: 'terrarium' }
}
