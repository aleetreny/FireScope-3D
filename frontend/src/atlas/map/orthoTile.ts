// Provider URL parsing, structural validation and HTTP 200 empty-tile inspection
// for regional orthophotos and the global satellite mosaic.
import type { Box } from '../data'
import {
  FRANCE_METRO_FOOTPRINT,
  MADEIRA_FOOTPRINT,
  PORTUGAL_CONTINENT_FOOTPRINT,
  SPAIN_FOOTPRINT,
  US_FOOTPRINT,
  tileCoreInsideFootprint,
  type OrthoFootprint,
} from './orthoFootprints.ts'

export const MADEIRA_WMS_HOST = 'irig-sig.madeira.gov.pt'

export function madeiraOrtho(size: number): string {
  return (
    'https://irig-sig.madeira.gov.pt/ows/pg/qwc_config/DIR_orto_mosaico' +
    '?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=Ortos&STYLES=&CRS=EPSG:3857' +
    '&BBOX={bbox-epsg-3857}&FORMAT=image/png&TRANSPARENT=TRUE' +
    '&WIDTH=' + size + '&HEIGHT=' + size
  )
}

/** Max byte length where a compressed PNG/JPEG/WebP could still be a blank or uniform placeholder. */
export const INSPECT_MAX_BYTES = 32768

const MERCATOR_EDGE = 20037508.342789244

export type TilePixelClass =
  | 'content'
  | 'transparent'
  | 'blank-white'
  | 'blank-black'
  | 'blank-gray'
  | 'uniform-fill'

export interface TileCoords {
  z: number
  x: number
  y: number
  box: Box
}

export type TileEvaluation =
  | { ok: true; kind: 'content' | 'transparent' }
  | {
      ok: false
      reason:
        | 'empty-body'
        | 'corrupt-image'
        | 'blank-white'
        | 'blank-black'
        | 'blank-gray'
        | 'transparent-in-coverage'
      retryable: boolean
    }

function mercatorToLon(x: number): number {
  return (x / MERCATOR_EDGE) * 180
}

function mercatorToLat(y: number): number {
  return (Math.atan(Math.sinh((y / MERCATOR_EDGE) * Math.PI)) * 180) / Math.PI
}

export function tileBoxFromZXY(z: number, x: number, y: number): Box {
  const n = 2 ** z
  const w = (x / n) * 360 - 180
  const e = ((x + 1) / n) * 360 - 180
  const north = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI
  const south = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI
  return [w, south, e, north]
}

/** Parse canonical Web Mercator tile coordinates and WGS84 box from a WMS, WMTS or XYZ tile URL. */
export function tileCoordsFromUrl(url: string): TileCoords | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const params = parsed.searchParams
  // Case-insensitive param lookup for OGC WMS/WMTS.
  const get = (name: string) => {
    for (const [k, v] of params) if (k.toUpperCase() === name) return v
    return null
  }
  const bbox = get('BBOX')
  if (bbox) {
    const parts = bbox.split(',').map(Number)
    if (parts.length !== 4 || parts.some((v) => !Number.isFinite(v))) return null
    const [minx, miny, maxx, maxy] = parts
    const span = maxx - minx
    if (span <= 0 || maxy <= miny) return null
    const z = Math.max(0, Math.round(Math.log2((MERCATOR_EDGE * 2) / span)))
    const x = Math.round((minx + MERCATOR_EDGE) / span)
    const y = Math.round((MERCATOR_EDGE - maxy) / span)
    const box: Box = [mercatorToLon(minx), mercatorToLat(miny), mercatorToLon(maxx), mercatorToLat(maxy)]
    return { z, x, y, box }
  }
  const matrix = get('TILEMATRIX')
  const col = get('TILECOL')
  const row = get('TILEROW')
  if (matrix != null && col != null && row != null) {
    const z = Number(matrix.includes(':') ? matrix.split(':').at(-1) : matrix)
    const x = Number(col)
    const y = Number(row)
    if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y)) return null
    return { z, x, y, box: tileBoxFromZXY(z, x, y) }
  }
  // ArcGIS MapServer or EOX WMTS REST: .../{z}/{y}/{x}[.ext]
  const zyx = /\/(\d+)\/(\d+)\/(\d+)(?:\.[a-z0-9]+)?$/i.exec(parsed.pathname)
  if (zyx) {
    const z = Number(zyx[1])
    const y = Number(zyx[2])
    const x = Number(zyx[3])
    return { z, x, y, box: tileBoxFromZXY(z, x, y) }
  }
  return null
}

function sourceVariant(url: string): string {
  try {
    const parsed = new URL(url)
    const width = /(?:\?|&)WIDTH=(\d+)/i.exec(parsed.search)?.[1] ?? ''
    const layers = /(?:\?|&)(?:LAYERS|LAYER)=([^&]+)/i.exec(parsed.search)?.[1] ?? ''
    return `${parsed.hostname}|${layers}|${width}`
  } catch {
    return ''
  }
}

/** Deterministic key matching a fetched tile URL to a MapLibre canonical tile. */
export function tileKeyFromUrl(url: string): string | null {
  const coords = tileCoordsFromUrl(url)
  if (!coords) return null
  return `${sourceVariant(url)}|${coords.z}/${coords.x}/${coords.y}`
}

/** Deterministic key built from a raster source's tile template and canonical tile ID. */
export function tileKeyFromCanonical(template: string, z: number, x: number, y: number): string {
  return `${sourceVariant(template)}|${z}/${x}/${y}`
}

/** Footprint associated with a tile host, or null for global satellite imagery. */
export function providerFootprintForUrl(url: string): OrthoFootprint | null {
  try {
    const host = new URL(url).hostname
    if (host === MADEIRA_WMS_HOST) return MADEIRA_FOOTPRINT
    if (host === 'cartografia.dgterritorio.gov.pt') return PORTUGAL_CONTINENT_FOOTPRINT
    if (host === 'www.ign.es') return SPAIN_FOOTPRINT
    if (host === 'data.geopf.fr') return FRANCE_METRO_FOOTPRINT
    if (host === 'basemap.nationalmap.gov') return US_FOOTPRINT
    return null
  } catch {
    return null
  }
}

/** Fast structural verification (magic bytes + EOF markers) for PNG, JPEG and WebP. */
export function isValidImageStructure(bytes: Uint8Array, contentType: string): boolean {
  if (bytes.byteLength < 12) return false
  const ct = contentType.toLowerCase()
  const isPng =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8
  const isWebp =
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50

  if (ct.includes('png')) {
    if (!isPng) return false
    // Ensure the PNG ends cleanly with an IEND chunk (rejects truncated HTTP 200 responses).
    const start = Math.max(8, bytes.byteLength - 24)
    for (let i = start; i <= bytes.byteLength - 8; i++) {
      if (bytes[i] === 0x49 && bytes[i + 1] === 0x45 && bytes[i + 2] === 0x4e && bytes[i + 3] === 0x44) {
        return true
      }
    }
    return false
  }
  if (ct.includes('jpeg') || ct.includes('jpg')) {
    if (!isJpeg) return false
    // Ensure JPEG EOI marker (FF D9) is present near the end.
    const start = Math.max(2, bytes.byteLength - 64)
    for (let i = bytes.byteLength - 2; i >= start; i--) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) return true
    }
    return false
  }
  if (ct.includes('webp')) {
    if (!isWebp) return false
    const riffSize =
      (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0
    return bytes.byteLength >= riffSize + 8
  }
  return isPng || isJpeg || isWebp
}

/**
 * Classify decoded RGBA pixels of a tile.
 * Distinguishes 100% transparent, solid white/black/neutral-gray placeholders,
 * flat chromatic fills, and real photographic content.
 */
export function classifyTilePixels(pixels: Uint8ClampedArray): TilePixelClass {
  let opaque = 0
  let minR = 255, maxR = 0
  let minG = 255, maxG = 0
  let minB = 255, maxB = 0
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue
    opaque++
    const r = pixels[i]
    const g = pixels[i + 1]
    const b = pixels[i + 2]
    if (r < minR) minR = r
    if (r > maxR) maxR = r
    if (g < minG) minG = g
    if (g > maxG) maxG = g
    if (b < minB) minB = b
    if (b > maxB) maxB = b
    if (maxR-minR>2 || maxG-minG>2 || maxB-minB>2) return 'content'
  }
  if (opaque === 0) return 'transparent'
  const span = Math.max(maxR - minR, maxG - minG, maxB - minB)
  if (span <= 2) {
    if (minR >= 252 && minG >= 252 && minB >= 252) return 'blank-white'
    if (maxR <= 2 && maxG <= 2 && maxB <= 2) return 'blank-black'
    if (span === 0) {
      const chroma = Math.max(maxR, maxG, maxB) - Math.min(minR, minG, minB)
      return chroma <= 2 ? 'blank-gray' : 'uniform-fill'
    }
  }
  return 'content'
}

// Read a small interior patch first. A contrast above two already proves
// non-uniformity. For apparent blanks we always examine the full image,
// including edge pixels, before deciding to hide a coastal tile.
function imageClass(bitmap: ImageBitmap): TilePixelClass {
  const {width,height}=bitmap
  if (!width || !height) throw Error('Invalid image dimensions')
  const canvas=typeof OffscreenCanvas==='function' ? new OffscreenCanvas(width,height) :
    typeof document==='undefined' ? null : Object.assign(document.createElement('canvas'),{width,height})
  const ctx=canvas?.getContext('2d',{willReadFrequently:true})
  if(!ctx)return 'content'
  ctx.drawImage(bitmap,0,0)
  if(width>32 && height>32){
    const probe=ctx.getImageData((width>>1)-8,(height>>1)-8,16,16).data
    if(hasContrast(probe))return 'content'
  }
  return classifyTilePixels(ctx.getImageData(0,0,width,height).data)
}

// Almost uniform white must still be rejected, even if the patch is cream.
function hasContrast(pixels:Uint8ClampedArray) {
  let first=-1
  for(let i=0;i<pixels.length;i+=4){
    if(!pixels[i+3])continue
    if(first<0)first=i
    for(let j=0;j<3;j++)if(Math.abs(pixels[i+j]-pixels[first+j])>2)return true
  }
  return false
}

/**
 * Validate an HTTP 200 imagery response against structural corruption, empty/blank
 * placeholders, and real geographic footprint rules.
 */
export async function evaluatePhotoTile(
  url: string,
  data: ArrayBuffer,
  contentType: string,
  opts?: { forceDecode?: boolean; take?: (image:ImageBitmap)=>void },
): Promise<TileEvaluation> {
  if (!data.byteLength) return { ok: false, reason: 'empty-body', retryable: true }
  const bytes = new Uint8Array(data)
  if (!isValidImageStructure(bytes, contentType)) {
    return { ok: false, reason: 'corrupt-image', retryable: true }
  }
  if (!opts?.forceDecode && data.byteLength > INSPECT_MAX_BYTES) {
    return { ok: true, kind: 'content' }
  }
  if(typeof createImageBitmap!=='function')return {ok:true,kind:'content'}
  let image:ImageBitmap|undefined
  try {
    image=await createImageBitmap(new Blob([data],{type:contentType}),{colorSpaceConversion:'none'})
    const verdict=classifyForLocation(url,imageClass(image))
    if (verdict.ok && opts?.take){
      opts.take(image)
      image=undefined
    }
    return verdict
  } catch {
    return { ok: false, reason: 'corrupt-image', retryable: true }
  } finally {
    image?.close()
  }
}

function classifyForLocation(url:string,kind:TilePixelClass):TileEvaluation {
  if (kind === 'content' || kind === 'uniform-fill') return { ok: true, kind: 'content' }

  const footprint = providerFootprintForUrl(url)
  const isOrtho = footprint !== null
  if (kind === 'blank-black') return { ok: false, reason: 'blank-black', retryable: false }
  if (kind === 'blank-white') {
    // EOX legitimately serves bright uniform snow tiles (e.g. Greenland); Chukotka gaps are handled in mosaic.ts.
    return isOrtho ? { ok: false, reason: 'blank-white', retryable: false } : { ok: true, kind: 'content' }
  }
  if (kind === 'blank-gray') {
    return isOrtho ? { ok: false, reason: 'blank-gray', retryable: false } : { ok: true, kind: 'content' }
  }

  // kind === 'transparent'
  if (!footprint) {
    // Satellite mosaic should never be 100% transparent.
    return { ok: false, reason: 'transparent-in-coverage', retryable: false }
  }
  const coords = tileCoordsFromUrl(url)
  if (coords && tileCoreInsideFootprint(coords.box, footprint)) {
    return { ok: false, reason: 'transparent-in-coverage', retryable: false }
  }
  return { ok: true, kind: 'transparent' }
}
