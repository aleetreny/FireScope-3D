/// <reference lib="webworker" />
import { annualCount, DATED, HEAT, prepareEvidence, studyFlags } from './evidence'
// The combined corpus off the main thread: loads each register once, clusters what the map shows
// and answers list, search and record queries. Every answer refers to records by a numeric ref.
import Supercluster from 'supercluster'
import { inside } from './map/geo'
import {
  effisEntry,
  europeanIndex,
  folders,
  gofer,
  goferEntry,
  incidents,
  json,
  ourense,
  plain,
  research,
  setBase,
  unzip,
  type Entry,
  type Point,
  type Scar,
  type World,
} from './data'
import type { CorpusFilter, Hist, LayerId, ListRow, Request, Response, ViewResult } from './corpus'
import { CompactClusterIndex, expandedStore, looksLikeExpandedId, type ExpandedSearchHit } from './expanded'
import effisLookup from './effisLookup.json'
import { candidateYears, canLookup, lookupEvent, type GlobePoint } from './globfireLookup'

declare const self: DedicatedWorkerGlobalScope
const post = (m: Response) => self.postMessage(m)

// ---- sources: 0 research · 1 incidents · 2 EFFIS · 3 Spain · 4 GlobFire (one year) ----
let researchRows: Entry[] = []
const incidentRows: Entry[] = incidents
/** hourly California reconstructions, when published */
let goferRows: Entry[] = []
let effisRows: Scar[] = []
let effisLinks = new Map<number, string>()
let spainRows: Entry[] = []
type Register = { year: number; grid: [number, number, number][]; ids: Uint32Array; ha: Uint32Array; start: Uint16Array; end: Uint16Array; lon: Float32Array; lat: Float32Array; cc: Uint8Array; codes: string[]; outlines: Map<number, { rings: Point[][] }>; url: string }
let world: Register | undefined
let worldIndex: World | undefined

const SRC = { research: 0, incident: 1, effis: 2, spain: 3, world: 4, gofer: 5, expanded: 6, searchHit: 7 } as const
const ref = (src: number, i: number) => src * 1e7 + i
const unref = (r: number) => [Math.floor(r / 1e7), r % 1e7] as const

let expandedSlots: { sourceId: string; offset: number; count: number }[] = []
const searchRing: Entry[] = []
let searchCursor = 0

function stashSearch(row: Entry): number {
  const idx = searchCursor
  searchCursor = (searchCursor + 1) & 255
  searchRing[idx] = row
  return ref(SRC.searchHit, idx)
}

function stashExpandedSearch(hit: ExpandedSearchHit): number {
  return stashSearch({
    id: hit.id,
    name: hit.name,
    country: hit.country,
    lat: hit.lat,
    lon: hit.lon,
    start: hit.start,
    end: hit.end,
    ha: hit.ha,
    source: hit.source,
    url: '',
    steps: hit.steps,
    file: '',
    collection: 'expanded',
    sourceId: hit.sourceId,
  })
}

function expandedEntryAt(i: number): Entry | undefined {
  for (let s = 0; s < expandedSlots.length; s++) {
    const slot = expandedSlots[s]
    if (i >= slot.offset && i < slot.offset + slot.count) {
      return expandedStore.pointEntry(slot.sourceId, i - slot.offset)
    }
  }
  return undefined
}

function entry(r: number): Entry | undefined {
  const [src, i] = unref(r)
  if (src === 0) return researchRows[i]
  if (src === 1) return incidentRows[i]
  if (src === 2) return effisRows[i] && effisEntry(effisRows[i], effisLinks.get(Number(effisRows[i][0])))
  if (src === 3) return spainRows[i]
  if (src === 4 && world && i < world.ids.length) return worldEntry(i)
  if (src === 5) return goferRows[i]
  if (src === 6) return expandedEntryAt(i)
  if (src === 7) return searchRing[i]
}
const day = (y: number, d: number) => new Date(Date.UTC(y, 0, 1) + 86400000 * d).toISOString().slice(0, 10)
function worldEntry(i: number, w = world!): Entry {
  const id = w.ids[i]
  return globeEntry({
    id, year: w.year, url: w.url, country: w.codes[w.cc[i]] ?? 'ZZ',
    ha: w.ha[i], start: w.start[i], end: w.end[i], lon: w.lon[i], lat: w.lat[i],
    rings: w.outlines.get(id)?.rings,
  })
}
function globeEntry({ id, year, url, country, ha, start, end, lon, lat, rings }: GlobePoint): Entry {
  return {
    collection: 'world',
    id: String(id),
    name: 'GlobFire #' + id,
    country,
    source: 'JRC / GWIS · GlobFire',
    url,
    ha,
    start: day(year, start),
    end: day(year, end),
    lon,
    lat,
    year,
    file: '',
    steps: rings ? 1 : 0,
    rings,
    credit: 'European Commission JRC, GWIS · GlobFire (MODIS MCD64A1 C6.1)',
    notes:
      'Satellite-derived event. Country estimated from a representative point. ' +
      (rings
        ? 'Simplified exterior rings may omit islands and holes.'
        : 'Point only. The full perimeter is in the annual source file.'),
  }
}

// ---- compact point table per layer ----
interface Table {
  refs: Float64Array
  lon: Float32Array
  lat: Float32Array
  ha: Float64Array
  year: Uint16Array
  rank: Float64Array
  cc: string[]
  n: number
}
function table(n: number): Table {
  return { refs: new Float64Array(n), lon: new Float32Array(n), lat: new Float32Array(n), ha: new Float64Array(n), year: new Uint16Array(n), rank: new Float64Array(n), cc: new Array(n), n: 0 }
}
function push(t: Table, r: number, lon: number, lat: number, ha: number, yr: number, rank: number, cc: string) {
  const k = t.n++
  t.refs[k] = r
  t.lon[k] = lon
  t.lat[k] = lat
  t.ha[k] = ha
  t.year[k] = yr
  t.rank[k] = rank
  t.cc[k] = cc
}
const tables: Partial<Record<LayerId, Table>> = {}
const indexes: Partial<Record<LayerId, Supercluster | CompactClusterIndex>> = {}
const kept: Partial<Record<LayerId, Uint32Array>> = {}
let filter: CorpusFilter = { year: null, minHa: 0, country: '' }

// Tables support counts, progress and filters. Building a spatial index can take
// much longer than looking up a record, so leave it until a map query needs it.
function invalidate(id: LayerId) {
  delete indexes[id]
  delete kept[id]
}

function rebuildReplays() {
  // Dated sequences first: they lead the map and the list.
  const replay = table(researchRows.length + incidentRows.length + goferRows.length)
  researchRows.forEach((r, i) => {
    if (r.steps > 1) push(replay, ref(SRC.research, i), r.lon, r.lat, r.ha, +r.start.slice(0, 4), 1e12 + r.steps * 1e9 + r.ha, r.country)
  })
  incidentRows.forEach((r, i) => push(replay, ref(SRC.incident, i), r.lon, r.lat, r.ha, +r.start.slice(0, 4), 2e12 + r.ha, r.country))
  goferRows.forEach((r, i) => push(replay, ref(SRC.gofer, i), r.lon, r.lat, r.ha, +r.start.slice(0, 4), 1.5e12 + r.ha, r.country))
  tables.replay = replay
  invalidate('replay')
}

function rebuildScars() {
  const scar = table(researchRows.length + effisRows.length + spainRows.length)
  researchRows.forEach((r, i) => {
    if (r.steps <= 1) push(scar, ref(SRC.research, i), r.lon, r.lat, r.ha, +r.start.slice(0, 4), r.ha, r.country)
  })
  effisRows.forEach((r, i) => push(scar, ref(SRC.effis, i), r[7], r[8], r[6], +r[4].slice(0, 4), r[6], r[1]))
  spainRows.forEach((r, i) => push(scar, ref(SRC.spain, i), r.lon, r.lat, r.ha, +r.start.slice(0, 4) || 0, r.ha + (r.report ? 1e9 : 0), 'ES'))
  tables.scar = scar
  invalidate('scar')
}

function rebuildEvents(w: Register) {
  const ev = table(w.ids.length)
  for (let i = 0; i < w.ids.length; i++) push(ev, ref(SRC.world, i), w.lon[i], w.lat[i], w.ha[i], w.year, w.ha[i], w.codes[w.cc[i]])
  tables.event = ev
}

function rebuildExpandedTable() {
  invalidate('expanded')
  const manifest = expandedStore.getManifest()
  if (!manifest || !expandedStore.hasAnyPoints()) {
    expandedSlots = []
    delete tables.expanded
    return
  }
  const allow = filter.expandedSources?.length ? new Set(filter.expandedSources) : null
  const active: { sourceId: string; pts: NonNullable<ReturnType<typeof expandedStore.getLoadedSource>> }[] = []
  let total = 0
  for (const sm of manifest.sources) {
    if (allow && !allow.has(sm.id)) continue
    const pts = expandedStore.getLoadedSource(sm.id)
    if (!pts) continue
    active.push({ sourceId: sm.id, pts })
    total += pts.count
  }
  const ex = table(total)
  const slots: { sourceId: string; offset: number; count: number }[] = []
  const codes = manifest.countries
  let offset = 0
  for (const { sourceId, pts } of active) {
    slots.push({ sourceId, offset, count: pts.count })
    const { lon, lat, ha, year, cc } = pts
    for (let i = 0; i < pts.count; i++) {
      push(ex, ref(SRC.expanded, offset + i), lon[i], lat[i], ha[i], year[i], ha[i], codes[cc[i]] ?? '')
    }
    offset += pts.count
  }
  expandedSlots = slots
  tables.expanded = ex
}

let siteRoot = ''
let evidence: Awaited<ReturnType<typeof prepareEvidence>> | undefined
function matchesEvidence(r: number) {
  const required = filter.evidence
  if (!required) return true
  if (!evidence) return false
  const [src, i] = unref(r)
  let flags = 0
  if (src === SRC.world) {
    if (world?.year !== evidence.year) return false
    flags = evidence.world?.[i] ?? 0
  } else if (src === SRC.effis) flags = evidence.slices.get('effis')?.[i] ?? 0
  else if (src === SRC.expanded) {
    for (const slot of expandedSlots) {
      if (i < slot.offset || i >= slot.offset + slot.count) continue
      flags = evidence.slices.get(slot.sourceId)?.[i - slot.offset] ?? 0
      break
    }
  } else if (src === SRC.research) {
    const row = researchRows[i]
    flags = studyFlags(row.id) | (row.steps > 1 ? DATED : 0)
  } else if (src === SRC.gofer) flags = studyFlags(goferRows[i].id)
  else if (src === SRC.incident) flags = DATED | (incidentRows[i].source.includes('FIRMS') ? HEAT : 0)
  return (flags & required) === required
}

const keep = (t: Table, k: number) =>
  t.ha[k] >= filter.minHa && (!filter.country || t.cc[k] === filter.country) &&
  (filter.year == null || t.year[k] === filter.year) && matchesEvidence(t.refs[k])

function ensureIndexes(layers: LayerId[]) {
  for (const id of layers) {
    if (id === 'event' && world && !tables.event) rebuildEvents(world)
    const t = tables[id]
    if (!t || indexes[id]) continue
    if (id === 'expanded') {
      // Zero-GC typed-array spatial grid for 684k+ regional archive points (~2.7 MB RAM vs >300 MB for GeoJSON Supercluster).
      const ids: number[] = []
      for (let k = 0; k < t.n; k++) {
        if (!keep(t, k) || !Number.isFinite(t.lon[k]) || !Number.isFinite(t.lat[k])) continue
        ids.push(k)
      }
      const keptArr = Uint32Array.from(ids)
      indexes[id] = new CompactClusterIndex(t.lon, t.lat, t.ha, keptArr, 60, 3)
      kept[id] = keptArr
      continue
    }
    const ids: number[] = []
    const pts: GeoJSON.Feature<GeoJSON.Point, { k: number; ha: number }>[] = []
    for (let k = 0; k < t.n; k++) {
      if (!keep(t, k) || !Number.isFinite(t.lon[k]) || !Number.isFinite(t.lat[k])) continue
      ids.push(k)
      pts.push({ type: 'Feature', properties: { k, ha: t.ha[k] }, geometry: { type: 'Point', coordinates: [t.lon[k], t.lat[k]] } })
    }
    const index = new Supercluster<{ k: number; ha: number }, { ha: number }>({
      radius: id === 'replay' ? 46 : id === 'scar' ? 54 : 62,
      maxZoom: id === 'event' ? 12 : 13,
      minPoints: id === 'replay' ? 2 : 3,
      map: (p) => ({ ha: p.ha }),
      reduce: (a, p) => {
        a.ha += p.ha
      },
    })
    index.load(pts)
    indexes[id] = index as unknown as Supercluster
    kept[id] = Uint32Array.from(ids)
  }
}

function histogram(): Hist {
  const out: Hist = {}
  for (const id of ['replay', 'scar', 'expanded'] as LayerId[]) {
    const t = tables[id]
    if (!t) continue
    const h: Record<number, number> = {}
    for (let k = 0; k < t.n; k++) {
      if (t.ha[k] < filter.minHa || (filter.country && t.cc[k] !== filter.country) || !t.year[k] || !matchesEvidence(t.refs[k])) continue
      h[t.year[k]] = (h[t.year[k]] ?? 0) + 1
    }
    out[id] = h
  }
  if (worldIndex) out.event = Object.fromEntries(worldIndex.years.map((y) => [y.year, filter.evidence ? annualCount(y.year, filter.evidence) : y.count]))
  return out
}

function inBox(lon: number, lat: number, [w, s, e, n]: number[]) {
  if (lat < s || lat > n) return false
  return w <= e ? lon >= w && lon <= e : lon >= w || lon <= e
}

function view(bbox: [number, number, number, number], zoom: number, layers: LayerId[], limit: number): ViewResult {
  ensureIndexes(layers)
  const z = Math.max(0, Math.floor(zoom))
  const out: ViewResult = { clusters: {}, counts: {}, list: [] }
  const rows: { r: number; rank: number; layer: LayerId }[] = []
  for (const id of layers) {
    const index = indexes[id],
      t = tables[id],
      ids = kept[id]
    if (!index || !t || !ids) continue
    const feats = index.getClusters(bbox, z)
    const packed: ViewResult['clusters'][LayerId] = []
    for (const f of feats) {
      const [lon, lat] = f.geometry.coordinates
      const p = f.properties as { cluster?: boolean; cluster_id?: number; point_count?: number; ha: number; k?: number }
      if (p.cluster) packed.push([lon, lat, p.point_count!, p.ha, p.cluster_id!, -1, ''])
      else {
        const e = entry(t.refs[p.k!])
        packed.push([lon, lat, 1, p.ha, -1, t.refs[p.k!], e ? e.name : '', e ? e.start.slice(0, 10) : ''])
      }
    }
    out.clusters[id] = packed
    // The list follows the view: all kept records inside it, best first.
    let count = 0
    for (let j = 0; j < ids.length; j++) {
      const k = ids[j]
      if (!inBox(t.lon[k], t.lat[k], bbox)) continue
      count++
      const rank = t.rank[k] + (id === 'replay' ? 3e12 : 0)
      if (rows.length < limit || rank > rows[rows.length - 1].rank) {
        rows.push({ r: t.refs[k], rank, layer: id })
        if (rows.length > limit * 2) {
          rows.sort((a, b) => b.rank - a.rank)
          rows.length = limit
        }
      }
    }
    out.counts[id] = count
  }
  rows.sort((a, b) => b.rank - a.rank)
  out.list = rows.slice(0, limit).map(({ r, layer }) => listRow(r, layer)!).filter(Boolean)
  return out
}
function listRow(r: number, layer: LayerId): ListRow | undefined {
  const e = entry(r)
  if (!e) return
  const hasPosition = Number.isFinite(e.lon) && Number.isFinite(e.lat)
  return { ref: r, layer, id: e.id, name: e.name, country: e.country, start: e.start, end: e.end, ha: e.ha, steps: e.steps, collection: e.collection, source: e.source, report: !!e.report, sequence: e.sequence, year: e.year, incident: e.incident, location: e.location, lon: e.lon, lat: e.lat, sourceId: e.sourceId, hasPosition }
}

// ---- search: names, places, tags, aliases and IDs across loaded registers + on-demand expanded index ----
// Filter inside each register before ranking. The expanded lookup uses canonical IDs,
// never the search shard's row number. A new kept array invalidates this cache.
const eligibleIds = new WeakMap<Uint32Array, Set<string>>()
function filteredArchives() {
  ensureIndexes(['expanded'])
  const ids = kept.expanded
  if (!ids) return new Set<string>()
  const cached = eligibleIds.get(ids)
  if (cached) return cached
  const allowed = new Set<string>()
  for (const k of ids) {
    const row = expandedEntryAt(k)
    if (row) allowed.add(row.id)
  }
  eligibleIds.set(ids, allowed)
  return allowed
}

// Plain 4-digit queries are commonly years. #123 or GlobFire 123 makes
// shorter IDs explicit. Never load an entire annual register for a keystroke.
async function searchGlobe(q: string) {
  const match = /^(?:(?:globfire\s*#?\s*|#)([1-9]\d{0,7})|([1-9]\d{4,7}))$/i.exec(q.trim())
  if (!match) return
  const id = Number(match[1] ?? match[2])
  if (world) {
    const index = world.ids.indexOf(id)
    if (index !== -1) return worldEntry(index)
  }
  for (const year of candidateYears(base, id)) {
    const event = await lookupEvent(base, year, id).catch(() => undefined)
    if (event) return globeEntry(event.point)
  }
}

async function search(q: string, layers?: LayerId[], limit = 28): Promise<ListRow[]> {
  const allowed = (r: number, layer: LayerId) => {
    if (!layers) return true
    if (!filter.evidence || !layers.includes(layer) || !matchesEvidence(r)) return false
    const row = entry(r)
    return !!row && row.ha >= filter.minHa && (!filter.country || row.country === filter.country)
      && (!filter.year || +row.start.slice(0, 4) === filter.year)
  }
  // A prefixed ID is unambiguous. Skip unrelated regional shards and the
  // catalogue text scan when we can answer it directly.
  const explicit = !layers && /^(?:globfire\s*#?\s*|#)[1-9]\d{0,7}$/i.test(q.trim())
  if (explicit) {
    const hit = await searchGlobe(q)
    if (hit) {
      const row = listRow(stashSearch(hit), 'event')
      if (row) return [row]
    }
  }
  const fullPlain = plain(q).trim()
  const keys = fullPlain.split(/\s+/).filter(Boolean)
  if (!keys.length) return []
  const hits: { row: ListRow; score: number }[] = []
  const seenIds = new Set<string>()
  const rawHits: { r: number; layer: LayerId; score: number }[] = []
  const add = (r: number, layer: LayerId, id: string, text: string, weight: number) => {
    const t = plain(text)
    if (!keys.every((k) => t.includes(k)) || !allowed(r, layer)) return
    const exactId = plain(id) === fullPlain ? 35 : 0
    const starts = t.startsWith(keys[0]) ? 2 : 0
    rawHits.push({ r, layer, score: weight + starts + exactId })
  }
  researchRows.forEach((e, i) => add(ref(SRC.research, i), e.steps > 1 ? 'replay' : 'scar', e.id, [e.name, e.id, e.source, e.tags?.join(' '), e.start.slice(0, 4), e.country].join(' '), 10 + (e.steps > 1 ? 5 : 0)))
  incidentRows.forEach((e, i) => add(ref(SRC.incident, i), 'replay', e.id, [e.name, e.id, e.location, 'replay 3d'].join(' '), 20))
  goferRows.forEach((e, i) => add(ref(SRC.gofer, i), 'replay', e.id, [e.name, e.id, e.location, e.source, 'hourly usa united states', e.start.slice(0, 4)].join(' '), 16))
  spainRows.forEach((e, i) => add(ref(SRC.spain, i), 'scar', e.id, [e.name, e.id, e.source, e.tags?.join(' '), e.start.slice(0, 4)].join(' '), 4 + (e.report ? 2 : 0)))
  for (let i = 0; i < effisRows.length && rawHits.length < 4000; i++) {
    const r = effisRows[i]
    add(ref(SRC.effis, i), 'scar', 'effis-' + r[0], r[2] + ' ' + r[3] + ' effis-' + r[0] + ' ' + r[4].slice(0, 4), 3 + Math.min(2, Math.log10(1 + r[6]) / 2))
  }
  if (world && /^#?\d{3,}$/.test(q.trim())) {
    const id = q.trim().replace('#', '')
    for (let i = 0; i < world.ids.length; i++) if (String(world.ids[i]).startsWith(id)) {
      if (!allowed(ref(SRC.world, i), 'event')) continue
      rawHits.push({ r: ref(SRC.world, i), layer: 'event', score: String(world.ids[i]) === id ? 30 : 1 })
      if (rawHits.length > 4000) break
    }
  }
  rawHits.sort((a, b) => b.score - a.score)
  for (const h of rawHits.slice(0, limit)) {
    const row = listRow(h.r, h.layer)
    if (!row || seenIds.has(row.id)) continue
    seenIds.add(row.id)
    hits.push({ row, score: h.score })
  }

  // On-demand search over the 9 expanded archives (isolated so failures never affect existing hits)
  const eligible = layers && layers.includes('expanded') && filter.evidence ? filteredArchives() : undefined
  const [expHits, globalHit] = await Promise.all([
    layers && !eligible?.size ? [] : expandedStore.search(q, limit, eligible).catch(() => []),
    layers || explicit ? undefined : searchGlobe(q),
  ])
  if (globalHit && !seenIds.has(globalHit.id)) {
    seenIds.add(globalHit.id)
    const row = listRow(stashSearch(globalHit), 'event')
    if (row) hits.push({ row, score: 30 })
  }
  for (const eh of expHits) {
    if (seenIds.has(eh.id)) continue
    seenIds.add(eh.id)
    const r = stashExpandedSearch(eh)
    hits.push({
      score: eh.score,
      row: {
        ref: r,
        layer: 'expanded',
        id: eh.id,
        name: eh.name,
        country: eh.country,
        start: eh.start,
        end: eh.end,
        ha: eh.ha,
        steps: eh.steps,
        collection: 'expanded',
        source: eh.source,
        report: false,
        lon: eh.lon,
        lat: eh.lat,
        sourceId: eh.sourceId,
        hasPosition: eh.hasPosition,
      },
    })
  }

  hits.sort((a, b) => b.score - a.score || b.row.ha - a.row.ha)
  return hits.slice(0, limit).map((h) => h.row)
}

// ---- loading ----
let base = ''
let studies: Promise<Entry[]> | undefined
function readStudies() {
  if (!studies) {
    studies = research()
    studies.catch(() => { studies = undefined })
  }
  return studies
}
const loaded = new Set<string>()
const loading = new Map<string, Promise<void>>()
function load(name: 'research' | 'effis' | 'spain' | 'world' | 'expanded', year?: number, sources?: string[]): Promise<void> {
  if (name === 'expanded') {
    const wanted = sources?.length ? [...new Set(sources)].sort() : []
    const key = 'expanded:' + (wanted.length ? wanted.join(',') : 'all')
    const manifest = expandedStore.getManifest()
    const alreadyLoaded =
      loaded.has(key) ||
      loaded.has('expanded:all') ||
      (wanted.length > 0 && !!manifest && wanted.every((s) => !!expandedStore.getLoadedSource(s)))
    if (alreadyLoaded) {
      if (!tables.expanded) rebuildExpandedTable()
      return Promise.resolve()
    }
    if (!loading.has(key)) {
      const task = (async () => {
        post({ type: 'progress', name: 'expanded', state: 'loading' })
        await expandedStore.loadPoints(wanted.length ? wanted : undefined)
        loaded.add(key)
        rebuildExpandedTable()
        post({ type: 'progress', name: 'expanded', state: 'ready', hist: histogram(), totals: totals() })
      })()
      loading.set(key, task)
      task
        .catch((e) => {
          post({ type: 'progress', name: 'expanded', state: 'error', message: String(e?.message ?? e) })
        })
        .finally(() => {
          if (loading.get(key) === task) loading.delete(key)
        })
    }
    return loading.get(key)!
  }
  if (name === 'world') return register(year!).then(() => undefined)
  const key = name
  if (loaded.has(key)) return Promise.resolve()
  if (!loading.has(key)) {
    const task = (async () => {
      post({ type: 'progress', name, year, state: 'loading' })
      if (name === 'research') {
        const [rows, hourly] = await Promise.all([readStudies(), gofer().catch(() => [])])
        researchRows = rows
        goferRows = hourly.map(goferEntry)
        rebuildReplays()
      }
      if (name === 'effis') {
        const [rows, europe] = await Promise.all([json<Scar[]>('effis/index.json'), europeanIndex()])
        effisLinks = new Map(europe.filter((r) => r.effisId).map((r) => [r.effisId!, r.id]))
        effisRows = rows
      }
      if (name === 'spain') {
        const rows = await json<Entry[]>('spain-atlas/index.json')
        spainRows = rows.map((r) => ({ ...r, collection: 'spain', file: r.file ? folders.spain + r.file : '' }))
      }
      // EFFIS rows in the Spanish register duplicate the EFFIS points: they stay reachable by ID only.
      if (name === 'spain') spainMap()
      rebuildScars()
      loaded.add(key)
      post({ type: 'progress', name, year, state: 'ready', hist: histogram(), totals: totals() })
    })()
    loading.set(key, task)
    task.catch((e) => {
      post({ type: 'progress', name, year, state: 'error', message: String(e?.message ?? e) })
    }).finally(() => loading.delete(key))
  }
  return loading.get(key)!
}
let spainDup = new Map<string, Entry>()
function spainMap() {
  // keep only the Spanish records that are not EFFIS copies on the map
  if (!spainRows.length) return
  const all = spainRows
  spainDup = new Map(all.filter((r) => r.id.startsWith('es-effis-')).map((r) => [r.id, r]))
  if (spainDup.size) spainRows = all.filter((r) => !r.id.startsWith('es-effis-'))
}
function totals() {
  const manifest = expandedStore.getManifest()
  return {
    replay: tables.replay?.n ?? 0,
    scar: tables.scar?.n ?? 0,
    event: world?.ids.length ?? 0,
    effis: effisRows.length,
    spain: spainRows.length + spainDup.size,
    research: researchRows.length,
    hourly: goferRows.length,
    worldYear: world?.year,
    expanded: tables.expanded?.n ?? manifest?.total,
    expandedBySource: manifest ? Object.fromEntries(manifest.sources.map((s) => [s.id, s.count])) : undefined,
  }
}
async function binary(file: string) {
  const r = await fetch(base + file)
  if (!r.ok) throw Error('Could not retrieve ' + file)
  return unzip(await r.arrayBuffer())
}
// Share in-flight downloads only. Records keep their own register through subsequent
// requests for geometry and dates, even if the user switches to another year.
const pendingYears = new Map<number, Promise<Register>>()
let requestedYear: number | undefined
async function register(year: number): Promise<Register> {
  const changed = requestedYear !== year
  requestedYear = year
  if (world?.year === year) {
    if (changed) post({ type: 'progress', name: 'world', year, state: 'ready', hist: histogram(), totals: totals() })
    return world
  }
  const pending = pendingYears.get(year)
  if (changed || !pending) post({ type: 'progress', name: 'world', year, state: 'loading' })
  if (pending) return pending
  const task = loadWorld(year)
  pendingYears.set(year, task)
  try {
    const data = await task
    if (requestedYear === year) {
      world = data
      // The register alone is sufficient for direct lookups and cell hints.
      delete tables.event
      invalidate('event')
      post({ type: 'progress', name: 'world', year, state: 'ready', hist: histogram(), totals: totals() })
    }
    return data
  } catch (e) {
    if (requestedYear === year) post({ type: 'progress', name: 'world', year, state: 'error', message: String(e) })
    throw e
  } finally {
    pendingYears.delete(year)
  }
}

let worldCatalog: Promise<[World, string[]]> | undefined
async function loadWorld(year: number): Promise<Register> {
  if (!worldCatalog) {
    worldCatalog = Promise.all([json<World>('global-atlas/index.json'), json<string[]>('geography/countries.json')])
    worldCatalog.catch(() => { worldCatalog = undefined })
  }
  const [[index, codes], data, points, geocodes] = await Promise.all([
    worldCatalog,
    json<{ grid: [number, number, number][]; events: { id: string; rings: Point[][] }[] }>('global-atlas/' + year + '.json'),
    binary('points/' + year + '.bin'),
    binary('countries/' + year + '.bin'),
  ])
  worldIndex = index
  const info = worldIndex.years.find((y) => y.year === year)
  const n = points.byteLength / 16
  if (!info || n !== info.count || geocodes.byteLength !== n) throw Error('The annual event register and map do not match.')
  const buf = new DataView(points)
  const w = {
    year,
    grid: data.grid,
    ids: new Uint32Array(n),
    ha: new Uint32Array(n),
    start: new Uint16Array(n),
    end: new Uint16Array(n),
    lon: new Float32Array(n),
    lat: new Float32Array(n),
    cc: new Uint8Array(geocodes),
    codes,
    outlines: new Map(data.events.map((e) => [Number(e.id), { rings: e.rings }])),
    url: worldIndex.url,
  }
  let i = 0
  for (const [x, y, count] of data.grid)
    for (let j = 0; j < count; j++, i++) {
      const p = i * 16
      w.ids[i] = buf.getUint32(p, true)
      w.ha[i] = buf.getUint32(p + 4, true)
      w.start[i] = buf.getUint16(p + 8, true)
      w.end[i] = buf.getUint16(p + 10, true)
      w.lon[i] = x - 0.5 + buf.getUint16(p + 12, true) / 65535
      w.lat[i] = y - 0.5 + buf.getUint16(p + 14, true) / 65535
    }
  if (i !== n) throw Error('The annual event register and map do not match.')
  return w
}

// A → B → A may revisit a file while its first request is still in flight.
// Keep one decoded year per product. A late response serves its caller but
// must not evict the active year's bytes, or be reused after an error.
function annualFile<T>(read: (year: number) => Promise<T>) {
  const pending = new Map<number, Promise<T>>()
  let current: { year: number; value: T } | undefined
  return (year: number) => {
    if (current?.year === year) return Promise.resolve(current.value)
    let job = pending.get(year)
    if (!job) {
      job = read(year).then((value) => {
        if (requestedYear === year) current = { year, value }
        return value
      }).finally(() => pending.delete(year))
      pending.set(year, job)
    }
    return job
  }
}

type Annual = { bytes: Uint8Array; offsets: Uint32Array }
// ---- full GlobFire perimeters: atlas/shapes/{year}.bin, fetched only when one record is opened ----
const loadShapes = annualFile(async (year) => {
  const r = await fetch(base + 'shapes/' + year + '.bin')
  if (!r.ok) throw Error('No perimeter file for ' + year)
  const bytes = new Uint8Array(await unzip(await r.arrayBuffer()))
  if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'FLA1') throw Error('Unknown perimeter format')
  const count = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, true)
  const offsets = new Uint32Array(count)
  let p = 8
  const varint = () => {
    let v = 0,
      scale = 1,
      b = 0
    do {
      b = bytes[p++]
      v += (b & 127) * scale
      scale *= 128
    } while (b & 128 && p < bytes.length)
    return v
  }
  for (let i = 0; i < count; i++) {
    offsets[i] = p
    const rings = varint()
    if (!rings) {
      // read the length first: `p += varint()` would lose the bytes the varint itself advanced
      const skip = varint()
      p += skip
      continue
    }
    for (let k = 0; k < rings; k++) {
      varint()
      varint()
      const h = varint()
      p += Math.ceil((h - (h % 2) + 4) / 4)
    }
  }
  if (p > bytes.length) throw Error('Truncated perimeter file')
  return { bytes, offsets }
})

// ---- cell burn dates (FLC1) and FIRMS days (FLH1), fetched only when one record is opened ----
const loadDays = annualFile(year => readAnnual('days', year))
const loadSignals = annualFile(year => readAnnual('signals', year))
async function readAnnual(kind: 'days' | 'signals', year: number): Promise<Annual> {
  const r = await fetch(base + kind + '/' + year + '.bin')
  if (!r.ok) throw Error('No ' + kind + ' file for ' + year)
  const bytes = new Uint8Array(await unzip(await r.arrayBuffer()))
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])
  if (magic !== (kind === 'days' ? 'FLC1' : 'FLH1')) throw Error('Unknown ' + kind + ' format')
  const count = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, true)
  const offsets = new Uint32Array(count + 1)
  if (kind === 'days') {
    // one varuint size per event, then the day bytes of every event in register order
    let p = 8
    const sizes = new Uint32Array(count)
    for (let i = 0; i < count; i++) {
      let v = 0, scale = 1, b = 0
      do {
        b = bytes[p++]
        v += (b & 127) * scale
        scale *= 128
      } while (b & 128)
      sizes[i] = v
    }
    offsets[0] = p
    for (let i = 0; i < count; i++) offsets[i + 1] = offsets[i] + sizes[i]
  } else {
    // one row count per event, then 10-byte rows in register order
    offsets[0] = 8 + count
    for (let i = 0; i < count; i++) offsets[i + 1] = offsets[i] + bytes[8 + i] * 10
  }
  if (offsets[count] > bytes.length) throw Error('Truncated ' + kind + ' file')
  return { bytes, offsets }
}
/** Cells of a decoded outline, south to north then west to east, from its vertical edge crossings. */
function scanCells(rows: Map<number, number[]>) {
  const xy: number[] = []
  for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    const xs = rows.get(y)!.sort((a, b) => a - b)
    for (let j = 0; j + 1 < xs.length; j += 2) for (let x = xs[j]; x < xs[j + 1]; x++) xy.push(x, y)
  }
  return Int32Array.from(xy)
}

// The exceptional WKB records use unwrapped display rings. Match grid.seam_cells:
// test native centres on both sides of 180° and retain native (y, x) date order.
function seamCells(rings: Point[][], anchor: number) {
  let w = Infinity, e = -Infinity, s = Infinity, n = -Infinity
  for (const ring of rings) for (const [x, y] of ring) {
    w = Math.min(w, x)
    e = Math.max(e, x)
    s = Math.min(s, y)
    n = Math.max(n, y)
  }
  const xy: number[] = []
  if (e - w > 1 || n - s > 1) return new Int32Array()
  for (let y = Math.floor(240 * s); y < Math.ceil(240 * n); y++) {
    const lat = (y + 0.5) / 240
    const scale = 240 * Math.cos(lat * Math.PI / 180)
    for (const shift of [-360, 0, 360]) {
      for (let x = Math.floor((w + shift) * scale); x < Math.ceil((e + shift) * scale); x++) {
        const lon = (x + 0.5) / scale
        if (lon >= -180 && lon < 180 && inside([lon + 360 * Math.round((anchor - lon) / 360), lat], rings)) xy.push(x, y)
      }
    }
  }
  return Int32Array.from(xy)
}

/** Decode one record's MODIS cell boundary: chain codes on the sinusoidal 1/240° grid, corners only.
 * With `rows`, every vertical unit edge is also saved by its lower row, for the cell scan. */
function shapeAt(bytes: Uint8Array, rows: Map<number, number[]>): Point[][] | undefined {
  let p = 0
  const varint = () => {
    let v = 0,
      scale = 1,
      b = 0
    do {
      b = bytes[p++]
      v += (b & 127) * scale
      scale *= 128
    } while (b & 128)
    return v
  }
  const zz = (u: number) => (u % 2 ? -(u + 1) / 2 : u / 2)
  const ll = (x: number, y: number): Point => {
    const lat = y / 240
    return [+(x / (240 * Math.cos((lat * Math.PI) / 180))).toFixed(6), +lat.toFixed(6)]
  }
  const count = varint()
  if (!count) return undefined
  const rings: Point[][] = []
  let sx = 0,
    sy = 0
  for (let k = 0; k < count; k++) {
    sx += zz(varint())
    sy += zz(varint())
    const h = varint()
    const edges = h - (h % 2) + 4
    let x = sx,
      y = sy,
      prev = -1
    const ring: Point[] = [ll(x, y)]
    for (let e = 0; e < edges; e++) {
      const d = (bytes[p + (e >> 2)] >> ((e & 3) * 2)) & 3
      if (e && d !== prev) ring.push(ll(x, y))
      if (d === 1 || d === 3) {
        const row = d === 1 ? y : y - 1
        const xs = rows.get(row)
        if (xs) xs.push(x)
        else rows.set(row, [x])
      }
      if (d === 0) x++
      else if (d === 1) y++
      else if (d === 2) x--
      else y--
      prev = d
    }
    p += Math.ceil(edges / 4)
    ring.push(ring[0])
    rings.push(ring)
  }
  return rings
}

// date uncertainty of every event of a year (FEQ1, see atlas/event-quality/README.txt)
const loadQuality = annualFile(async (year) => {
  const buf = await binary('event-quality/' + year + '.bin')
  const v = new DataView(buf)
  if (String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)) !== 'FEQ1') throw Error('Unknown date-quality format')
  const n = v.getUint32(4, true)
  if (buf.byteLength < 8 + 7 * n) throw Error('Truncated date-quality file')
  return { n, v: new DataView(buf, 8) }
})
function qualityAt(v: DataView, n: number, i: number): Entry['dateQA'] {
  const median = v.getUint8(i)
  if (median === 255) return null
  const p95 = v.getUint8(n + i),
    max = v.getUint8(2 * n + i),
    relabeled = v.getUint16(3 * n + 2 * i, true),
    shortened = v.getUint16(5 * n + 2 * i, true)
  return { median: median / 2, p95, max, relabeled: relabeled === 65535 ? 0 : relabeled, shortened: shortened === 65535 ? 0 : shortened }
}

// Both storage layouts feed exactly the same geometry, date and thermal decoders.
// Copy the day bytes so one open record never retains an entire file or block.
function completeEvent(row: Entry, shape: Uint8Array, days?: Uint8Array, signals?: Uint8Array, quality?: Entry['dateQA']) {
  const rows = new Map<number, number[]>()
  const native = shapeAt(shape, rows)
  const rings = native ?? row.rings
  if (!rings?.length) return row
  row.rings = rings
  row.steps = 1
  row.notes = 'Satellite-derived event. MODIS 500 m burned cells as mapped, holes and separate parts included. Country estimated from a representative point.'
  if (quality !== undefined) row.dateQA = quality
  if (days?.length) {
    const xy = native ? scanCells(rows) : seamCells(rings, row.lon)
    if (xy.length === days.length * 2) row.chronicle = { xy, d: days.slice() }
  }
  if (signals) {
    // Kept when empty: no detection inside the perimeter, unlike a missing file.
    row.signals = []
    const dv = new DataView(signals.buffer, signals.byteOffset, signals.byteLength)
    for (let o = 0; o < signals.length; o += 10) {
      const frp = dv.getUint16(o + 8, true)
      row.signals.push([signals[o], signals[o + 1], dv.getUint16(o + 2, true), dv.getUint16(o + 4, true), dv.getUint16(o + 6, true), frp === 65535 ? null : frp])
    }
  }
  return row
}

// Deep links need one record, not the globe's spatial index. Each authenticated
// block includes the same European sequence links as load('effis').
async function lookupScar(key: string): Promise<Entry | undefined> {
  const part = Number(key) % effisLookup.hashes.length
  const url = new URL('../../' + effisLookup.edition + '/atlas/effis-lookup/' + part + '.json.gz', base)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 3500)
  try {
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) throw Error('Missing EFFIS lookup')
    const bytes = await unzip(await response.arrayBuffer())
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    if (Array.from(digest, b => b.toString(16).padStart(2,'0')).join('') !== effisLookup.hashes[part])
      throw Error('EFFIS lookup checksum mismatch')
    const rows: [Scar, string | null][] = JSON.parse(new TextDecoder().decode(bytes))
    const found = rows.find(([r]) => r[0] === key)
    return found && effisEntry(found[0], found[1] ?? undefined)
  } finally {
    clearTimeout(timeout)
  }
}

async function record(id: string, year?: number): Promise<Entry | undefined> {
  const hit = researchRows.find((r) => r.id === id) ?? incidentRows.find((r) => r.id === id) ?? goferRows.find((r) => r.id === id)
  if (hit) return hit
  if (id === ourense.id) return ourense
  if (id.startsWith('gofer-')) {
    const row = (await gofer()).find((r) => r.id === id)
    return row && goferEntry(row)
  }
  if (id.startsWith('effis-')) {
    const key = id.slice(6)
    if (!/^[1-9]\d*$/.test(key) || !Number.isSafeInteger(Number(key))) return
    if (!loaded.has('effis') && !loading.has('effis') && base.endsWith('/' + effisLookup.parent + '/atlas/')) {
      try {
        return await lookupScar(key)
      } catch {
        // The small lookup is optional. Fall back to the pinned catalogues if
        // it is unavailable or corrupt, without accepting an unverified row.
      }
    }
    await load('effis')
    const i = effisRows.findIndex((r) => r[0] === key)
    return i >= 0 ? entry(ref(SRC.effis, i)) : undefined
  }
  if (id.startsWith('es-')) {
    await load('spain')
    return spainDup.get(id) ?? spainRows.find((r) => r.id === id)
  }
  if (/^\d+$/.test(id)) {
    const key = Number(id)
    if (!Number.isSafeInteger(key) || key < 1 || key > 0xffffffff) return
    if (!year) {
      const candidates = candidateYears(base, key)
      if (candidates.length) {
        // A retryable error for one candidate must not hide the other year's result.
        let failure: unknown
        for (const candidate of candidates) {
          try {
            const row = await record(id, candidate)
            if (row) return row
          } catch (error) { failure = error }
        }
        if (failure) throw failure
        return
      }
    }
    const y = year ?? world?.year
    if (!y) return
    const direct = canLookup(base, y)
    if (direct) {
      try {
        const event = await lookupEvent(base, y, key)
        if (!event) return
        const row = completeEvent(globeEntry(event.point), event.shape, event.days, event.signals, qualityAt(event.quality, 1, 0))
        if (!row.chronicle && event.days.length) throw Error('GlobFire cell count mismatch')
        return row
      } catch {
        // Missing, slow, damaged or incompatible blocks fall back to annual files.
      }
    }
    // A slow lookup must never switch the active map back to an older year.
    const data = direct ? (world?.year === y ? world : await (pendingYears.get(y) ?? loadWorld(y))) : await register(y)
    const i = data.ids.indexOf(key)
    if (i < 0) return
    const row = worldEntry(i, data)
    try {
      const [s, days, signals, qa] = await Promise.all([
        loadShapes(y),
        loadDays(y).catch(() => undefined),
        loadSignals(y).catch(() => undefined),
        loadQuality(y).catch(() => undefined),
      ])
      const n = data.ids.length
      if (s.offsets.length !== n) throw Error('Perimeter file does not match the register')
      const slice = (file?: Annual) => file?.offsets.length === n + 1
        ? file.bytes.subarray(file.offsets[i], file.offsets[i + 1]) : undefined
      return completeEvent(row, s.bytes.subarray(s.offsets[i], s.offsets[i + 1]),
        slice(days), slice(signals), qa?.n === n ? qualityAt(qa.v, n, i) : undefined)
    } catch {
      return row // Retain the simplified outline or point if the geometry file failed.
    }
  }
  // Canonical regional IDs resolve directly from their shard, even when
  // the research catalogue is absent or the explorer hasn't been opened.
  if (!looksLikeExpandedId(id)) {
    const study = (await readStudies()).find(r => r.id === id)
    if (study) return study
  }
  // On-demand direct ID lookup in the 9 expanded registers (works even when expanded layer is OFF)
  try {
    return await expandedStore.getRecord(id)
  } catch (e) {
    // Absence of the optional expanded dataset (HTTP 404) should resolve cleanly as not found.
    if (/HTTP 404/.test(String((e as Error)?.message ?? e))) return undefined
    throw e
  }
}

self.onmessage = async (ev: MessageEvent<Request & { base?: string }>) => {
  const m = ev.data
  try {
    if (m.base) {
      base = m.base
      setBase(m.base)
      // Production workers live in assets/, one level below the site root.
      // The geometry supplement ships with the app even with a remote atlas.
      const site = import.meta.env.BASE_URL === './' ? '../' : import.meta.env.BASE_URL
      siteRoot = new URL(site, self.location.href).href
      expandedStore.setBase(m.base, new URL(site + 'corrections/', self.location.href).href)
    }
    if (m.type === 'init') {
      await load('research')
      post({ type: 'reply', id: m.id, value: true })
    } else if (m.type === 'load') {
      await load(m.name, m.year, m.sources)
      post({ type: 'reply', id: m.id, value: totals() })
    } else if (m.type === 'filter') {
      const prev = filter
      filter = m.filter
      const changedEvidence = prev.evidence !== filter.evidence || prev.evidenceYear !== filter.evidenceYear
      if (changedEvidence) evidence = undefined
      const changed = changedEvidence || prev.year !== filter.year || prev.country !== filter.country || prev.minHa !== filter.minHa
      if (changed) invalidate('event')
      if (changed) {
        invalidate('replay')
        invalidate('scar')
        invalidate('expanded')
      }
      if (prev.expandedSources?.join() !== filter.expandedSources?.join()) rebuildExpandedTable()
      if (filter.evidence && !evidence) {
        // A late mask must never replace a newer filter or an annual register.
        const requested = filter
        const loaded = await prepareEvidence(siteRoot, filter.evidence, filter.evidenceYear)
        if (requested === filter) {
          if (loaded.world && world && world.year === loaded.year && loaded.world.length !== world.ids.length)
            throw Error('Wrong register size for evidence')
          evidence = loaded
          // A pan or late source load may have built an empty index during the fetch.
          for (const layer of Object.keys(tables) as LayerId[]) invalidate(layer)
        }
      }
      post({ type: 'reply', id: m.id, value: { hist: histogram(), totals: totals() } })
    } else if (m.type === 'view') {
      post({ type: 'reply', id: m.id, value: view(m.bbox, m.zoom, m.layers, m.limit) })
    } else if (m.type === 'expand') {
      ensureIndexes([m.layer])
      const index = indexes[m.layer]
      post({ type: 'reply', id: m.id, value: index ? index.getClusterExpansionZoom(m.cluster) : null })
    } else if (m.type === 'leaves') {
      ensureIndexes([m.layer])
      const index = indexes[m.layer],
        t = tables[m.layer]
      const leaves = index && t ? index.getLeaves(m.cluster, 400) : []
      let w = 180, s = 90, e = -180, n = -90
      for (const f of leaves) {
        const [x, y] = f.geometry.coordinates
        w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y)
      }
      post({ type: 'reply', id: m.id, value: leaves.length ? [w, s, e, n] : null })
    } else if (m.type === 'search') {
      post({ type: 'reply', id: m.id, value: await search(m.q, m.layers) })
    } else if (m.type === 'entry') {
      post({ type: 'reply', id: m.id, value: entry(m.ref) ?? null })
    } else if (m.type === 'record') {
      post({ type: 'reply', id: m.id, value: (await record(m.key, m.year)) ?? null })
    } else if (m.type === 'cell') {
      const data = await register(m.year)
      post({ type: 'reply', id: m.id, value: data.grid[m.cell] ?? null })
    } else if (m.type === 'extent') {
      ensureIndexes(m.layers)
      let w = 180, s = 90, e = -180, n = -90, count = 0
      for (const id of m.layers) {
        const t = tables[id], ids = kept[id]
        if (!t || !ids) continue
        for (let j = 0; j < ids.length; j++) {
          const k = ids[j]
          w = Math.min(w, t.lon[k]); e = Math.max(e, t.lon[k]); s = Math.min(s, t.lat[k]); n = Math.max(n, t.lat[k]); count++
        }
      }
      post({ type: 'reply', id: m.id, value: count ? [w, s, e, n] : null })
    } else if (m.type === 'related') {
      // research records for similarity and comparison
      post({ type: 'reply', id: m.id, value: await readStudies() })
    }
  } catch (e) {
    post({ type: 'reply', id: m.id, error: String((e as Error)?.message ?? e) })
  }
}
