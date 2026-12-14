import type { Box, Point } from '../../atlas/data'
import type { CaseToolsProps } from '../../contracts/atlasV2'

export type Grid = { box: Box; width: number; height: number; values: Int16Array | Float32Array; source?: string; zoom?: number }
export const rad = Math.PI / 180
export function distance(a: Point, b: Point) {
  const h =
    Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2
  return 12742017.6 * Math.asin(Math.sqrt(Math.min(1, h)))
}

export function gridSpacing({box:[w,s,e,n],width,height}: Grid) {
  const mid = (s+n)/2
  return Math.max(distance([w,mid],[w+(e-w)/(width-1),mid]),distance([w,n],[w,n-(n-s)/(height-1)]))
}
export function gridLabel(g: Grid) {
  return (g.source ?? 'AWS Terrain Tiles') + (g.zoom != null ? ' z'+g.zoom : '') + ' · ≈ ' + Number(gridSpacing(g).toPrecision(2)) + ' m'
}
export function contourStep(g:Grid) {
  const [min,max]=limits(g)
  return max-min<80?10:max-min<240?25:100
}
export function limits(g: Grid) {
  let min=Infinity,max=-Infinity
  for(const z of g.values){min=Math.min(min,z);max=Math.max(max,z)}
  return [min,max]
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
  lon += 360 * Math.round(((w+e)/2-lon)/360)
  if (lon < w || lon > e || lat < s || lat > n) return null
  const x = ((lon - w) / (e - w)) * (width - 1),
    y = ((n - lat) / (n - s)) * (height - 1)
  const i = Math.min(width - 2, Math.floor(x)),
    j = Math.min(height - 2, Math.floor(y))
  const k = j * width + i,
    u = x - i,
    v = y - j
  const value = (1 - v) * ((1 - u) * values[k] + u * values[k + 1]) + v * ((1 - u) * values[k + width] + u * values[k + width + 1])
  return Number.isFinite(value)?value:null
}

export const themes = ['height', 'slope', 'aspect', 'contours','shade'] as const
export type Theme = (typeof themes)[number]
export const ramps = {
  height: ['#184c53', '#699977', '#ead687', '#a05d37', '#fff7ed'],
  slope: ['#c9ede5', '#72b5a8', '#f9c367', '#e26932', '#952b50'],
  aspect: ['#4a84ef', '#efb241', '#da593c', '#5baf80'],
  contours: ['#fffbcd'],
  shade: ['#62605b'],
}
function color(theme: Theme, index: number) {
  const rgb = parseInt(ramps[theme][index].slice(1), 16)
  return [rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255]
}

// Diffuse relief with a fixed light in the north-west, 45° above the horizon.
// Surface normal in east, south, up coordinates is (-east, -south, 1).
export function reliefLight(east:number,south:number){
  const cosine=(.5*(east+south)+Math.SQRT1_2)/Math.hypot(east,south,1)
  return Math.round(255*Math.max(0,Math.min(1,cosine)))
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
  const [low,high]=limits(grid), interval = contourStep(grid)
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
      if (theme==='shade'){
        const grey=reliefLight(east,south)
        img.data.set([grey,grey,grey,255],4*(y*cols+x))
        continue
      }
      let bin = 0
      if (theme === 'height') bin = Math.min(4, Math.floor((5 * ((a + b + c + d) / 4 - low)) / Math.max(1, high - low)))
      if (theme === 'slope') bin = angle < 5 ? 0 : angle < 15 ? 1 : angle < 25 ? 2 : angle < 35 ? 3 : 4
      if (theme === 'aspect') {
        if (angle < 1) continue
        bin = Math.floor(((405 + Math.atan2(-east, south) / rad) % 360) / 90)
      }
      if (theme === 'contours' && Math.floor(Math.min(a, b, c, d) / interval) === Math.floor(Math.max(a, b, c, d) / interval)) continue
      img.data.set(colors[bin], 4 * (y * cols + x))
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}
