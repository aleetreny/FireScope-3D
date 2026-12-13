import type { Box, Point } from '../data'
import { type RasterInfo, readRaster } from '../evidence'

// Only a visualization of the two displayed outlines. Areas come from the
// original unsimplified polygons. Mercator y keeps the raster on the map grid.
const project = (lat: number) => Math.asinh(Math.tan(lat * Math.PI / 180)) * 180 / Math.PI
const invert = (y: number) => Math.atan(Math.sinh(y * Math.PI / 180)) * 180 / Math.PI
export type Surface = { canvas: HTMLCanvasElement; box: Box }

function ramp(value: number) {
  // Diverging blue / pale / burnt orange. Clamp the colours, never the stored values.
  const neutral = [245, 239, 206]
  const target = value < 0 ? [54, 149, 211] : [222, 66, 26]
  const weight = Math.min(1, Math.abs(value) / 0.6)
  return neutral.map((c,i) => Math.round(c + weight * (target[i] - c)))
}
const palette = Array.from({length: 121}, (_,i) => ramp((i - 60) * 0.01))
export const ZONES = ['#f39b41', '#56c7e8', '#ffeb9c']

export function paintFootprints(world: Point[][], regional: Point[][], optical?: { raster: Uint8Array; info: RasterInfo }): Surface {
  let w = Infinity, e = -Infinity, s = Infinity, n = -Infinity
  for (const r of [...world, ...regional]) for (const [x,y] of r) {
    w = Math.min(w,x)
    e = Math.max(e,x)
    n = Math.max(n,y)
    s = Math.min(s,y)
  }
  if (!(e > w && n > s && e - w < 180 && n < 85 && s > -85)) throw Error('Unsupported footprint')
  const top = project(n), bottom = project(s)
  const scale = 1536 / Math.max(e - w, top - bottom)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil((e-w)*scale))
  canvas.height = Math.max(1, Math.ceil((top-bottom)*scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const {width, height} = canvas
  const masks = (rings: Point[][], color: string) => {
    ctx.fillStyle = color
    ctx.beginPath()
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const x = (ring[i][0]-w) / (e-w)*width
        const y = (top-project(ring[i][1])) / (top-bottom)*height
        if (i) ctx.lineTo(x,y)
        else ctx.moveTo(x,y)
      }
      ctx.closePath()
    }
    ctx.fill('evenodd')
  }
  masks(world,'red')
  ctx.globalCompositeOperation='lighter'
  masks(regional,'lime')
  const pixels = ctx.getImageData(0,0,width,height)
  const data = pixels.data
  const colours = ZONES.map(hex => [1,3,5].map(k=>parseInt(hex.slice(k,k+2),16)))
  const rows = new Int32Array(height), columns = new Int32Array(width)
  if (optical) {
    const { box:[a,b,c,d], width:nx, height:ny } = optical.info
    for (let y=0; y<height; y++) {
      const lat = invert(top-(y+0.5)*(top-bottom)/height)
      rows[y] = Math.floor((d-lat)*ny/(d-b))
    }
    for (let x=0; x<width; x++) columns[x] = Math.floor((w+(x+0.5)*(e-w)/width-a)*nx/(c-a))
  }
  for (let y=0, i=0; y<height; y++) for (let x=0; x<width; x++, i+=4) {
    if (!data[i+3]) continue
    const zone = data[i] && data[i+1] ? 2 : data[i] ? 0 : 1
    let color = colours[zone]
    if (optical) {
      const {width:nx,height:ny} = optical.info
      const row=rows[y], col=columns[x]
      const raw = row<0 || col<0 || col>=nx || row>=ny ? 255 : optical.raster[row*nx+col]
      if (raw>120) { data[i+3]=0; continue }
      color = palette[raw]
    }
    data[i]=color[0]
    data[i+1]=color[1]
    data[i+2]=color[2]
  }
  ctx.putImageData(pixels,0,0)
  return { canvas, box:[w,s,e,n] }
}

export async function paintContrast(world: Point[][], regional: Point[][], info: RasterInfo, signal: AbortSignal) {
  if (info?.status!=='measured') throw Error('Missing spectral pair')
  const raster=await readRaster(info)
  signal.throwIfAborted()
  const [width,height] = info.display ?? [info.width,info.height]
  return paintFootprints(world,regional,{raster,info:{...info,width,height}})
}
