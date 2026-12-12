export type Point = [number, number]
export type Box = [number, number, number, number]
export type Region = 'europe' | 'spain' | 'effis' | 'world'
export type Layer = 'terrain' | 'before' | 'after'
export interface Step {
  time: string
  ha: number
  rings: Point[][]
  quality?: string
  source?: string
  clouds?: boolean
  smoke?: number
  info?: string
  missing?: Point[][]
  seen?: number
  delivered?: string
}
export interface Extras {
  terrain?: boolean
  weather?: boolean
  before?: boolean
  after?: boolean
  relief?: number
  wind?: number
}
export interface Entry {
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
  sequence?: string
  profile?: { png: string; trend: Point[] }
  features?: Extras
  collection: Region
  rings?: Point[][]
}
interface Scene {
  date: string
  coverage: number
  products: string[]
}
export interface Context {
  bbox: Box
  terrain?: { minM: number; maxM: number; zoom: number }
  weather?: { start: string; rows: (number | null)[][]; lat: number; lon: number; url: string }
  before?: Scene
  after?: Scene
}
export interface Study {
  steps: Step[]
  undated?: { ha: number; rings: Point[][] }
  notes?: string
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
export interface WorldYear {
  grid: [number, number, number][]
  events: Entry[]
}
export interface Geography {
  countries: [string, number, number, number, Point[][]][]
  cities: [string, number, number, number][]
}
export const assets = import.meta.env.BASE_URL + 'atlas/'
export const json = async <T>(path: string, signal?: AbortSignal): Promise<T> => {
  const r = await fetch(assets + path, { signal })
  if (!r.ok) throw new Error('Could not load ' + path + ' (HTTP ' + r.status + ')')
  return r.json()
}
export const n = (value: number) => Math.round(value).toLocaleString('en-US')
export const area = (ha: number) =>
  !ha ? 'Area unavailable' : (ha < 0.01 ? '<0.01' : ha < 1 ? ha.toFixed(2) : n(ha)) + ' ha'
const names = new Intl.DisplayNames('en', { type: 'region' })
export const country = (c: string) => (/^[A-Z]{2}$/.test(c) ? (names.of(c) ?? c) : c)
export const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
export function when(s: string) {
  if (!s || s.length < 10 || !Number.isFinite(Date.parse(s))) return s || 'Undated'
  const day = new Date(s).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return s.includes('T') ? day + ' · ' + new Date(s).toISOString().slice(11, 16) + ' UTC' : day
}
export const range = (r: Entry) =>
  !r.end || r.start.slice(0, 10) === r.end.slice(0, 10)
    ? when(r.start.slice(0, 10))
    : when(r.start.slice(0, 10)) + ' – ' + when(r.end.slice(0, 10))
const folders = { europe: 'euro-atlas/', spain: 'spain-atlas/', world: 'global-atlas/' }
export async function records(collection: 'spain' | 'europe', signal: AbortSignal) {
  const list = await json<Entry[]>(folders[collection] + 'index.json', signal)
  const extras = collection === 'europe' ? await json<Record<string, Extras>>('context/index.json', signal) : {}
  const profiles =
    collection === 'europe' ? await json<Record<string, Entry['profile']>>('context/profiles.json', signal) : {}
  const enriched: Entry[] = list.map((row) => ({
    ...row,
    collection,
    profile: profiles[row.id],
    features: extras[row.id],
    file: row.file ? folders[collection] + row.file : '',
  }))
  if (collection === 'europe') enriched.push(ourense)
  return enriched
}
export async function getStudy(row: Entry, signal: AbortSignal): Promise<Study> {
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
    row.features ? json<Context>('context/' + row.id + '.json', signal) : undefined,
  ])
  if (study.steps.length !== row.steps || study.steps.some((s) => !Number.isFinite(s.ha) || !Array.isArray(s.rings))) {
    throw Error('This record has an inconsistent map sequence. Check the linked source.')
  }
  return { ...study, context }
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
export function km(a: Entry, b: Entry) {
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
type Scar = [string, string, string, string, string, string, number, number, number, string, number, number, number]
export async function effis(signal: AbortSignal): Promise<Entry[]> {
  const [all, studies] = await Promise.all([
    json<Scar[]>('effis/index.json', signal),
    json<Entry[]>('euro-atlas/index.json', signal),
  ])
  const links = new Map(studies.filter((r) => r.effisId).map((r) => [r.effisId, r.id]))
  return all.map(([id, cc, town, province, start, end, ha, lon, lat, cover, pct, natura, batch]) => ({
    id: 'effis-' + id,
    effisId: Number(id),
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
    sequence: links.get(Number(id)),
    quality: 'Satellite mapping dates · may include prescribed burns',
    notes: !ha
      ? 'Degenerate source geometry. No usable area or outline.'
      : (ha < 1 ? 'Area from geometry (source rounded to zero). ' : '') +
        (cover ? 'Largest CORINE class is ' + cover + ' (' + pct + '%). ' : '') +
        (natura > 100 || natura < 0
          ? 'Natura 2000 value outside 0–100% in source.'
          : 'Natura 2000 overlap ' + natura + '%.'),
  }))
}
async function binary(file: string, signal: AbortSignal) {
  const response = await fetch(assets + file, { signal })
  if (!response.ok) throw Error('Could not retrieve ' + file)
  return response.arrayBuffer()
}
export async function worldYear(year: number, signal: AbortSignal) {
  const [index, data, points, geocodes, cc] = await Promise.all([
    json<World>('global-atlas/index.json', signal),
    json<WorldYear>('global-atlas/' + year + '.json', signal),
    binary('points/' + year + '.bin', signal),
    binary('countries/' + year + '.bin', signal),
    json<string[]>('geography/countries.json', signal),
  ])
  const info = index.years.find((r) => r.year === year)!
  const buf = new DataView(points),
    countries = new Uint8Array(geocodes)
  const byId = new Map(data.events.map((e) => [e.id, e]))
  const epoch = Date.UTC(year, 0, 1),
    day = (d: number) => new Date(epoch + 86400000 * d).toISOString().slice(0, 10)
  const cells = new Uint16Array(info.count)
  let off = 0
  data.grid.forEach((c, i) => {
    cells.fill(i, off, off + c[2])
    off += c[2]
  })
  if (buf.byteLength !== 16 * off || off !== info.count || off !== countries.length || data.grid.length >= 65536)
    throw Error('The annual event register and map do not match.')
  const regions = [...new Set(countries)].map((i) => cc[i])
  function read(i: number): Entry {
    const p = i * 16,
      id = String(buf.getUint32(p, true)),
      [x, y] = data.grid[cells[i]]
    const outline = byId.get(id)
    return {
      collection: 'world',
      id,
      name: 'GlobFire #' + id,
      country: cc[countries[i]],
      source: 'JRC / GWIS · GlobFire',
      url: index.url,
      ha: buf.getUint32(p + 4, true),
      start: day(buf.getUint16(p + 8, true)),
      end: day(buf.getUint16(p + 10, true)),
      lon: x - 0.5 + buf.getUint16(p + 12, true) / 65535,
      lat: y - 0.5 + buf.getUint16(p + 14, true) / 65535,
      file: '',
      steps: outline ? 1 : 0,
      rings: outline?.rings,
      notes:
        'Satellite-derived event. Country estimated from a representative point. ' +
        (outline
          ? 'Simplified exterior rings may omit islands and holes.'
          : 'Point only. The full perimeter is in the annual source file.'),
    }
  }
  const sample: Entry[] = []
  const pos = new Map<number, number>()
  for (let i = 0; i < off; i++) {
    const id = buf.getUint32(i * 16, true)
    if (byId.has(String(id))) {
      pos.set(id, i)
      sample.push(read(i))
    }
  }
  const find = (id: string) => {
    const key = Number(id)
    if (!Number.isInteger(key)) return
    if (pos.has(key)) return read(pos.get(key)!)
    for (let i = 0; i < off; i++) if (buf.getUint32(i * 16, true) === key) return read(i)
  }
  function filter(code: string, min: number, query: string, cell: number, onlyOutlines: boolean, order: string) {
    const region = cc.indexOf(code),
      q = query.replace(/^#/, ''),
      count = new Uint32Array(data.grid.length)
    const indices = new Uint32Array(off)
    let length = 0
    for (let i = 0; i < off; i++) {
      if ((code && countries[i] !== region) || buf.getUint32(i * 16 + 4, true) < min) continue
      if (onlyOutlines && !pos.has(buf.getUint32(i * 16, true))) continue
      if (q && !String(buf.getUint32(i * 16, true)).includes(q)) continue
      count[cells[i]]++
      if (cell === -1 || cells[i] === cell) indices[length++] = i
    }
    const ids = indices.subarray(0, length)
    const rank =
      order === 'date' ? (i: number) => buf.getUint16(i * 16 + 8, true) : (i: number) => buf.getUint32(i * 16 + 4, true)
    ids.sort((i, j) => rank(j) - rank(i))
    const grid: WorldYear['grid'] = []
    data.grid.forEach(([x, y], i) => {
      if (count[i]) grid.push([x, y, count[i]])
    })
    return { grid, length, at: (i: number) => read(ids[i]) }
  }
  return { info, years: index.years, grid: data.grid, regions, sample, filter, find }
}
export type Registry = Awaited<ReturnType<typeof worldYear>>

export function series(steps: Step[], delivery = false) {
  const t = steps.map((s) => Date.parse(delivery ? s.delivered! : s.time))
  return steps.map((s, i) => {
    const hours = (t[i] - t[0]) / 3600000
    const gap = i ? (t[i] - t[i - 1]) / 3600000 : 0
    const rate = gap > 0 ? (s.ha - steps[i - 1].ha) / gap : 0
    return { hours, gap, ha: s.ha, rate, time: delivery ? s.delivered! : s.time }
  })
}
