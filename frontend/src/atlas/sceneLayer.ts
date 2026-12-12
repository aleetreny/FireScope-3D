import type { Box, Entry } from './data'
import { sentinelCandidates, type Scene } from './sceneSearch.ts'

export type Side = 'before' | 'after'
export interface Photo {
  side: Side
  canvas: HTMLCanvasElement
  scene: Scene
  box: Box
  usable: number
}
const project = (lat: number) => Math.asinh(Math.tan(lat * Math.PI / 180)) * 180 / Math.PI
const unproject = (y: number) => Math.atan(Math.sinh(y * Math.PI / 180)) * 180 / Math.PI

// A square north-up crop in the projection used by the image source. Keep
// both acquisitions on one grid. Never stretch a thumbnail across a perimeter.
export function crop(frame: Box) {
  const [w,s,e,n] = frame
  if (!(s >= -85 && n <= 85 && e >= w && n >= s)) return
  const x = (w + e) / 2, y = (project(n) + project(s)) / 2
  const metres = 111319.49 * Math.cos(unproject(y) * Math.PI / 180)
  const half = Math.max(1000 / metres, 0.68 * Math.max(e - w, project(n) - project(s)))
  if (x - half < -180 || x + half > 180 || half * metres > 56000 || Math.abs(y) + half > 180) return
  const box: Box = [x - half, unproject(y - half), x + half, unproject(y + half)]
  return { box, size: Math.min(1280, Math.ceil(2 * half * metres / 10)) }
}
async function raster(scene: Scene, box: Box, size: number, asset: 'visual'|'SCL', signal: AbortSignal) {
  const params = new URLSearchParams({
    collection: 'sentinel-2-l2a', item: scene.id, assets: asset, coord_crs: 'EPSG:4326', dst_crs: 'EPSG:3857',
    resampling: 'nearest', reproject: 'nearest', return_mask: 'true',
  })
  const url = 'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/' +
    box.map(v => v.toFixed(8)).join(',') + '/' + size + 'x' + size + '.png?' + params
  const response = await fetch(url, { signal })
  if (!response.ok || !response.headers.get('content-type')?.includes('image/png')) throw Error('Scene unavailable')
  const raster = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' })
  try {
    if (raster.width !== size || raster.height !== size) throw Error('Unexpected scene grid')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d', {willReadFrequently:true})!
    ctx.drawImage(raster, 0, 0)
    return { canvas, ctx, pixels:ctx.getImageData(0, 0, size, size) }
  } finally { raster.close() }
}

const usableClass = (code: number) => code === 4 || code === 5 || code === 6

// Grey must be opaque so holes do not show an orthophoto from a different year.
export function maskPhoto(mask: Uint8ClampedArray, rgb: Uint8ClampedArray) {
  if (!mask.length || mask.length !== rgb.length || mask.length % 4) throw Error('Incompatible scene grids')
  let usable = 0
  for (let i = 0; i < rgb.length; i += 4) {
    if (rgb[i + 3] === 255 && mask[i + 3] === 255 && usableClass(mask[i])) {
      usable++
    } else {
      rgb[i] = 56
      rgb[i + 1] = 59
      rgb[i + 2] = 62
      rgb[i + 3] = 255
    }
  }
  return usable * 4 / rgb.length
}

// The frame extends to at most 1 / 1.36 of the crop. The outer 10% is
// display padding only, always outside the target, even on a small fire.
export function fadeMargin(size: number, pixels: Uint8ClampedArray) {
  const width = Math.floor(size * 0.1)
  if (!width) return
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.min(x, y, size - 1 - x, size - 1 - y)
      if (d >= width) continue
      const t = d / width
      pixels[(y * size + x) * 4 + 3] = Math.round(255 * t * t * (3 - 2 * t))
    }
  }
}

export async function fetchPhoto(entry: Entry, frame: Box, side: Side, signal: AbortSignal): Promise<Photo | null> {
  const area = crop(frame)
  if (!area) return null
  const {box, size} = area
  const candidates = await sentinelCandidates({
    lon: entry.lon, lat: entry.lat, start: entry.start.slice(0,10), end: (entry.end || entry.start).slice(0,10),
  }, side, signal)
  let failed = false
  for (const scene of candidates) {
    signal.throwIfAborted()
    try {
      const mask = (await raster(scene, box, size, 'SCL', signal)).pixels.data
      let clear = 0
      for (let i = 0; i < mask.length; i += 4) if (mask[i + 3] && usableClass(mask[i])) clear++
      if (clear < 0.8 * size * size) continue
      const { canvas, ctx, pixels } = await raster(scene, box, size, 'visual', signal)
      const usable = maskPhoto(mask, pixels.data)
      if (usable < 0.8) continue
      fadeMargin(size, pixels.data)
      ctx.putImageData(pixels, 0, 0)
      return { side, scene, canvas, box, usable }
    } catch {
      signal.throwIfAborted()
      failed = true
    }
  }
  if (failed) throw Error('Image service did not return a valid pair')
  return null
}
