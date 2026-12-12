import type { Box, Point } from '../../atlas/data'
import type { CaseToolsProps } from '../../contracts/atlasV2'

export type Grid = { box: Box; width: number; height: number; values: Int16Array }
export const rad = Math.PI / 180
export function distance(a: Point, b: Point) {
  const h =
    Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2
  return 12742017.6 * Math.asin(Math.sqrt(Math.min(1, h)))
}

export function terrainPath({ entry, context }: CaseToolsProps) {
  if (!context?.terrain) return
  if (entry.collection === 'gofer') return 'atlas/lab/gofer/' + entry.id + '/height.png'
  if (entry.features?.terrain) return 'atlas/context/' + entry.id + '.png'
}

export async function loadGrid(url: string, box: Box, signal: AbortSignal): Promise<Grid> {
  const res = await fetch(url, { signal })
  if (!res.ok) throw Error('DEM')
  const img = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  const { width, height } = img
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const g = canvas.getContext('2d')!
  try {
    g.drawImage(img, 0, 0)
  } finally {
    img.close()
  }
  const pixels = g.getImageData(0, 0, width, height).data
  const values = new Int16Array(width * height)
  for (let i = 0; i < values.length; i++) {
    if (pixels[i * 4 + 3] !== 255) throw Error('Incomplete grid')
    values[i] = pixels[i * 4] * 256 + pixels[i * 4 + 1] - 32768
  }
  if (width < 2 || height < 2 || box[0] >= box[2] || box[1] >= box[3]) throw Error('Extent')
  return { box, width, height, values }
}

// Vertices are registered at the bounding box ends (pipeline/lab/gis.py).
export function elevation({ box: [w, s, e, n], width, height, values }: Grid, [lon, lat]: Point) {
  if (lon < w || lon > e || lat < s || lat > n) return null
  const x = ((lon - w) / (e - w)) * (width - 1),
    y = ((n - lat) / (n - s)) * (height - 1)
  const i = Math.min(width - 2, Math.floor(x)),
    j = Math.min(height - 2, Math.floor(y))
  const k = j * width + i,
    u = x - i,
    v = y - j
  return (1 - v) * ((1 - u) * values[k] + u * values[k + 1]) + v * ((1 - u) * values[k + width] + u * values[k + width + 1])
}

export const themes = ['height', 'slope', 'aspect', 'contours'] as const
export type Theme = (typeof themes)[number]
export const ramps = {
  height: ['#184c53', '#699977', '#ead687', '#a05d37', '#fff7ed'],
  slope: ['#c9ede5', '#72b5a8', '#f9c367', '#e26932', '#952b50'],
  aspect: ['#4a84ef', '#efb241', '#da593c', '#5baf80'],
  contours: ['#fffbcd'],
}
function color(theme: Theme, index: number) {
  const rgb = parseInt(ramps[theme][index].slice(1), 16)
  return [rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255]
}

export function terrainCanvas(grid: Grid, theme: Theme) {
  const {
    box: [w, s, e, n],
    width,
    height,
    values: z,
  } = grid
  const canvas = document.createElement('canvas')
  // One area pixel per cell, using all four bounding vertices.
  const cols = (canvas.width = width - 1),
    rows = (canvas.height = height - 1)
  const ctx = canvas.getContext('2d')!,
    img = ctx.createImageData(cols, rows)
  const dy = distance([w, n], [w, n - (n - s) / rows])
  const low = z.reduce((a, b) => Math.min(a, b)),
    high = z.reduce((a, b) => Math.max(a, b))
  const colors = ramps[theme].map((_, i) => color(theme, i))
  for (let y = 0; y < rows; y++) {
    const lat = n - ((n - s) * (y + 0.5)) / rows
    const dx = distance([w, lat], [w + (e - w) / cols, lat])
    for (let x = 0; x < cols; x++) {
      const k = y * width + x,
        a = z[k],
        b = z[k + 1],
        c = z[k + width],
        d = z[k + width + 1]
      const east = (b + d - a - c) / (2 * dx),
        south = (c + d - a - b) / (2 * dy)
      const angle = Math.atan(Math.hypot(east, south)) / rad
      let bin = 0
      if (theme === 'height') bin = Math.min(4, Math.floor((5 * ((a + b + c + d) / 4 - low)) / Math.max(1, high - low)))
      if (theme === 'slope') bin = angle < 5 ? 0 : angle < 15 ? 1 : angle < 25 ? 2 : angle < 35 ? 3 : 4
      if (theme === 'aspect') {
        if (angle < 1) continue
        bin = Math.floor(((405 + Math.atan2(-east, south) / rad) % 360) / 90)
      }
      if (theme === 'contours' && Math.floor(Math.min(a, b, c, d) / 100) === Math.floor(Math.max(a, b, c, d) / 100)) continue
      img.data.set(colors[bin], 4 * (y * cols + x))
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}
