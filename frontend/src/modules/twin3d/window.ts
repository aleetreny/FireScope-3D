import type { Box } from '../../atlas/data'
import { rad, type Grid } from './terrain.ts'

// One acquisition level and one provider per calculation. Sample pixel centres
// in the original Web Mercator tiles and interpolate heights, never RGB bytes.
const col = (x: number) => (180 + x) / 360
const row = (lat: number) => (1 - Math.asinh(Math.tan(lat * rad)) / Math.PI) / 2
export function studyWindow(frame: Box): Box {
  const [w, s, e, n] = frame
  const y = (n + s) / 2, x = (w + e) / 2
  if (!frame.every(Number.isFinite) || e < w || n < s || Math.abs(y) > 85 || e - w > 25 || n - s > 15)
    throw Error('Outside the local projection')
  const c = Math.cos(y * rad)
  const half = Math.max(0.006, (e - w) * c, n - s)
  return [x - half / c, Math.max(-85.05, y - half), x + half / c, Math.min(85.05, y + half)]
}
export function tilePlan(box: Box, size: number, maxZoom: number) {
  const [w, s, e, n] = box
  const dx = col(e) - col(w), dy = row(s) - row(n)
  const zoom = Math.max(0, Math.min(maxZoom, Math.floor(Math.log2(700 / size / Math.max(dx, dy)))))
  const scale = size * 2 ** zoom
  const x0 = Math.floor(col(w) * scale - .5), y0 = Math.floor(row(n) * scale - .5)
  const x1 = Math.ceil(col(e) * scale - .5), y1 = Math.ceil(row(s) * scale - .5)
  const tiles: [number,number][] = []
  for(let y = Math.floor(y0/size); y <= Math.floor(y1/size); y++)
    for(let x = Math.floor(x0/size); x <= Math.floor(x1/size); x++) tiles.push([x,y])
  return { box, size, zoom, scale, tiles,
    width: Math.max(2, Math.floor(dx*scale)+1), height: Math.max(2, Math.floor(dy*scale)+1) }
}

export async function reconstruct(plan: ReturnType<typeof tilePlan>, source: string,
  read: (x: number, y: number, z: number) => Promise<Uint8ClampedArray>): Promise<Grid> {
  const { box, size, zoom, scale, width, height, tiles } = plan
  const [w,s,e,n] = box
  const data = new Map<number, Uint8ClampedArray>()
  const tileCount = 2 ** zoom
  const key = (x:number,y:number) => y*(tileCount + 4)+x
  await Promise.all(tiles.map(async ([x,y]) => {
    const image = await read((x + tileCount) % tileCount,y,zoom)
    if (image.length !== 4*size*size) throw Error('Invalid tile dimensions')
    data.set(key(x,y),image)
  }))
  const value = (x:number,y:number) => {
    const tx=Math.floor(x/size), ty=Math.floor(y/size)
    const a = data.get(key(tx,ty))!
    const i = ((y-ty*size)*size + (x-tx*size))*4
    if(a[i+3]!==255) throw Error('Incomplete terrain')
    const z = 256*a[i]+a[i+1]+a[i+2]/256-32768
    if (z < -12000 || z > 9000) throw Error('Invalid terrain')
    return z
  }
  const values = new Float32Array(width*height)
  for(let j=0;j<height;j++){
    const y = row(n - (n-s)*j/(height-1))*scale-.5
    const a = Math.floor(y), b = Math.ceil(y), v = y-a
    for(let i=0;i<width;i++){
      const x = col(w + (e-w)*i/(width-1))*scale-.5
      const l = Math.floor(x), r = Math.ceil(x), u = x-l
      values[j*width+i] = (1-v)*((1-u)*value(l,a)+u*value(r,a)) + v*((1-u)*value(l,b)+u*value(r,b))
    }
  }
  return {box,width,height,values,source,zoom}
}
