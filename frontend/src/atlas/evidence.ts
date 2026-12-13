// Per-record availability, independent of which visual layers the user has turned on.
import edition from './evidence-index.json'
import { unzip } from './data'

export const DATED = 1, HEAT = 2, IMAGES = 4, HOURLY = 8, LINKED = 16, PRIORITY = 32, OPTICAL = 64
export const REPORT = 128, RECURRENT = 256, REVISIT = 512
export const COMPOSITE = 1024, COVERED = 2048, UNRESOLVED = 4096
export const modes = { dated: DATED, hourly: HOURLY, linked: LINKED, shortlist: PRIORITY, landsat: OPTICAL, reports: REPORT, repeat: RECURRENT, revisit: REVISIT, composite: COMPOSITE, covered: COVERED, gaps: UNRESOLVED }
export const regionalModes = LINKED | PRIORITY | OPTICAL | REPORT | RECURRENT | REVISIT | COMPOSITE | COVERED | UNRESOLVED
export const regionalNames = { effis: 'EFFIS', icnf: 'ICNF', au: 'Australia', ca: 'NFDB', mtbs: 'MTBS', nifc: 'NIFC', nbac: 'NBAC' }
export type Region = keyof typeof regionalNames
export function regionalSource(id: string): Region | undefined {
  if (id.startsWith('pt-icnf-')) return 'icnf'
  if (id.startsWith('au-v4-')) return 'au'
  if (id.startsWith('ca-NFDB_poly_')) return 'ca'
  return /^(effis|mtbs|nifc|nbac)-/.exec(id)?.[1] as Region | undefined
}
export function evidenceMask(q: URLSearchParams) {
  let mask = 0
  for (const tag of (q.get('evidence') ?? '').split(',')) {
    if (tag === 'heat') mask |= HEAT
    else if (tag === 'images') mask |= IMAGES
    else if (Object.prototype.hasOwnProperty.call(modes, tag) && !(mask & (DATED | HOURLY | regionalModes))) mask |= modes[tag as keyof typeof modes]
  }
  return mask & REPORT ? REPORT : mask
}
export function evidenceParam(mask: number) {
  return Object.entries({ ...modes, heat: HEAT, images: IMAGES }).filter(([, bit]) => bit & mask).map(([k]) => k).join(',') || undefined
}

async function read(root: string, key: string, hash = (edition.files as Record<string,string>)[key]): Promise<ArrayBuffer> {
  if (!/^[a-z0-9-]+$/.test(key) || !/^[a-f0-9]{64}$/.test(hash)) throw Error('Unknown evidence register')
  const response = await fetch(root + 'evidence/' + key + '-' + hash.slice(0, 16) + '.bin')
  if (!response.ok) throw Error('Evidence HTTP ' + response.status)
  const body = await unzip(await response.arrayBuffer())
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body))
  if (Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== hash) throw Error('Evidence checksum mismatch')
  return body
}

// Reading the small masks never requires downloading a year's cell or detection geometries.
const cache = new Map<string, Promise<Uint8Array>>()
function maskFile(root: string, key: string) {
  let promise = cache.get(key)
  if (!promise) {
    promise = read(root, key).then(buf => {
      if (key === 'regional') return new Uint8Array(buf)
      const count = new DataView(buf).getUint32(0, true)
      const bits = new Uint8Array(buf, 4)
      if (bits.length !== Math.ceil(count / 4)) throw Error('Invalid annual evidence index')
      const flags = new Uint8Array(count)
      for (let i = 0; i < count; i++) {
        const j = count + i
        flags[i] = ((bits[i >> 3] >> (i & 7)) & 1) | (((bits[j >> 3] >> (j & 7)) & 1) << 1)
      }
      return flags
    })
    cache.set(key, promise)
    promise.catch(() => { if (cache.get(key) === promise) cache.delete(key) })
    if (cache.size > 4) cache.delete(cache.keys().next().value!)
  }
  return promise
}

export async function prepareEvidence(root: string, mask: number, year?: number) {
  const [regional, world] = await Promise.all([
    mask & (HEAT | IMAGES | regionalModes) ? maskFile(root, 'regional') : undefined,
    year && !(mask & ~(HEAT | DATED)) ? maskFile(root, String(year)) : undefined,
  ])
  const slices = new Map<string, Uint16Array>()
  if (regional) for (const [id, [offset, size]] of Object.entries(edition.offsets)) {
    const part = new Uint16Array(regional.buffer, regional.byteOffset + 2*offset, size)
    if (part.length !== size) throw Error('Incomplete regional evidence index')
    slices.set(id, part)
  }
  return { slices, world, year }
}

export function annualCount(year: number, mask: number) {
  const counts = (edition.annual as Record<string, number[]>)[year]
  return counts?.reduce((sum, n, flags) => sum + ((flags & mask) === mask ? n : 0), 0) ?? 0
}

export const studyFlags = (id: string) => (edition.studies as Record<string,number>)[id] ?? 0

/** Year, event, distinct burn days, FIRMS days, published final IoU in millionths, review shortlist. */
type Zone = { total: number; valid: number; median: number | null }
type Scene = { id: string; day: string; sha256: string }
export type ThermalCheck = {
  date: string; category: string | null; code: string | null
  counts: [modis:number, viirs:number, low:number][] | null
}
export type Revisit = {
  collection: 'sentinel-2-l2a' | 'landsat-c2-l2'; flags: string[]; first: string; last: string; failedRequests: number
} & (Optical | {status: Unavailable | 'before_archive'; common?: Zone; control?: Zone})
type FollowUp = {revisit?:Revisit; thermalCheck?:ThermalCheck}
export type Alternate = FollowUp & {
  record: string; start: string; iou: number; common_ha: number; only_world: number; only_regional: number
  choices: number; distance_m: number
}
export type Report = {source:'fpa'|'nfdb'; key?:string; count?:number} & (
  {status:'located'; lon:number; lat:number; day?:string; days?:number; in_window?:boolean; id:string
    location:'both'|'world'|'regional'|'neither'; world_m:number; regional_m:number}
  | {status:'multiple'|'no_key'|'no_match'|'ambiguous_key'|'no_point'}
)
type Unavailable = 'date_extent' | 'grid_extent' | 'insufficient_area' | 'no_scenes' | 'poor_coverage' | 'request_failed'
type Checks = FollowUp & {composite?: Composite; alternate?: Alternate|null; report?: Report|null; failedRequests?: number}
export type ClassAudit = {invalid:number; changed:number; contrast:number|null}
export type Optical = {
  classAudit?:ClassAudit
  collection?: 'sentinel-2-l2a' | 'landsat-c2-l2'
  status: 'measured'; group: string; first: string; last: string; regional_dated: boolean
  box: [number,number,number,number]; width: number; height: number; spacing_m: number
  before: Scene; after: Scene; common: Zone; control: Zone; only_world: Zone; only_regional: Zone; contrast: number
  tile:string; tileHash:string; display?:[number,number]
  sectors?:{a:Zone;b:Zone;contrast:number|null}
}
type Contribution = {id:string; day:string; slot:number; common:number; control:number; only_world:number; only_regional:number}
type CompositeBase = {group:'composite'; first:string; last:string; tried:number; failedRequests:number}
export type CompositeImage = CompositeBase & Omit<Optical,'before'|'after'|'regional_dated'|'collection'> & {
  family:'OLI'|'MSI'|'TM'; collection:NonNullable<Optical['collection']>
  dateOverlap:number; before:Contribution[]; after:Contribution[]
}
export type Composite = CompositeImage | (CompositeBase & {
  status:'poor_coverage'|'no_scenes'|'date_extent'; classAudit?:ClassAudit; common?:Zone; control?:Zone; family?:CompositeImage['family']
})
export type RasterInfo = Pick<Optical,'status'|'box'|'width'|'height'|'display'|'tile'|'tileHash'>
export type Candidate = [
  year: number, event: number, days: number, thermal: number, iou: number, strict: number,
  worldOnlyHa: number, regionalOnlyHa: number, commonHa: number,
  diagnostic?: Checks & (Optical | {status: Unavailable; group: string})
]

export async function readContrast(pair: Candidate) {
  const diagnostic = pair[9]
  if (diagnostic?.status !== 'measured') throw Error('Not evaluated')
  return readRaster(diagnostic)
}

export async function readRaster(diagnostic:RasterInfo) {
  const base = new URL(import.meta.env.BASE_URL, document.baseURI).href
  const data = await read(base, diagnostic.tile, diagnostic.tileHash)
  const [w,h] = diagnostic.display ?? [diagnostic.width, diagnostic.height]
  return unpackRaster(data,w,h)
}

export function unpackRaster(data:ArrayBuffer,w:number,h:number) {
  const blob=new Uint8Array(data)
  if (blob.length===w*h) return blob
  if (blob.length!==w*h+2 || blob[0]!==0xaf || blob[1]<1 || blob[1]>3) {
    throw Error('Bad contrast dimensions or encoding')
  }
  // Residuals are modulo 255. Missing samples keep their mask byte.
  const mode=blob[1], pixels=blob.subarray(2)
  for(let i=0;i<pixels.length;i++) {
    if(pixels[i]===255) continue
    const l=i%w ? pixels[i-1] : 0
    const u=i>=w ? pixels[i-w] : 0
    const d=i%w && i>=w ? pixels[i-w-1] : 0
    const estimate=mode===1?l:mode===2?u:Math.min(Math.max(l,u), Math.max(Math.min(l,u),l+u-d))
    pixels[i]=(pixels[i]+(estimate===255?60:estimate))%255
  }
  return pixels
}
const registries = new Map<Region, Promise<Record<string,Candidate[]>>>()
export async function candidates(id: string) {
  const source = regionalSource(id)
  if (!source) return []
  let job = registries.get(source)
  if (!job) {
    const base = new URL(import.meta.env.BASE_URL, document.baseURI).href
    job = read(base, source).then(buf => JSON.parse(new TextDecoder().decode(buf)) as Record<string,Candidate[]>)
    registries.set(source, job)
    job.catch(() => registries.delete(source))
  }
  return (await job)[id] ?? []
}
