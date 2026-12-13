// Records, studies and the optional scientific layer of Fireline Atlas.
// Everything here is static: files under atlas/ produced by the pipelines (see docs/ATLAS_DATA.md).
import type { Locale, RecordEvidence, Resource } from '../contracts/atlasV2'
import { assetUrl } from '../lib/edition'
export type Point = [number, number]
export type Box = [number, number, number, number]
/** Source collection of a record. `incident` marks the two original replays (Larouco, Pinhão);
 * `gofer` the hourly California reconstructions of GOFER-Combined; `expanded` the on-demand regional archives. */
export type Collection = 'europe' | 'spain' | 'effis' | 'world' | 'incident' | 'gofer' | 'expanded'
/** How much a record can show: a dated sequence, one outline, or only a location. */
export interface Step {
  time: string
  ha: number
  rings: Point[][]
  quality?: string
  source?: string
  clouds?: boolean | number
  smoke?: number
  info?: string
  missing?: Point[][]
  seen?: number
  delivered?: string
  reportedHa?: number
}
export interface Extras {
  terrain?: boolean
  weather?: boolean
  before?: boolean
  after?: boolean
  relief?: number
  wind?: number
}
export interface Entry extends RecordEvidence {
  id: string
  name: string
  country: string
  lat: number
  lon: number
  start: string
  end: string
  ha: number
  source: string
  url: string
  steps: number
  file: string
  quality?: string
  tags?: string[]
  notes?: string
  related?: string[]
  report?: string
  credit?: string
  license?: string
  knownPct?: number
  reportedHa?: number
  effisId?: number
  /** Profiles exist even when the source geometry is degenerate. */
  effisBatch?: number
  /** Raw values for display in the selected language, separate from the archived notes. */
  effisLand?: { cover: string; pct: number; natura: number }
  sequence?: string
  profile?: { png: string; trend: Point[] }
  features?: Extras
  collection: Collection
  /** Published hourly metadata already read by the worker. */
  gofer?: GoferRecord
  rings?: Point[][]
  /** original replay path (?incident=…) */
  incident?: string
  /** GlobFire year of a world record */
  year?: number
  bbox?: Box
  location?: string
  /** GlobFire: MODIS sinusoidal cells (x,y pairs, south to north then west to east) and their burn
   * day code from the recorded start (0–253 days, 254 conflicting, 255 no compatible observation) */
  chronicle?: { xy: Int32Array; d: Uint8Array }
  /** GlobFire: FIRMS days inside the perimeter: [day, platforms, first min, last min, count, peak FRP MW | null].
   * Empty when the annual file has no detection for the event; absent when the file is unavailable. */
  signals?: [number, number, number, number, number, number | null][]
  /** GlobFire: uncertainty of the burn dates (event-quality/YYYY.bin); null when no cell has a unique date */
  dateQA?: DateQA | null
  /** Expanded register sub-source identifier (e.g. 'icnf', 'ca', 'au', 'mtbs', 'nifc', 'feds', 'nbac', 'cems', 'ics209'). */
  sourceId?: string
  /** Official source aliases and incident codes preserved from the source archive. */
  aliases?: string[]
  /** Exact temporal precision preserved from the source record. */
  temporalGranularity?: 'timestamp' | 'date' | 'year' | 'unknown'
}
interface Scene {
  date: string
  coverage: number
  products: string[]
}
export interface Context {
  bbox: Box
  terrain?: { minM: number; maxM: number; zoom: number }
  weather?: { start: string; rows: (number | null)[][]; lat: number; lon: number; url: string; fields?: string[] }
  before?: Scene
  after?: Scene
}
export interface Study {
  thermal?: Thermal[]
  steps: Step[]
  undated?: { ha: number; rings: Point[][] }
  notes?: string
  issues?: Resource[]
  context?: Context
}
export interface Year {
  year: number
  count: number
  file: string
  shown: number
  minHa: number
  download?: string
}
export interface World {
  source: string
  url: string
  years: Year[]
  notes: string
}

// ---------- the scientific layer (atlas/lab, see docs/ATLAS_LAB_CONTRACT.md) ----------
export interface LabFlags {
  analysis?: boolean
  imagery?: boolean
  after?: boolean
  land?: boolean
  thermal?: boolean
  /** lab/{id}/spectral.json exists (dNBR summary and raster). Older indexes omit it. */
  spectral?: boolean
  /** older name, kept for files written before the contract settled */
  baseline?: boolean
}
export interface LabScene {
  date?: string
  source?: string
  coverage?: number
  relation?: 'before' | 'reference' | 'after' | string
  products?: string[]
  unclearFraction?: number
  /** composites: the acquisition date of each tile */
  dates?: string[]
}
export interface AnalysisStep {
  time: string
  ha: number | null
  deltaHa: number | null
  intervalH: number | null
  meanSlopeDeg: number | null
  meanElevationM: number | null
  perimeterKm: number | null
  windKmh: number | null
  windFromDeg: number | null
  tempC: number | null
  rhPct: number | null
  rainMm: number | null
  coverPct?: Record<string, number> | null
  coverSamples?: number
  totalSamples?: number
}
/** FIRMS detection: UTC time, lon, lat, FRP (MW), sensor, satellite, confidence. */
export type Thermal = [string, number, number, number | null, string, string, string | number]
export interface Analysis {
  image?: LabScene
  after?: LabScene
  terrain?: { minM: number | null; maxM: number | null; meanM: number | null; meanSlopeDeg: number | null }
  steps: AnalysisStep[]
  thermal?: Thermal[]
  thermalSources?: { url: string; sha256?: string }[]
  source?: string
}
export interface Spectral {
  source?: string
  dates?: string[]
  mappedPixels?: number
  validPixels?: number
  medianDNBR?: number | null
  q10?: number | null
  q90?: number | null
  validFraction?: number | null
}
export interface BenchScore {
  brier?: number
  growthBrier?: number
  iou?: number
}
export interface BenchHorizon {
  horizon: number
  candidates?: number
  trainPairs?: number
  calibrationPairs?: number
  testPairs?: number
  testActivations?: number
  visible?: number
  scores?: Record<string, BenchScore>
  versusPersistence?: Record<string, { observed: number; lower: number; upper: number }>
  envelopes?: { level: number; status?: string; radiusM?: number; covered?: number; total?: number }[]
  delay?: Record<string, number>
}
export interface Benchmark {
  status?: string
  scope?: string
  protocol?: string
  summary?: BenchHorizon[]
  records?: unknown[]
}

let base = assetUrl('atlas/')
export const assets = base
/** Workers resolve relative URLs against their own script: give them the page's absolute data folder. */
export function setBase(url: string) {
  base = url
}
export const dataUrl = (path: string) => base + path
/** Static files may be stored gzip-compressed under their own name (Pages serves them as is):
 * the gzip magic decides, so compressed and plain copies both work. */
export async function unzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength))
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buf
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}
const parse = async (r: Response) => JSON.parse(new TextDecoder().decode(await unzip(await r.arrayBuffer())))
export const deadline = (signal?:AbortSignal, ms=15000) => signal
  ? AbortSignal.any([signal,AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms)
export const json = async <T>(path: string, signal?: AbortSignal): Promise<T> => {
  const r = await fetch(base + path, { signal: deadline(signal) })
  if (!r.ok) throw new Error('Could not load ' + path + ' (HTTP ' + r.status + ')')
  return parse(r)
}
async function optionalStatus<T>(path: string, signal?: AbortSignal): Promise<{ value: T | undefined; transient: boolean }> {
  try {
    const r = await fetch(base + path, { signal: deadline(signal) })
    if (r.status === 404 || r.status === 410) return { value: undefined, transient: false }
    if (!r.ok) return { value: undefined, transient: r.status >= 500 || r.status === 408 || r.status === 429 }
    if (!/json|gzip|octet/.test(r.headers.get('content-type') ?? 'json')) return { value: undefined, transient: false }
    return { value: (await parse(r)) as T, transient: false }
  } catch (e) {
    if (signal?.aborted) throw e
    return { value: undefined, transient: true }
  }
}
async function optional<T>(path: string, signal?: AbortSignal): Promise<T | undefined> {
  return (await optionalStatus<T>(path, signal)).value
}
let labIndex: Promise<Record<string, LabFlags>> | undefined
/** Flags per record for the optional scientific layer. Absent file means no flags; transient failures are not cached. */
export function lab(): Promise<Record<string, LabFlags>> {
  if (!labIndex) {
    const p = optionalStatus<Record<string, LabFlags>>('lab/index.json').then(({ value, transient }) => {
      if ((transient || !value || !Object.keys(value).length) && labIndex === p) labIndex = undefined
      return value && typeof value === 'object' ? value : {}
    })
    labIndex = p
  }
  return labIndex
}
export async function analysis(id: string, signal?: AbortSignal): Promise<Analysis | undefined> {
  const flags = (await lab())[id]
  if (!flags?.analysis) return
  const a = await optional<Analysis>('lab/' + id + '/analysis.json', signal)
  return a && Array.isArray(a.steps) ? a : undefined
}
/** dNBR summary of a record. The index flag says whether it is published, so absent files are never
 * requested; an index written before the flag existed falls back to the layers it comes with. */
export async function spectral(id: string, signal?: AbortSignal): Promise<Spectral | undefined> {
  const flags = (await lab())[id]
  if (!(flags?.spectral ?? (flags?.imagery || flags?.analysis))) return
  return optional<Spectral>('lab/' + id + '/spectral.json', signal)
}
export const labUrl = (id: string, file: string) => base + 'lab/' + id + '/' + file
let bench: Promise<Benchmark | undefined> | undefined
export function benchmark() {
  if (!bench) {
    const p = optionalStatus<Benchmark>('lab/benchmark.json').then(({ value, transient }) => {
      if (transient && bench === p) bench = undefined
      return value && Array.isArray(value.summary) ? value : undefined
    })
    bench = p
  }
  return bench
}

// ---- GOFER-Combined: hourly California reconstructions (lab/gofer) ----
export interface GoferRecord {
  id: string
  name: string
  country: string
  lat: number
  lon: number
  bbox: Box
  width: number
  start: string
  end: string
  ha: number
  steps: number
  source: string
  url: string
  credit?: string
  license?: string
  weather?: boolean
  imagery?: boolean
}
export interface GoferStep {
  time: string
  ha: number
  perimeterKm?: number
  /** indices toggled at this hour, consumed in order from changes.bin */
  count: number
  /** mapped cells after the toggles: the decoding check */
  cells: number
  departed?: number
}
let goferIndex: Promise<GoferRecord[]> | undefined
// The pinned edition contains this index. Never turn an HTTP or decode failure
// into a permanent empty catalogue, even if the response is a 404.
export function gofer(): Promise<GoferRecord[]> {
  if (!goferIndex) {
    const job = json<{records:GoferRecord[]}>('lab/gofer/index.json').then(({records})=>{
      if (!Array.isArray(records)||!records.length||!records.every(r=>r?.id && Array.isArray(r.bbox) && r.bbox.length===4 && r.width>0 && r.steps>1))
        throw new Error('Invalid GOFER index')
      return records
    })
    goferIndex=job
    job.catch(()=>{if(goferIndex===job)goferIndex=undefined})
  }
  return goferIndex
}
export const goferEntry = (r: GoferRecord): Entry => ({
  collection: 'gofer',
  gofer: r,
  id: r.id,
  name: r.name + (/(fires?|complex)$/i.test(r.name) ? '' : / and /.test(r.name) ? ' Fires' : ' Fire'),
  country: r.country,
  location: 'California',
  lat: r.lat,
  lon: r.lon,
  start: r.start,
  end: r.end,
  ha: r.ha,
  source: r.source || 'GOFER-Combined',
  url: r.url,
  credit: r.credit,
  license: r.license,
  steps: r.steps,
  file: '',
  bbox: r.bbox,
  tags: ['California', 'hourly', 'GOES'],
  notes:
    'Hourly extent reconstructed from geostationary GOES-16/17 fire detections (GOFER-Combined). Each hour is an estimate of the mapped extent, not a ground survey; cells can leave the extent when the reconstruction revises it.',
})
export const goferUrl = (id: string, file: string) => base + 'lab/gofer/' + id + '/' + file
/** Bytes of a file that may be stored gzip-compressed (Pages serves .gz as is). */
export async function gunzipped(path: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const r = await fetch(base + path, { signal: deadline(signal) })
  if (!r.ok) throw new Error('Could not load ' + path + ' (HTTP ' + r.status + ')')
  return unzip(await r.arrayBuffer())
}
export async function goferStudy(r: GoferRecord, signal?: AbortSignal) {
  const dir = 'lab/gofer/' + r.id + '/'
  const [steps, changes, weather, before, terrain] = await Promise.all([
    json<GoferStep[]>(dir + 'steps.json', signal),
    fetch(base + dir + 'changes.bin', {signal:deadline(signal)}).then((x) => {
      if (!x.ok) throw new Error('Could not load the hourly changes (HTTP ' + x.status + ')')
      return x.arrayBuffer()
    }),
    r.weather ? optional<NonNullable<Context['weather']>>(dir + 'weather.json', signal) : undefined,
    r.imagery ? optional<LabScene>(dir + 'before.json', signal) : undefined,
    optional<{ zoom: number; minM: number; maxM: number }>(dir + 'terrain.json', signal),
  ])
  if(steps.length!==r.steps || changes.byteLength!==4*steps.reduce((n,s)=>n+s.count,0))
    throw Error('Inconsistent hourly reconstruction')
  const issues:Resource[]=[]
  if(r.weather && !weather)issues.push('context')
  if(r.imagery && !before)issues.push('imagery')
  if(!terrain)issues.push('terrain')
  return { steps, changes: new Uint32Array(changes), weather, before, terrain, issues }
}
/** FIRMS detections around a reconstruction, loaded after the replay opens. */
export async function goferThermal(id: string, signal?: AbortSignal): Promise<{ thermal: Thermal[]; sources?: { url: string; sha256?: string }[] } | undefined> {
  try {
    const buf = await gunzipped('lab/gofer/' + id + '/thermal.json.gz', signal)
    const v = JSON.parse(new TextDecoder().decode(buf))
    return Array.isArray(v?.thermal) ? v : undefined
  } catch (e) {
    if (signal?.aborted) throw e
    return undefined
  }
}

export const n = (value: number) => Math.round(value).toLocaleString('en-US')
const decimal = (v: number, digits: number, locale: Locale) => {
  const text = v.toFixed(digits)
  return locale === 'en' ? text : text.replace('.', ',')
}
export function area(ha: number, locale: Locale = 'en') {
  if (!ha) return locale === 'es' ? 'Área sin datos' : locale === 'pt' ? 'Área sem dados' : 'Area unavailable'
  const label = ha < 0.01 ? '<' + decimal(0.01, 2, locale) : ha < 1 ? decimal(ha, 2, locale)
    : Math.round(ha).toLocaleString(locale, { useGrouping: true })
  return label + ' ha'
}
/** Short hectares for chips and labels. Tooltips retain the full area. */
export function haShort(ha: number, locale: Locale = 'en') {
  if (ha < 1000) return area(ha, locale)
  const factor = ha >= 1e6 ? 1e6 : 1000
  return decimal(ha / factor, ha / factor < 10 ? 1 : 0, locale) + (factor === 1e6 ? 'M ha' : 'k ha')
}
export const short = (v: number) =>
  v >= 1e6 ? (v / 1e6).toFixed(v >= 1e7 ? 0 : 1) + 'M' : v >= 1e4 ? Math.round(v / 1e3) + 'k' : v >= 1000 ? (v / 1e3).toFixed(1) + 'k' : String(Math.round(v))
const names = new Intl.DisplayNames('en', { type: 'region' })
const translated = { es: new Intl.DisplayNames('es',{type:'region'}), pt: new Intl.DisplayNames('pt',{type:'region'}) }
export function country(c:string, locale='en') {
  if(c==='ZZ')return locale==='es'?'Sin asignar':locale==='pt'?'Por atribuir':'Unassigned'
  const labels=locale==='en' ? names : locale==='es' ? translated.es : translated.pt
  return /^[A-Z]{2}$/.test(c) ? labels.of(c) ?? c : c
}
export const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
export function when(s: string, locale = 'en') {
  if (!s || s.length < 10 || !Number.isFinite(Date.parse(s))) return s || (locale === 'es' ? 'Sin fecha' : locale === 'pt' ? 'Sem data' : 'Undated')
  const day = new Date(s).toLocaleDateString(locale === 'en' ? 'en-GB' : locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return s.includes('T') ? day + ' · ' + new Date(s).toISOString().slice(11, 16) + ' UTC' : day
}
export function range(r: Pick<Entry,'start'|'end'>,locale='en'){
 const start=r.start.slice(0,10),end=r.end?.slice(0,10)
 if(!end||start===end)return when(start,locale)
 if(start.length===10&&end.length===10&&start.slice(0,7)===end.slice(0,7)&&Number.isFinite(Date.parse(start))&&Number.isFinite(Date.parse(end)))
   return Number(start.slice(-2))+'–'+when(end,locale)
 return when(start,locale)+' – '+when(end,locale)
}
export const year = (r: Entry) => Number(r.start.slice(0, 4))

export const folders = { europe: 'euro-atlas/', spain: 'spain-atlas/', world: 'global-atlas/' }
// The study catalogue also supplies the EFFIS sequence links.
let europe: Promise<Entry[]> | undefined
export function europeanIndex() {
  if (!europe) {
    europe = json<Entry[]>('euro-atlas/index.json')
    europe.catch(() => { europe = undefined })
  }
  return europe
}
/** The 258 research records and the Ourense EMS series. */
export async function research(signal?: AbortSignal) {
  const [list, extras, profiles] = await Promise.all([
    signal ? json<Entry[]>('euro-atlas/index.json', signal) : europeanIndex(),
    json<Record<string, Extras>>('context/index.json', signal),
    optional<Record<string, Entry['profile']>>('context/profiles.json', signal),
  ])
  const rows: Entry[] = list.map((row) => ({
    ...row,
    collection: 'europe',
    profile: profiles?.[row.id],
    features: extras[row.id],
    file: row.file ? folders.europe + row.file : '',
  }))
  rows.push(ourense)
  return rows
}

// Only annotated ground and published perimeters belong in the atlas.
// The dedicated replay also contains model outputs and simulated assets.
async function observedStudy(row: Entry, signal: AbortSignal): Promise<Study> {
  const response = await fetch(assetUrl('incidents/' + encodeURIComponent(row.id) + '/observations.json'), { signal })
  if (!response.ok) throw Error('Could not load the observation archive (HTTP ' + response.status + ')')
  type Geometry = { type: 'Polygon'; coordinates: Point[][] } | { type: 'MultiPolygon'; coordinates: Point[][][] }
  type Observation = { geometry: Geometry; properties: {
    classification: string; timestamp: string; area_m2: number; model: string; georeferencing_accuracy: string
  } }
  type Detection = { geometry: { coordinates: Point }; properties: {
    kind: string; timestamp: string; sensor: string; frp_mw: number | null
  } }
  const archive: { features: Observation[]; hotspots: Detection[] } = await parse(response)
  const steps = archive.features
    .filter(({properties:p}) => p.classification === 'external_perimeter' || p.classification === 'ground_truth_burned')
    .map(({geometry:g, properties:p}) => ({
      time: p.timestamp, ha: p.area_m2 / 10000, source: p.model, quality: p.georeferencing_accuracy,
      rings: g.type === 'MultiPolygon' ? g.coordinates.flat() : g.coordinates,
    }))
    .sort((a,b) => Date.parse(a.time) - Date.parse(b.time))
  if (steps.length !== row.steps || steps.some(s => !s.rings.length || !Number.isFinite(s.ha) || !Number.isFinite(Date.parse(s.time))))
    throw Error('The archived observation sequence is incomplete.')
  const thermal = archive.hotspots.filter(h => h.properties.kind === 'satellite_firms')
    .map<Thermal>(({geometry:g,properties:p}) => [p.timestamp, ...g.coordinates, p.frp_mw, p.sensor, '', ''])
    .sort((a,b) => Date.parse(a[0]) - Date.parse(b[0]))
  return { steps, thermal }
}

async function readStudy(row: Entry, signal: AbortSignal): Promise<Study> {
  if (row.collection === 'incident') return observedStudy(row, signal)
  if (row.collection === 'effis' && row.steps) {
    const batch = await json<Record<string, Point[][]>>(row.file, signal)
    const rings = batch[String(row.effisId)]
    if (!rings?.length) throw Error('Missing EFFIS outline.')
    return { steps: [{ rings, time: row.end, ha: row.ha }] }
  }
  if (!row.file && !row.rings && row.steps) throw Error('The mapped sequence is unavailable.')
  const [study, context] = await Promise.all([
    row.file
      ? json<Study>(row.file, signal)
      : Promise.resolve({ steps: row.rings ? [{ time: row.end, ha: row.ha, rings: row.rings }] : [] }),
    row.features ? json<Context>('context/' + row.id + '.json', signal).catch(()=>undefined) : undefined,
  ])
  if (study.steps.length !== row.steps || study.steps.some((s) => !Number.isFinite(s.ha) || !Array.isArray(s.rings))) {
    throw Error('This record has an inconsistent map sequence. Check the linked source.')
  }
  signal.throwIfAborted()
  return { ...study, context, issues:row.features && !context ? ['context'] : undefined }
}

// World cancels its selection as Case mounts. Give the next subscriber a chance
// to take over the same file without sharing either caller's cancellation signal.
function sharedStudy(row: Entry) {
  const controller = new AbortController()
  let readers = 0
  let settled = false
  const job = readStudy(row, controller.signal).finally(() => { settled = true })
  const forget = () => { if (lastStudy?.job === job) lastStudy = undefined }
  job.then(study=>{ if(study.issues?.length) forget() }, forget)
  async function subscribe(signal: AbortSignal) {
    readers++
    let abort: () => void
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
    })
    try {
      return await Promise.race([job, cancelled])
    } finally {
      readers--
      signal.removeEventListener('abort', abort!)
      if (!readers && !settled) setTimeout(() => {
        if (!readers && !settled) controller.abort()
      }, 500)
    }
  }
  return { id: row.id, file: row.file, job, subscribe, controller }
}
let lastStudy: ReturnType<typeof sharedStudy> | undefined
export async function getStudy(row: Entry, signal: AbortSignal): Promise<Study> {
  signal.throwIfAborted()
  // Inline geometries may change when a correction or a new year arrives.
  if (!row.file && !row.incident) return readStudy(row, signal)
  if (lastStudy?.id !== row.id || lastStudy.file !== row.file || lastStudy.controller.signal.aborted) {
    lastStudy = sharedStudy(row)
  }
  return lastStudy.subscribe(signal)
}

export function extent(steps: Step[], loc: Entry): Box {
  let w = Infinity,
    s = Infinity,
    e = -Infinity,
    n = -Infinity
  for (const step of steps)
    for (const ring of step.rings)
      for (const [x, y] of ring) {
        w = Math.min(x, w)
        s = Math.min(y, s)
        e = Math.max(e, x)
        n = Math.max(n, y)
      }
  const x = Number.isFinite(w) ? (w + e) / 2 : loc.lon,
    y = Number.isFinite(s) ? (s + n) / 2 : loc.lat
  const cos = Math.max(0.04, Math.cos((y * Math.PI) / 180))
  const half = Math.max((e - w) * cos, n - s, 0.02) * 0.62
  return [x - half / cos, y - half, x + half / cos, y + half]
}
/** Tight bounds of the mapped outlines, or undefined without any. */
export function bounds(steps: Step[]): Box | undefined {
  let w = Infinity,
    s = Infinity,
    e = -Infinity,
    n = -Infinity
  for (const step of steps)
    for (const ring of step.rings)
      for (const [x, y] of ring) {
        if (x < w) w = x
        if (x > e) e = x
        if (y < s) s = y
        if (y > n) n = y
      }
  return Number.isFinite(w) ? [w, s, e, n] : undefined
}
export function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const u = Math.PI / 180
  const h =
    Math.sin(((a.lat - b.lat) * u) / 2) ** 2 +
    Math.cos(a.lat * u) * Math.cos(b.lat * u) * Math.sin(((a.lon - b.lon) * u) / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)))
}
export function neighbours(ref: Entry, all: Entry[]) {
  // Retrospective retrieval. Missing descriptors provide no evidence of a match.
  const m = (r: Entry) => Number(r.start.slice(5, 7))
  const reasons = (row: Entry, dist: number) => {
    const terms: [string, number][] = []
    const tags = ref.tags?.filter((t) => t !== 'Satellite burn scar' && row.tags?.includes(t)) ?? []
    if (tags.length) terms.push([tags.join(' · '), 2])
    const ratio = Math.min(ref.ha, row.ha) / Math.max(ref.ha, row.ha)
    if (ratio > 0) terms.push(['area', ratio])
    const dm = Math.abs(m(ref) - m(row))
    if (m(ref) && m(row)) terms.push(['season', 1 - Math.min(dm, 12 - dm) / 6])
    terms.push([Math.round(dist) + ' km away', 1 / (1 + dist / 250)])
    for (const key of ['relief', 'wind'] as const) {
      const a = ref.features?.[key],
        b = row.features?.[key]
      if (a != null && b != null) terms.push([key, 1 / (1 + Math.abs(a - b) / (key === 'wind' ? 12 : 350))])
    }
    return { row, weight: terms.reduce((v, t) => v + t[1], 0), why: terms.filter((t) => t[1] >= 0.68).map((t) => t[0]) }
  }
  const best: ReturnType<typeof reasons>[] = []
  for (const row of all) {
    if (
      row.id === 'ourense' ||
      !row.steps ||
      row.incident ||
      row.id === ref.id ||
      row.related?.includes(ref.id) ||
      ref.related?.includes(row.id)
    )
      continue
    const dist = km(ref, row)
    if (dist < 20 && row.start.slice(0, 4) === ref.start.slice(0, 4)) continue
    const entry = reasons(row, dist)
    if (best.length === 5 && entry.weight < best[4].weight) continue
    best.push(entry)
    best.sort((a, b) => b.weight - a.weight || a.row.id.localeCompare(b.row.id))
    if (best.length > 5) best.pop()
  }
  return best
}

export const ourense: Entry = {
  id: 'ourense',
  name: 'Ourense · regional mapping',
  collection: 'europe',
  country: 'ES',
  lon: -7.05,
  lat: 42.42,
  start: '2025-08-16T11:21:00Z',
  end: '2025-08-30T11:55:00Z',
  ha: 37565.5,
  steps: 10,
  features: { terrain: true },
  file: 'context/ourense-maps.json',
  source: 'Copernicus EMS · EMSR837',
  url: 'https://mapping.emergency.copernicus.eu/activations/EMSR837/',
  notes:
    'Several fires in a fixed study window. The area varies with image coverage. Delivery is the timestamp of this map version. Earlier versions may have existed.',
}
/** The two original replays, reached through ?incident=…. */
export const incidents: Entry[] = [
  {
    id: 'larouco-2025-08',
    incident: 'larouco-2025-08',
    name: 'Larouco wildfire',
    location: 'Ourense, Galicia',
    collection: 'incident',
    country: 'ES',
    lon: -7.05356,
    lat: 42.44171,
    bbox: [-7.30984, 42.23138, -6.78709, 42.60866],
    start: '2025-08-13T20:00:00Z',
    end: '2025-08-27T12:00:00Z',
    ha: 33132,
    steps: 5,
    file: '',
    source: 'Copernicus EMS · NASA FIRMS · Meteosat · Sentinel-2',
    url: 'https://mapping.emergency.copernicus.eu/activations/EMSR837/',
    notes: 'Full 3D reconstruction from open satellite data: hourly arrival times, satellite detections, fire power and dated EMS perimeters.',
  },
  {
    id: 'pinhao-2019-03-01',
    incident: 'pinhao-2019-03-01',
    videoFrames: true,
    name: 'Pinhão cell burn',
    location: 'Torre do Pinhão, Vila Real',
    collection: 'incident',
    country: 'PT',
    lon: -7.614828,
    lat: 41.393844,
    start: '2019-03-01T12:33:00Z',
    end: '2019-03-01T12:48:00Z',
    ha: 0.2272,
    steps: 226,
    file: '',
    source: 'BurnedAreaUAV v1.1 · drone video',
    url: 'https://zenodo.org/records/7944963',
    notes: 'Prescribed burn filmed by a drone for 15 minutes. The replay segments flames and burned ground frame by frame.',
  },
]

export function series(steps: Step[], delivery = false) {
  const t = steps.map((s) => Date.parse(delivery ? s.delivered! : s.time))
  return steps.map((s, i) => {
    const hours = (t[i] - t[0]) / 3600000
    const gap = i ? (t[i] - t[i - 1]) / 3600000 : 0
    const rate = gap > 0 ? (s.ha - steps[i - 1].ha) / gap : 0
    return { hours, gap, ha: s.ha, rate, time: delivery ? s.delivered! : s.time, t: t[i] }
  })
}

// ---------- compact rows of the large registers (decoded in the corpus worker) ----------
type Scar = [string, string, string, string, string, string, number, number, number, string, number, number, number]
export function effisEntry(
  [id, cc, town, province, start, end, ha, lon, lat, cover, pct, natura, batch]: Scar,
  sequence?: string,
): Entry {
  return {
    id: 'effis-' + id,
    effisId: Number(id),
    effisBatch: batch,
    effisLand: { cover, pct, natura },
    name: town !== 'N.A.' ? town : province !== 'N.A.' ? province + ' · ' + id : 'EFFIS ' + id,
    country: cc,
    start,
    end,
    ha,
    lon,
    lat,
    collection: 'effis',
    source: 'EFFIS · European Commission JRC',
    tags: [province !== 'N.A.' ? province : '', cover].filter(Boolean),
    file: ha ? 'effis/' + batch + '.json' : '',
    steps: ha ? 1 : 0,
    url: 'https://forest-fire.emergency.copernicus.eu/applications/data-and-services',
    sequence,
    credit: 'EFFIS/WILDFIRE Database © European Union, 1995–2026, European Commission JRC',
    license: 'CC BY 4.0',
    quality: 'Satellite mapping dates · may include prescribed burns',
    notes: !ha
      ? 'Degenerate source geometry. No usable area or outline.'
      : (ha < 1 ? 'Area from geometry (source rounded to zero). ' : '') +
        (cover ? 'Largest CORINE class is ' + cover + ' (' + pct + '%). ' : '') +
        (natura > 100 || natura < 0
          ? 'Natura 2000 value outside 0–100% in source.'
          : 'Natura 2000 overlap ' + natura + '%.'),
  }
}
export type { Scar }

// ---------- EFFIS: one profile per burn scar, and an optional dated Sentinel-2 pair ----------
/** [UTC day, detections, first HHMM UTC, last HHMM UTC, satellite codes, peak FRP MW] */
export type EffisFirmsDay = [string, number, number, number, string, number | null]
export interface EffisProfile {
  id: string
  /** first and last satellite mapping and the record update, as published (no time zone given) */
  first: string | null
  last: string | null
  updated: string | null
  category?: string
  /** area of the geometry in EPSG:3035 (ha) and its geodesic perimeter (m) */
  areaHa: number | null
  perimeterM: number | null
  components: number | null
  /** shares (%) of the nine EFFIS land-cover classes, in EFFIS_COVER order */
  cover: number[] | null
  naturaPct: number | null
  /** FIRMS centres inside the final perimeter by UTC day; null without coverage, [] without detections */
  firms: EffisFirmsDay[] | null
}
export const EFFIS_COVER = [
  'Broad-leaved forest',
  'Coniferous forest',
  'Mixed forest',
  'Sclerophyllous vegetation',
  'Transitional woodland and scrub',
  'Other natural cover',
  'Agricultural land',
  'Artificial surfaces',
  'Other cover',
]
const profileBatches = new Map<string, Promise<Record<string, EffisProfile>>>()
/** The profile of an EFFIS record, from the batch named like its outline file (effis/{n}.json). */
export async function effisProfile(e: Entry, signal?: AbortSignal): Promise<EffisProfile | undefined> {
  const n = e.effisBatch?.toString() ?? /effis\/(\d+)\.json$/.exec(e.file)?.[1]
  if (e.collection !== 'effis' || !n) return undefined
  signal?.throwIfAborted()
  let batch = profileBatches.get(n)
  if (!batch) {
    batch = json<Record<string, EffisProfile>>('effis-profiles/' + n + '.json')
    if (profileBatches.size >= 4) profileBatches.delete(profileBatches.keys().next().value!)
    profileBatches.set(n, batch)
    batch.catch(() => { if (profileBatches.get(n) === batch) profileBatches.delete(n) })
  }
  const rows = await batch
  signal?.throwIfAborted()
  const row=rows[String(e.effisId)]
  if(!row || String(row.id)!==String(e.effisId) ||
     (row.firms!==null && (!Array.isArray(row.firms)||row.firms.some(d=>!Array.isArray(d)||d.length!==6||!Number.isInteger(d[1])||d[1]<0)))) {
    if(profileBatches.get(n)===batch)profileBatches.delete(n)
    throw Error('Invalid EFFIS profile')
  }
  return row
}
export interface SceneImage {
  time: string
  item: string
  assets: string[]
  usableShare: number
  image: string
  sha256?: string
}
export interface EffisScene {
  id: string
  bbox: Box
  credit: string
  weather?: { start: string; lat: number; lon: number; fields: string[]; rows: (number | null)[][]; url: string }
  before?: SceneImage
  after?: SceneImage
}
let scenes: Promise<string[]> | undefined
/** A prepared before/after Sentinel-2 pair (and 24 h of ERA5), when one exists for this record. */
export async function effisScene(id: number, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (!scenes) {
    const job=json<string[]>('effis-scenes/index.json').then(list=>{
      if(!Array.isArray(list))throw Error('Invalid Sentinel catalogue')
      return list
    })
    scenes=job
    job.catch(()=>{ if(scenes===job)scenes=undefined })
  }
  const prepared = await scenes
  signal?.throwIfAborted()
  if (!prepared.includes(String(id))) return undefined
  const scene=await json<EffisScene>('effis-scenes/' + id + '/index.json', signal)
  if(String(scene.id)!==String(id) || !scene.bbox || !scene.before || !scene.after) throw Error('Invalid scene pair')
  return scene
}

/** Run alongside getStudy. The lab catalogue covers European studies only.
 * EFFIS has separate profile batches and a sparse scene catalogue. */
export async function caseExtras(entry: Entry, signal: AbortSignal) {
  const study = entry.collection === 'europe'
  const effis = entry.collection === 'effis' && entry.effisId != null
  const issues:Resource[]=[]
  const check = async <T>(resource:Resource,job:Promise<T>)=>{
    try{return await job}
    catch {signal.throwIfAborted(); issues.push(resource)}
  }
  const [index, an, sp, profile, scene] = await Promise.all([
    study ? lab() : undefined,
    study ? check('analysis',analysis(entry.id,signal)) : undefined,
    study ? check('spectral',spectral(entry.id,signal)) : undefined,
    effis ? check('profile',effisProfile(entry,signal)) : undefined,
    effis ? check('scene',effisScene(entry.effisId!,signal)) : undefined,
  ])
  const flags=index?.[entry.id] ?? {}
  if(study && (!index || !Object.keys(index).length))issues.push('lab')
  if(flags.analysis&&!an)issues.push('analysis')
  if(flags.spectral&&!sp)issues.push('spectral')
  return { flags, analysis: an, spectral: sp, profile, scene, issues:[...new Set(issues)] }
}
export const effisSceneUrl = (id: number, file: string) => base + 'effis-scenes/' + id + '/' + file
/** Decoded satellite codes of a FIRMS day (N Suomi NPP, N20/1 NOAA-20, N21 NOAA-21, A Aqua, T Terra). */
export function firmsSats(codes: string): string[] {
  const names: Record<string, string> = { N: 'Suomi NPP', N20: 'NOAA-20', '1': 'NOAA-20', N21: 'NOAA-21', '2': 'NOAA-21', A: 'Aqua', T: 'Terra' }
  const out: string[] = []
  for (const c of codes.match(/N2\d|[A-Z]|\d/g) ?? []) {
    const name = names[c] ?? c
    if (!out.includes(name)) out.push(name)
  }
  return out
}

// ---------- GlobFire: uncertainty of the MODIS burn dates of each event (event-quality/YYYY.bin) ----------
export interface DateQA {
  /** median, nearest-rank 95th percentile and maximum of the per-cell date uncertainty (days) */
  median: number
  p95: number
  max: number
  /** cells relabelled by their context, and cells whose mapping period was shortened */
  relabeled: number
  shortened: number
}
