// On-demand loader, direct ID resolver, and prefix-sharded search client for the 9 expanded registers.
// Everything under atlas/v2/expanded/ is fetched lazily: zero bytes and zero RAM at initial globe load.
// Transient fetch failures are never cached, and errors never block or break existing registers.
import { plain, unzip, type Entry } from './data'
import {
  decodePointsBin,
  displayFields,
  pointRowToEntry,
  recordTupleToEntry,
  type ExpandedManifest,
  type ExpandedPointSource,
  type RawRecordTuple,
  type RawSearchDoc,
  type RawSearchShard,
} from './expanded/decode'
import { correctionEdition, correctionGroups } from './expanded/correctionIndex'
import { aliasShardHex, recordShardHex, searchShardHex } from './expanded/hash'

export type { ExpandedManifest, ExpandedPointSource, ExpandedSourceMeta } from './expanded/decode'
export { CompactClusterIndex } from './expanded/cluster'
export { decodePointsBin, decodeRings, pointRowToEntry, recordTupleToEntry } from './expanded/decode'
export { aliasShardHex, fnv1a32, recordShardHex, searchShardHex, sha256, sha256Sync } from './expanded/hash'

export const EXPANDED_SOURCES = [
  { id: 'icnf', label: 'ICNF', region: 'Portugal' },
  { id: 'ca', label: 'NFDB', region: 'Canada' },
  { id: 'au', label: 'AU', region: 'Australia' },
  { id: 'mtbs', label: 'MTBS', region: 'USA' },
  { id: 'nifc', label: 'NIFC', region: 'USA' },
  { id: 'feds', label: 'FEDS', region: 'NASA NRT' },
  { id: 'nbac', label: 'NBAC', region: 'Canada 2025' },
  { id: 'cems', label: 'CEMS', region: 'Copernicus' },
  { id: 'ics209', label: 'ICS-209', region: 'USA' },
] as const

export type ExpandedSourceId = (typeof EXPANDED_SOURCES)[number]['id']

export interface ExpandedSearchHit {
  id: string
  name: string
  country: string
  start: string
  end: string
  ha: number
  steps: number
  source: string
  sourceId: string
  lon: number
  lat: number
  hasPosition: boolean
  score: number
}

const MAX_RECORD_SHARDS = 16
const MAX_SEARCH_SHARDS = 24
const MAX_ALIAS_SHARDS = 16
const MAX_QUERY_SHARDS = 6
const SEARCH_TIMEOUT_MS = 4500

const CANONICAL_ID_PATTERNS = [
  /^pt-icnf-/,
  /^ca-NFDB_poly_/,
  /^au-v4-/,
  /^mtbs-/,
  /^nifc-/,
  /^feds-/,
  /^nbac-/,
  /^EMSR\d+_/,
]

export function looksLikeExpandedId(q: string): boolean {
  const s = q.trim()
  // ICS-209 incident numbers include spaces, periods and other punctuation.
  // Spaces inside the name (including repeated spaces) are part of the key.
  if (/^\d{4}_[^_]+_.+/.test(s)) return true
  if (s.length < 5 || /\s{2,}/.test(s)) return false
  return CANONICAL_ID_PATTERNS.some((re) => re.test(s))
}

class LruCache<K, V> {
  private map = new Map<K, V>()
  private readonly max: number
  constructor(max: number) {
    this.max = max
  }
  get(k: K): V | undefined {
    const v = this.map.get(k)
    if (v === undefined) return undefined
    this.map.delete(k)
    this.map.set(k, v)
    return v
  }
  set(k: K, v: V) {
    if (this.map.has(k)) this.map.delete(k)
    this.map.set(k, v)
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value
      if (oldest === undefined) break
      this.map.delete(oldest)
    }
  }
  clear() {
    this.map.clear()
  }
  get size() {
    return this.map.size
  }
}

const textDecoder = new TextDecoder()

async function fetchJsonMaybeGz<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { signal:signal ?? AbortSignal.timeout(15000) })
  if (!r.ok) throw new Error('Could not load ' + url + ' (HTTP ' + r.status + ')')
  const raw = await unzip(await r.arrayBuffer())
  return JSON.parse(textDecoder.decode(raw)) as T
}

async function fetchBinaryMaybeGz(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const r = await fetch(url, { signal })
  if (!r.ok) throw new Error('Could not load ' + url + ' (HTTP ' + r.status + ')')
  return unzip(await r.arrayBuffer())
}

function withTimeout<T>(promise: Promise<T>, ms: number, controller?: AbortController): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort()
        reject(new Error('Expanded query timed out'))
      }, ms)
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

// Only the routing table is bundled. Geometry stays on the application host,
// independent of VITE_DATA_BASE and the immutable regional record shards.
type Corrections = Record<string, [scale: number, polygons: number[][][]]>
let routes: Map<string, string> | undefined
function correctionKey(id: string, manifest: ExpandedManifest) {
  if (manifest.generatedAt !== correctionEdition) return
  if (!routes) {
    routes = new Map()
    for (const [key, prefix, suffixes] of correctionGroups) {
      for (const suffix of suffixes.split(' ')) routes.set(prefix + suffix, key)
    }
  }
  return routes.get(id)
}

export class ExpandedStore {
  private correctionRoot = ''
  private corrections = new LruCache<string, Corrections>(4)
  private correctionPending = new Map<string, Promise<Corrections>>()
  private root = ''
  private manifest?: ExpandedManifest
  private manifestPending?: Promise<ExpandedManifest>
  private points = new Map<string, ExpandedPointSource>()
  private pointsPending = new Map<string, Promise<ExpandedPointSource>>()
  private recordShards = new LruCache<string, Record<string, RawRecordTuple>>(MAX_RECORD_SHARDS)
  private recordPending = new Map<string, Promise<Record<string, RawRecordTuple>>>()
  private searchShards = new LruCache<string, RawSearchShard>(MAX_SEARCH_SHARDS)
  private searchPending = new Map<string, Promise<RawSearchShard>>()
  private aliasShards = new LruCache<string, Record<string, string[]>>(MAX_ALIAS_SHARDS)
  private aliasPending = new Map<string, Promise<Record<string, string[]>>>()

  /** Set atlas base URL (e.g. "https://.../atlas/"). Expanded files live at "<base>v2/expanded/". */
  setBase(atlasBase: string, correctionRoot = atlasBase.replace(/atlas\/?$/, 'corrections/')) {
    const next = atlasBase.replace(/\/?$/, '/') + 'v2/expanded/'
    if (next === this.root && correctionRoot === this.correctionRoot) return
    this.correctionRoot = correctionRoot
    this.root = next
    this.reset()
  }

  reset() {
    this.manifest = undefined
    this.manifestPending = undefined
    this.points.clear()
    this.pointsPending.clear()
    this.corrections.clear()
    this.correctionPending.clear()
    this.recordShards.clear()
    this.recordPending.clear()
    this.searchShards.clear()
    this.searchPending.clear()
    this.aliasShards.clear()
    this.aliasPending.clear()
  }

  getManifest(): ExpandedManifest | undefined {
    return this.manifest
  }

  getLoadedSources(): ExpandedPointSource[] {
    return [...this.points.values()]
  }

  getLoadedSource(sourceId: string): ExpandedPointSource | undefined {
    return this.points.get(sourceId)
  }

  hasAnyPoints(): boolean {
    return this.points.size > 0
  }

  /** Fetch index.json on demand. Never caches errors so transient failures can recover. */
  loadManifest(signal?: AbortSignal): Promise<ExpandedManifest> {
    if (this.manifest) return Promise.resolve(this.manifest)
    if (!this.root) return Promise.reject(new Error('Expanded store base URL is not set'))
    if (!this.manifestPending) {
      const p = fetchJsonMaybeGz<ExpandedManifest>(this.root + 'index.json', signal)
        .then((m) => {
          if (!m || !Array.isArray(m.sources)) throw new Error('Malformed expanded manifest')
          this.manifest = m
          return m
        })
        .finally(() => {
          if (this.manifestPending === p) this.manifestPending = undefined
        })
      this.manifestPending = p
    }
    return this.manifestPending
  }

  /** Load point binaries for requested sub-sources (or all 9 if omitted/empty). */
  async loadPoints(sourceIds?: string[], signal?: AbortSignal): Promise<ExpandedManifest> {
    const manifest = await this.loadManifest(signal)
    const wanted =
      sourceIds && sourceIds.length
        ? manifest.sources.filter((s) => sourceIds.includes(s.id))
        : manifest.sources

    await Promise.all(
      wanted.map(async (sm) => {
        if (this.points.has(sm.id)) return
        let pending = this.pointsPending.get(sm.id)
        if (!pending) {
          pending = fetchBinaryMaybeGz(this.root + sm.pointsFile, signal)
            .then((buf) => {
              const decoded = decodePointsBin(buf)
              this.points.set(sm.id, decoded)
              return decoded
            })
            .finally(() => {
              if (this.pointsPending.get(sm.id) === pending) this.pointsPending.delete(sm.id)
            })
          this.pointsPending.set(sm.id, pending)
        }
        await pending
      }),
    )
    return manifest
  }

  private async loadRecordShard(hex: string, signal?: AbortSignal): Promise<Record<string, RawRecordTuple>> {
    const cached = this.recordShards.get(hex)
    if (cached) return cached
    let pending = this.recordPending.get(hex)
    if (!pending) {
      pending = fetchJsonMaybeGz<Record<string, RawRecordTuple>>(this.root + 'records/' + hex + '.json.gz', signal)
        .then((shard) => {
          this.recordShards.set(hex, shard)
          return shard
        })
        .finally(() => {
          if (this.recordPending.get(hex) === pending) this.recordPending.delete(hex)
        })
      this.recordPending.set(hex, pending)
    }
    return pending
  }

  private async loadSearchShard(hex: string, signal?: AbortSignal): Promise<RawSearchShard> {
    const cached = this.searchShards.get(hex)
    if (cached) return cached
    let pending = this.searchPending.get(hex)
    if (!pending) {
      pending = fetchJsonMaybeGz<RawSearchShard>(this.root + 'search/' + hex + '.json.gz', signal)
        .then((shard) => {
          this.searchShards.set(hex, shard)
          return shard
        })
        .finally(() => {
          if (this.searchPending.get(hex) === pending) this.searchPending.delete(hex)
        })
      this.searchPending.set(hex, pending)
    }
    return pending
  }

  private async loadAliasShard(hex: string, signal?: AbortSignal): Promise<Record<string, string[]>> {
    const cached = this.aliasShards.get(hex)
    if (cached) return cached
    let pending = this.aliasPending.get(hex)
    if (!pending) {
      pending = fetchJsonMaybeGz<Record<string, string[]>>(this.root + 'aliases/' + hex + '.json.gz', signal)
        .then((shard) => {
          this.aliasShards.set(hex, shard)
          return shard
        })
        .finally(() => {
          if (this.aliasPending.get(hex) === pending) this.aliasPending.delete(hex)
        })
      this.aliasPending.set(hex, pending)
    }
    return pending
  }

  private async loadCorrections(key: string, signal?: AbortSignal): Promise<Corrections> {
    const cached = this.corrections.get(key)
    if (cached) return cached
    let pending = this.correctionPending.get(key)
    if (!pending) {
      pending = fetch(this.correctionRoot + key + '.json.gz', {signal:signal ?? AbortSignal.timeout(12000)})
        .then(async response=>{
          if(!response.ok) throw Error('Missing corrected geometry')
          const bytes=await response.arrayBuffer()
          const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes),0,8)
          if(Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')!==key) throw Error('Damaged geometry group')
          return JSON.parse(textDecoder.decode(await unzip(bytes))) as Corrections
        })
        .then((group) => {
          this.corrections.set(key, group)
          return group
        })
        .finally(() => {
          if (this.correctionPending.get(key) === pending) this.correctionPending.delete(key)
        })
      this.correctionPending.set(key, pending)
    }
    return pending
  }

  /** Resolve official source alias / code (SGIF, ANEPC, IRWIN, MTBS, ICS-209, EMSR, etc.) to canonical Entries. */
  async resolveAlias(alias: string, signal?: AbortSignal, summary = false): Promise<Entry[]> {
    const ck = plain(alias).replace(/[^a-z0-9]+/g, '')
    if (ck.length < 3) return []
    const manifest = await this.loadManifest(signal)
    if (!manifest.aliasShards) return []
    const hex = aliasShardHex(ck, manifest.aliasShards)
    const shard = await this.loadAliasShard(hex, signal)
    const ids = shard[ck]
    if (!ids?.length) return []
    const entries = await Promise.all(ids.slice(0, 8).map((id) => this.getRecord(id, signal, summary).catch(() => undefined)))
    return entries.filter((e): e is Entry => !!e)
  }

  /** Resolve any canonical expanded ID to a full Entry (with real simplified rings), even if layer is OFF. */
  async getRecord(id: string, signal?: AbortSignal, summary = false): Promise<Entry | undefined> {
    const key = id.trim()
    if (!key) return undefined
    const manifest = await this.loadManifest(signal)
    const hex = await recordShardHex(key, manifest.recordShards || 512)
    const shard = await this.loadRecordShard(hex, signal)
    const tuple = shard[key]
    if (!tuple) return undefined
    const group = correctionKey(key, manifest)
    if (!group) return recordTupleToEntry(key, tuple, manifest)

    // Never fall back to an outline known to be broken, even offline. Leave
    // the cached base tuple untouched so the next request can retry.
    const safe: RawRecordTuple = [...tuple]
    safe[14] = null
    if (summary) {
      const entry = recordTupleToEntry(key, safe, manifest)
      entry.steps = 1
      return entry
    }
    try {
      const [coordScale, polygons] = (await this.loadCorrections(group, signal))[key]
      safe[14] = polygons.flat()
      safe[15] = coordScale
      return recordTupleToEntry(key, safe, manifest)
    } catch (err) {
      if (signal?.aborted) throw err
      safe[14] = null
      return { ...recordTupleToEntry(key, safe, manifest), issues:['outline'] }
    }
  }

  /** Build a lightweight Entry from a loaded point row (for hover/click without fetching record shard). */
  pointEntry(sourceId: string, rowIdx: number): Entry | undefined {
    const src = this.points.get(sourceId)
    if (!src || !this.manifest || rowIdx < 0 || rowIdx >= src.count) return undefined
    const entry = pointRowToEntry(src, rowIdx, this.manifest)
    if (!entry.steps && src.idPrefix && correctionKey(entry.id, this.manifest)) entry.steps = 1
    return entry
  }

  /** On-demand name, place, alias, and ID search across all 9 expanded registers (works even if layer OFF). */
  async search(q: string, limit = 20, allowed?: ReadonlySet<string>): Promise<ExpandedSearchHit[]> {
    const trimmed = q.trim()
    const rawWords = plain(trimmed).split(/\s+/).filter((w) => w.length >= 2)
    if (!rawWords.length) return []

    const controller = new AbortController()
    const run = async (): Promise<ExpandedSearchHit[]> => {
      const manifest = await this.loadManifest(controller.signal)

      // 1. Direct canonical ID check (works even for unnamed records!) + exact official alias lookup
      const fullQueryCompact = plain(trimmed).replace(/[^a-z0-9]+/g, '')
      const exactPromise = looksLikeExpandedId(trimmed)
        ? this.getRecord(trimmed, controller.signal, true).catch(() => undefined)
        : Promise.resolve(undefined)
      const aliasPromise =
        fullQueryCompact.length >= 3 && rawWords.length <= 2
          ? this.resolveAlias(trimmed, controller.signal, true).catch(() => [])
          : Promise.resolve([])

      // 2. Prefix-sharded inverted index lookup
      const lookupTokens: string[] = []
      for (const w of rawWords) {
        const compact = w.replace(/[^a-z0-9]+/g, '')
        if (compact.length >= 2 && !lookupTokens.includes(compact)) lookupTokens.push(compact)
        const parts = w.match(/[a-z0-9]+/g) ?? []
        for (const t of parts) {
          if (t.length >= 2 && !lookupTokens.includes(t)) lookupTokens.push(t)
        }
      }

      const shardHexes = new Set<string>()
      for (const tok of lookupTokens) {
        shardHexes.add(searchShardHex(tok.slice(0, 2), manifest.searchShards || 256))
        if (shardHexes.size >= MAX_QUERY_SHARDS) break
      }

      const [exactEntry, aliasEntries, shards] = await Promise.all([
        exactPromise,
        aliasPromise,
        Promise.all([...shardHexes].map((hex) => this.loadSearchShard(hex, controller.signal).catch(() => undefined))),
      ])

      const candidates = new Map<string, RawSearchDoc>()
      for (const shard of shards) {
        if (!shard?.t || !shard?.d) continue
        for (const [tok, idxs] of Object.entries(shard.t)) {
          if (!lookupTokens.some((k) => tok.startsWith(k))) continue
          for (let j = 0; j < idxs.length; j++) {
            const doc = shard.d[idxs[j]]
            if (doc && !candidates.has(doc[0])) candidates.set(doc[0], doc)
          }
        }
      }

      const hits: ExpandedSearchHit[] = []
      const seen = new Set<string>()

      const pushEntryHit = (e: Entry, score: number) => {
        if (seen.has(e.id)) return
        seen.add(e.id)
        const hasPos = Number.isFinite(e.lon) && Number.isFinite(e.lat)
        hits.push({
          id: e.id,
          name: e.name,
          country: e.country,
          start: e.start,
          end: e.end,
          ha: e.ha,
          steps: e.steps,
          source: e.source,
          sourceId: e.sourceId ?? 'expanded',
          lon: e.lon,
          lat: e.lat,
          hasPosition: hasPos,
          score,
        })
      }

      if (exactEntry) pushEntryHit(exactEntry, 40)
      const looksLikeCode = /\d/.test(fullQueryCompact)
      for (const ae of aliasEntries) {
        const aliasScore = (looksLikeCode ? 26 : 8) + Math.min(2, Math.log10(1 + ae.ha) / 2)
        pushEntryHit(ae, aliasScore)
      }

      const wordCompacts = rawWords.map((w) => w.replace(/[^a-z0-9]+/g, ''))
      const fullQueryPlain = plain(trimmed)

      for (const doc of candidates.values()) {
        const [id, , srcIdx, cc, , , ha, lon, lat, hasGeom, extra] = doc
        const { name, start, end } = displayFields(id, doc[1], doc[4], doc[5], manifest.generatedAt)
        if (seen.has(id)) continue
        const sm = manifest.sources[srcIdx]
        const hay = plain([name, id, extra, start, cc, sm?.short ?? '', sm?.id ?? ''].join(' '))
        const hayCompact = hay.replace(/[^a-z0-9]+/g, '')
        let ok = true
        for (let i = 0; i < rawWords.length; i++) {
          if (!hay.includes(rawWords[i]) && !(wordCompacts[i].length >= 2 && hayCompact.includes(wordCompacts[i]))) {
            ok = false
            break
          }
        }
        if (!ok) continue

        const namePlain = plain(name)
        const idPlain = plain(id)
        // Keep name/place archive scores strictly below curated replays (15+) and research studies (10+),
        // while exact canonical IDs (40) and structured official codes (26+) lead.
        let score = 2.5 + Math.min(2.0, Math.log10(1 + (ha ?? 0)) / 2)
        if (idPlain === fullQueryPlain) score += 35
        else if (namePlain === fullQueryPlain) score += 2.0
        else if (namePlain.startsWith(rawWords[0])) score += 1.2
        if (hasGeom) score += 0.3

        const hasPos = lon != null && lat != null && Number.isFinite(lon) && Number.isFinite(lat)
        seen.add(id)
        hits.push({
          id,
          name,
          country: cc,
          start,
          end,
          ha: ha ?? 0,
          steps: hasGeom || (sm?.idPrefix && correctionKey(id, manifest)) ? 1 : 0,
          source: sm?.title ?? 'Expanded archive',
          sourceId: sm?.id ?? 'expanded',
          lon: hasPos ? lon : Number.NaN,
          lat: hasPos ? lat : Number.NaN,
          hasPosition: hasPos,
          score,
        })
      }

      hits.sort((a, b) => b.score - a.score || b.ha - a.ha || a.id.localeCompare(b.id))
      return (allowed ? hits.filter(hit => allowed.has(hit.id)) : hits).slice(0, limit)
    }

    try {
      return await withTimeout(run(), SEARCH_TIMEOUT_MS, controller)
    } catch {
      // Never propagate expanded search errors to block or fail existing registers
      return []
    }
  }
}

export const expandedStore = new ExpandedStore()
