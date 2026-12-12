// Browser-side preparation of the lab rasters before they are draped on the terrain:
// soft edges for the dated scenes, palettes for the categorical and spectral layers, summits from the DEM.
import type { Box } from '../data'

async function load(url: string, signal?: AbortSignal) {
  const r = await fetch(url, { signal })
  if (!r.ok) throw new Error('HTTP ' + r.status)
  const blob = await r.blob()
  return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
}
function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d', { willReadFrequently: true })!] as const
}
const toUrl = (c: HTMLCanvasElement) =>
  new Promise<string>((resolve, reject) => c.toBlob((b) => (b ? resolve(URL.createObjectURL(b)) : reject(new Error('encode'))), 'image/png'))

/** A scene whose border fades out over `edge` of its size, so it melts into the global mosaic around it. */
export async function feather(url: string, signal?: AbortSignal, edge = 0.045) {
  const img = await load(url, signal)
  const w = img.width,
    h = img.height
  const [c, g] = canvas(w, h)
  g.drawImage(img, 0, 0)
  img.close()
  const d = g.getImageData(0, 0, w, h)
  const ew = Math.max(2, w * edge),
    eh = Math.max(2, h * edge)
  const ramp = (v: number) => {
    const t = Math.min(1, v)
    return t * t * (3 - 2 * t)
  }
  for (let y = 0; y < h; y++) {
    const fy = ramp(Math.min(y, h - 1 - y) / eh)
    for (let x = 0; x < w; x++) {
      const f = fy * ramp(Math.min(x, w - 1 - x) / ew)
      if (f < 1) d.data[(y * w + x) * 4 + 3] = Math.round(255 * f)
    }
  }
  g.putImageData(d, 0, 0)
  return toUrl(c)
}

/** ESA WorldCover 2021 classes and their official colours. */
export const COVER: Record<number, [string, string]> = {
  10: ['Trees', '#006400'],
  20: ['Shrubland', '#ffbb22'],
  30: ['Grassland', '#ffff4c'],
  40: ['Cropland', '#f096ff'],
  50: ['Built-up', '#fa0000'],
  60: ['Bare or sparse', '#b4b4b4'],
  70: ['Snow and ice', '#f0f0f0'],
  80: ['Water', '#0064c8'],
  90: ['Herbaceous wetland', '#0096a0'],
  95: ['Mangroves', '#00cf75'],
  100: ['Moss and lichen', '#fae6a0'],
}
export const coverColor = (name: string) => Object.values(COVER).find(([n]) => n === name)?.[1] ?? '#9a9184'

/** Spectral change ramp for dNBR values (unitless), shown from 0.1 upwards. */
export const DNBR: [number, string][] = [
  [0.1, '#fbe6a2'],
  [0.27, '#f3a65e'],
  [0.44, '#d8574a'],
  [0.66, '#9c2a6c'],
  [1.0, '#3d0b4f'],
]
const hex = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16))
function rampAt(v: number) {
  if (v <= DNBR[0][0]) return hex(DNBR[0][1])
  for (let i = 1; i < DNBR.length; i++)
    if (v <= DNBR[i][0]) {
      const [a, ca] = DNBR[i - 1],
        [b, cb] = DNBR[i]
      const k = (v - a) / (b - a),
        x = hex(ca),
        y = hex(cb)
      return x.map((c, j) => Math.round(c + (y[j] - c) * k))
    }
  return hex(DNBR[DNBR.length - 1][1])
}

/** Land cover codes or dNBR bytes to a transparent colour image. */
export async function colorize(url: string, kind: 'land' | 'dnbr', signal?: AbortSignal) {
  const img = await load(url, signal)
  const w = img.width,
    h = img.height
  const [c, g] = canvas(w, h)
  g.drawImage(img, 0, 0)
  img.close()
  const d = g.getImageData(0, 0, w, h)
  const px = d.data
  const lut = new Uint8ClampedArray(256 * 4)
  for (let v = 0; v < 256; v++) {
    let rgba = [0, 0, 0, 0]
    if (kind === 'land') {
      const cls = COVER[v]
      if (cls) rgba = [...hex(cls[1]), 255]
    } else if (v > 0) {
      const x = (v - 128) / 63.5
      if (x >= 0.1) rgba = [...rampAt(x), Math.round(170 + 85 * Math.min(1, (x - 0.1) / 0.4))]
    }
    lut.set(rgba, v * 4)
  }
  for (let i = 0; i < px.length; i += 4) {
    const v = px[i] * 4
    px[i] = lut[v]
    px[i + 1] = lut[v + 1]
    px[i + 2] = lut[v + 2]
    px[i + 3] = lut[v + 3]
  }
  g.putImageData(d, 0, 0)
  return toUrl(c)
}

export interface Summit {
  lon: number
  lat: number
  m: number
}
/** The highest distinct summits of a Terrarium DEM covering `box`. */
export async function summits(url: string, box: Box, signal?: AbortSignal, count = 3): Promise<Summit[]> {
  const img = await load(url, signal)
  const w = img.width,
    h = img.height
  const [, g] = canvas(w, h)
  g.drawImage(img, 0, 0)
  img.close()
  const px = g.getImageData(0, 0, w, h).data
  const z = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) z[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768
  let lo = Infinity,
    hi = -Infinity
  for (const v of z) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  if (!(hi - lo > 150)) return []
  const r = Math.max(6, Math.round(Math.min(w, h) / 9))
  const found: { x: number; y: number; m: number }[] = []
  const margin = Math.round(Math.min(w, h) * 0.06)
  for (let y = margin; y < h - margin; y += 2)
    for (let x = margin; x < w - margin; x += 2) {
      const v = z[y * w + x]
      if (v < lo + (hi - lo) * 0.55) continue
      let top = true
      for (let dy = -r; dy <= r && top; dy += 2)
        for (let dx = -r; dx <= r; dx += 2) {
          const yy = y + dy,
            xx = x + dx
          if (yy < 0 || xx < 0 || yy >= h || xx >= w) continue
          if (z[yy * w + xx] > v) {
            top = false
            break
          }
        }
      if (top) found.push({ x, y, m: v })
    }
  found.sort((a, b) => b.m - a.m)
  const keep: typeof found = []
  for (const f of found) {
    if (keep.some((k) => Math.hypot(k.x - f.x, k.y - f.y) < Math.min(w, h) / 4)) continue
    keep.push(f)
    if (keep.length >= count) break
  }
  const [W, S, E, N] = box
  return keep.map((k) => ({ lon: W + ((k.x + 0.5) / w) * (E - W), lat: N - ((k.y + 0.5) / h) * (N - S), m: Math.round(k.m) }))
}
