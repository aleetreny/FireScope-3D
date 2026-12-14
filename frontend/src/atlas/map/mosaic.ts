// EOX sometimes returns a valid, solid-white JPEG on both sides of the
// date line in Chukotka. Only intercept that part of its raster pyramid.
const eox = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/'
export const mosaicTemplate = eox + '{z}/{y}/{x}.jpg'
const supplement = 'https://wmts.terrascope.be/?service=WMTS&version=1.0.0&request=GetTile' +
  '&layer=esa-worldcover-s2rgbnir-10m-2020-v1_tcc&style=default&time=2020-01-01&tilematrixset=EPSG:3857'

export function nearDateLineGap(lon: number, lat: number) {
  return Math.abs(lon) >= 176 && lat >= 60 && lat <= 74
}

export function mosaicRequest(url: string) {
  if (!url.startsWith(eox)) return
  const path = /^(\d+)\/(\d+)\/(\d+)\.jpg$/.exec(url.slice(eox.length))
  if (!path) return
  const [, z, y, x] = path.map(Number)
  if (z < 8 || z > 14) return
  const n = 2 ** z
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / n))) * 180 / Math.PI
  if (nearDateLineGap((x + 0.5) / n * 360 - 180, lat)) return { url: `fireline-mosaic://${z}/${x}/${y}` }
}

// A small file or a snowy tile alone is insufficient reason to replace a
// photograph. Test every pixel of a possible placeholder before substitution.
export function emptyMosaic(pixels: Uint8ClampedArray) {
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] && (pixels[i] !== 255 || pixels[i + 1] !== 255 || pixels[i + 2] !== 255)) return false
  }
  return true
}

async function placeholder(blob: Blob) {
  if (blob.size > 2048) return false
  const image = await createImageBitmap(blob, { colorSpaceConversion: 'none' })
  try {
    const c = document.createElement('canvas')
    c.width = image.width
    c.height = image.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(image, 0, 0)
    return emptyMosaic(ctx.getImageData(0, 0, c.width, c.height).data)
  } finally {
    image.close()
  }
}

async function fetchWithTimeout(url: string, signal: AbortSignal, ms: number) {
  signal.throwIfAborted()
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, ms)
  signal.addEventListener('abort', abort)
  try {
    return await fetch(url, { signal: controller.signal })
  } catch (error) {
    signal.throwIfAborted()
    throw error
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

function isErrorMime(contentType: string | null) {
  if (!contentType) return false
  const ct = contentType.toLowerCase()
  return ct.startsWith('text/') || ct.includes('xml') || ct.includes('json')
}

export async function readMosaic(url: string, signal: AbortSignal) {
  const path = /^fireline-mosaic:\/\/(\d+)\/(\d+)\/(\d+)$/.exec(url)
  if (!path) throw Error('Invalid mosaic address')
  const [, z, x, y] = path.map(Number)
  const primary = await fetchWithTimeout(`${eox}${z}/${y}/${x}.jpg`, signal, 8000)
  if (!primary.ok || isErrorMime(primary.headers.get('content-type'))) throw Error('Satellite tile unavailable')
  const blob = await primary.blob()
  if (!blob.size) throw Error('Empty satellite tile')
  if (!(await placeholder(blob))) return { data: await blob.arrayBuffer() }
  signal.throwIfAborted()
  // Use the same Web Mercator tile. WMTS takes column X and row Y, while
  // EOX addresses the row first. WorldCover snow can itself saturate a
  // complete tile. Keep the base tile if the supplementary service fails.
  try {
    const secondary = await fetchWithTimeout(
      `${supplement}&tilematrix=${z}&tilecol=${x}&tilerow=${y}&format=image/png`,
      signal,
      5000,
    )
    if (secondary.ok && secondary.headers.get('content-type')?.startsWith('image/png')) {
      const data = await secondary.arrayBuffer()
      if (data.byteLength) return { data }
    }
  } catch {
    signal.throwIfAborted()
  }
  return { data: await blob.arrayBuffer() }
}
