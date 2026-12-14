// DEM transport only. RGB represents packed Terrarium elevations. Interpolating
// colour channels on a parent tile would mix the high byte of unrelated heights.
import { addProtocol, type RasterDEMSourceSpecification } from 'maplibre-gl'
import { terrainWindow } from './terrarium'
import { archived } from './reliefArchive'
import index from './dem-index.json'

const maxZoom: Record<string, number> = index.regions
const service = 'https://tiles.mapterhorn.com'
const backup = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium'
type Download = { controller: AbortController; readers: number; job: Promise<Blob> }
const pending = new Map<string, Download>()
const recent = new Map<string, Blob>()
const absent = new Set<string>()

async function download(url: string, controller: AbortController) {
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
    if (pending.get(url)?.controller === controller) pending.delete(url)
  }
}

// Terrain, hillshade and several children can share one parent. Releasing
// one reader must not interrupt the others when the camera moves.
async function getTile(url: string, signal: AbortSignal) {
  const saved = recent.get(url)
  if (saved) return saved
  let item = pending.get(url)
  if (!item) {
    const controller = new AbortController()
    item = { controller, readers: 0, job: download(url, controller) }
    pending.set(url, item)
  }
  const request = item
  request.readers++
  const release = () => {
    if (--request.readers === 0 && pending.get(url) === request) {
      pending.delete(url)
      request.controller.abort()
    }
  }
  signal.addEventListener('abort', release, { once: true })
  try {
    return await request.job
  } finally {
    signal.removeEventListener('abort', release)
    if (!signal.aborted) release()
  }
}

export function regionalLimit(lon: number, lat: number) {
  const x = Math.floor(((lon + 180) % 360) / 360 * 64)
  const y = Math.floor(32 * (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI))
  return maxZoom[String(y * 64 + x)] ?? 12
}

// Thematic rasters and written results require one homogeneous resolution.
// Never silently use a parent for an individual tile in a survey grid.
export async function terrainTile(provider: 'Mapterhorn'|'AWS Terrain Tiles', x:number, y:number, z:number, signal:AbortSignal) {
  signal.throwIfAborted()
  const primary = provider === 'Mapterhorn'
  const url = (primary ? service : backup) + '/' + z + '/' + x + '/' + y + (primary ? '.webp' : '.png')
  if (absent.has(url)) throw RangeError('No elevation tile')
  try {
    const blob = await getTile(url,signal)
    signal.throwIfAborted()
    const image = await createImageBitmap(blob,{colorSpaceConversion:'none',premultiplyAlpha:'none'})
    if(image.width!==(primary?512:256) || image.height!==image.width || signal.aborted){
      image.close()
      throw Error('Invalid raster')
    }
    return image
  } catch(error) {
    signal.throwIfAborted()
    if(absent.has(url)) throw RangeError('No elevation tile')
    throw error
  }
}

async function live(source: string, x: number, y: number, z: number, signal: AbortSignal) {
  const slot = (y >> Math.max(z - 6, 0)) * 64 + (x >> Math.max(z - 6, 0))
  const best = Math.min(z, maxZoom[String(slot)] ?? 12)
  // The archive index gives a regional ceiling. A particular point can be
  // coarser. Fall back to a real parent window, never to a constant elevation.
  const limit = source === service ? best : Math.min(z, 14)
  for (let level = limit; level >= Math.min(12, limit); level--) {
    signal.throwIfAborted()
    const scale = 2 ** (z - level)
    const ext = source === service ? 'webp' : 'png'
    const url = source + '/' + level + '/' + Math.floor(x / scale) + '/' + Math.floor(y / scale) + '.' + ext
    if (absent.has(url)) continue
    let blob: Blob | undefined
    try {
      blob = await getTile(url, signal)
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
      try {
        const result = await terrainWindow(bitmap, scale, x, y)
        if (result) return result
        recent.delete(url)
        if (absent.size >= 384) absent.clear()
        absent.add(url)
      } finally { bitmap.close() }
    } catch {
      signal.throwIfAborted()
      // A 200 response can still contain an undecodable or wrong-sized tile.
      if (blob && recent.get(url) === blob) recent.delete(url)
      if (!absent.has(url)) break
    }
  }
  throw Error('No usable elevation from this service')
}

// A stalled upstream shouldn't consume two consecutive 4.7 s timeouts.
// Give each provider a head start. Start its successor immediately on failure,
// keeping slow readers alive until a decoded, usable tile actually wins.
function readDEM(x: number, y: number, z: number, signal: AbortSignal) {
  signal.throwIfAborted()
  const controller = new AbortController()
  const sources = [service, backup, null]
  return new Promise<ImageBitmap>((resolve, reject) => {
    let next = 0, failures = 0
    let timer: ReturnType<typeof setTimeout>
    const stop = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      controller.abort()
    }
    const cancel = () => {
      stop()
      reject(signal.reason)
    }
    const launch = () => {
      const source = sources[next++]
      const current = next
      if (next < sources.length) timer = setTimeout(launch, 1600)
      const job = source ? live(source, x, y, z, controller.signal) : archived(x, y, z, controller.signal)
      job.then(bitmap => {
        if (controller.signal.aborted) return bitmap.close()
        stop()
        resolve(bitmap)
      }, error => {
        if (controller.signal.aborted) return
        if (++failures === sources.length) {
          stop()
          reject(error)
        } else if (current === next && next < sources.length) {
          clearTimeout(timer)
          launch()
        }
      })
    }
    signal.addEventListener('abort', cancel, { once: true })
    launch()
  })
}

addProtocol('fireline-dem', async ({ url }, { signal }) => {
  const m = /^fireline-dem:\/\/(\d+)\/(\d+)\/(\d+)$/.exec(url)
  if (!m) throw Error('Invalid elevation address')
  return { data: await readDEM(Number(m[2]), Number(m[3]), Number(m[1]), signal) }
})

export function elevation(maxzoom: number): RasterDEMSourceSpecification {
  return { type: 'raster-dem', tiles: ['fireline-dem://{z}/{x}/{y}'], tileSize: 512, maxzoom, encoding: 'terrarium' }
}
