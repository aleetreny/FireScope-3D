// On-demand historical satellite scene lookup (before / after a fire) against public,
// keyless, CORS-open STAC catalogs (Microsoft Planetary Computer and Element 84 Earth Search).
// Self-contained data module: no React, no UI, no external dependencies, no secrets.
//
// Important semantics:
// - `Scene.cloudPct` is the catalog's whole-tile / whole-scene `eo:cloud_cover` (0–100%),
//   NOT local cloud cover at the fire point. A small fire can be clear under a partly cloudy
//   110 km MGRS tile or obscured by a small cloud in a 5% tile. Local crop thumbnails are
//   provided where supported so a user can inspect local clarity directly.
// - Coverage is never invented: dates before Landsat 1 (1972-07-25) or locations without
//   matching footprints return empty arrays. Network / outage errors reject rather than
//   masquerading as "no scenes".

export type Scene = {
  /** Upstream STAC item identifier (stable within its collection). */
  id: string
  /** Acquisition timestamp in ISO-8601 UTC (`properties.datetime`). */
  time: string
  /** Normalized satellite platform label (e.g. `Sentinel-2C`, `Landsat 8`, `Landsat 7 (SLC-off)`, `Landsat 2 MSS`). */
  platform: string
  /**
   * Whole-tile / whole-scene cloud cover percentage (`eo:cloud_cover`, 0–100, rounded to 0.1)
   * reported by the STAC catalog for the entire satellite tile/frame — NOT local cloud cover
   * over the fire coordinates. `null` when upstream metadata omits or invalidates it.
   */
  cloudPct: number | null
  /** Stable HTTPS link to the original STAC item JSON containing all products, bands and metadata. */
  url: string
  /** Optional HTTPS link to an interactive viewer or high-resolution local crop for this zone and date. */
  viewer?: string
  /** Optional HTTPS image URL (local crop around `lon, lat` on Planetary Computer; tile overview on Earth Search). */
  thumbnail?: string
}

export type SceneQuery = {
  lon: number
  lat: number
  start: string
  end: string
}

export type SceneSearchResult = {
  before: Scene[]
  after: Scene[]
}

/** Explicit scope of `Scene.cloudPct`: whole satellite tile/scene (`eo:cloud_cover`), never local fire-point clouds. */
export const CLOUD_PCT_SCOPE = 'tile' as const

/** Human-readable note clarifying that `Scene.cloudPct` is tile-level, not local to the fire. */
export const SCENE_CLOUD_NOTE =
  'Cloud percentage is whole-tile/scene eo:cloud_cover from the STAC catalog, not local cloud cover over the fire.'

const PC_STAC_BASE = 'https://planetarycomputer.microsoft.com/api/stac/v1'
const ES_STAC_BASE = 'https://earth-search.aws.element84.com/v1'
const COPERNICUS_BROWSER_BASE = 'https://browser.dataspace.copernicus.eu/'

const PC_SEARCH_FIELDS = [
  'id',
  'collection',
  'bbox',
  'geometry',
  'properties.datetime',
  'properties.platform',
  'properties.eo:cloud_cover',
  'properties.s2:nodata_pixel_percentage',
  'properties.s2:mgrs_tile',
  'properties.landsat:collection_category',
  'properties.view:sun_elevation',
  'links',
  'assets.rendered_preview',
].join(',')

const ES_SEARCH_FIELDS = [
  'properties.platform',
  'properties.eo:cloud_cover',
  'properties.s2:nodata_pixel_percentage',
  'properties.grid:code',
  'properties.landsat:collection_category',
  'properties.view:sun_elevation',
  '-assets',
  '-stac_extensions',
].join(',')

const DAY_MS = 86_400_000
const MAX_PER_SIDE = 3
const SEARCH_LIMIT = 80
const MAX_REQUESTS_PER_SIDE = 3
const REQUEST_TIMEOUT_MS = 12_000
const MAX_CONCURRENT_REQUESTS = 4
const CACHE_MAX_ENTRIES = 128
const CACHE_TTL_MS = 30 * 60_000

// Archive availability boundaries (UTC ms), verified live against Planetary Computer & Earth Search.
const LANDSAT_L1_START_MS = Date.UTC(1972, 6, 25, 0, 0, 0) // 1972-07-25 (Landsat 1 MSS)
const LANDSAT_L2_START_MS = Date.UTC(1982, 7, 22, 0, 0, 0) // 1982-08-22 (Landsat 4 TM C2 L2)
const LANDSAT_L1_END_MS = Date.UTC(2013, 0, 7, 23, 59, 59) // 2013-01-07 (last MSS archive)
const SENTINEL2_START_MS = Date.UTC(2015, 5, 27, 0, 0, 0) // 2015-06-27 (Sentinel-2A L2A)
const LANDSAT7_SLC_OFF_MS = Date.UTC(2003, 4, 31, 0, 0, 0) // 2003-05-31 (ETM+ SLC failure)

// Planetary Computer's STAC index omits antimeridian-crossing MultiPolygon tiles (~1.3 deg strip
// around +-180 deg, e.g. MGRS 01WCP/01KAB and WRS-2 090014). Earth Search splits and indexes them.
const ANTIMERIDIAN_DEG = 177

type ProviderId = 'pc' | 'es'
type Side = 'before' | 'after'
type Constellation = 'sentinel-2' | 'landsat'

interface StacLink {
  rel?: string
  href?: string
}

interface StacAsset {
  href?: string
}

interface StacGeometry {
  type?: string
  coordinates?: unknown
}

interface StacFeature {
  id?: string
  collection?: string
  bbox?: number[]
  geometry?: StacGeometry | null
  properties?: Record<string, unknown>
  links?: StacLink[]
  assets?: Record<string, StacAsset | undefined>
}

interface StacFeatureCollection {
  features?: StacFeature[]
}

interface Candidate {
  scene: Scene
  timeMs: number
  utcDay: string
  constellation: Constellation
  tierRank: number // 0 = S2 or Landsat T1, 1 = Landsat T2
  slcOff: boolean
  nodataPct: number
  score: number
}

interface CacheEntry {
  result: SceneSearchResult
  expiresAt: number
}

interface InFlightEntry {
  promise: Promise<SceneSearchResult>
  controller: AbortController
  waiters: number
}

interface RequestBudget {
  remaining: number
}

// ---------- In-memory LRU cache, in-flight deduplication, and concurrency limiter ----------

const cache = new Map<string, CacheEntry>()
const inFlight = new Map<string, InFlightEntry>()

let activeRequests = 0
const waitQueue: Array<{ resolve: () => void; reject: (err: unknown) => void; cleanup?: () => void }> = []

function abortError(): Error {
  if (typeof DOMException === 'function') {
    return new DOMException('The operation was aborted.', 'AbortError')
  }
  const err = new Error('The operation was aborted.')
  err.name = 'AbortError'
  return err
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError()
}

function acquireSlot(signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal)
  if (activeRequests < MAX_CONCURRENT_REQUESTS) {
    activeRequests++
    return Promise.resolve()
  }
  return new Promise<void>((resolve, reject) => {
    const entry: { resolve: () => void; reject: (err: unknown) => void; cleanup?: () => void } = {
      resolve: () => {
        entry.cleanup?.()
        activeRequests++
        resolve()
      },
      reject: (err: unknown) => {
        entry.cleanup?.()
        reject(err)
      },
    }
    if (signal) {
      const onAbort = () => {
        const idx = waitQueue.indexOf(entry)
        if (idx >= 0) waitQueue.splice(idx, 1)
        entry.reject(abortError())
      }
      signal.addEventListener('abort', onAbort, { once: true })
      entry.cleanup = () => signal.removeEventListener('abort', onAbort)
    }
    waitQueue.push(entry)
  })
}

function releaseSlot(): void {
  activeRequests = Math.max(0, activeRequests - 1)
  const next = waitQueue.shift()
  if (next) next.resolve()
}

function cloneResult(res: SceneSearchResult): SceneSearchResult {
  return {
    before: res.before.map((s) => ({ ...s })),
    after: res.after.map((s) => ({ ...s })),
  }
}

function readCache(key: string, now: number): SceneSearchResult | undefined {
  const hit = cache.get(key)
  if (!hit) return undefined
  if (hit.expiresAt <= now) {
    cache.delete(key)
    return undefined
  }
  // Refresh LRU recency.
  cache.delete(key)
  cache.set(key, hit)
  return cloneResult(hit.result)
}

function writeCache(key: string, result: SceneSearchResult, now: number): void {
  if (cache.has(key)) cache.delete(key)
  cache.set(key, { result: cloneResult(result), expiresAt: now + CACHE_TTL_MS })
  while (cache.size > CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

/** Clear all cached scene search results (primarily for tests or manual refresh). */
export function clearSceneSearchCache(): void {
  cache.clear()
}

/** Current number of live entries in the in-memory scene search cache. */
export function sceneSearchCacheSize(): number {
  const now = Date.now()
  for (const [k, v] of cache) {
    if (v.expiresAt <= now) cache.delete(k)
  }
  return cache.size
}

// ---------- Date & coordinate parsing ----------

interface ParsedBound {
  startMs: number
  endMs: number
}

const ISO_YEAR = /^(\d{4})$/
const ISO_MONTH = /^(\d{4})-(\d{2})$/
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const ISO_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-]\d{2}:?\d{2})?$/i

function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate()
}

/**
 * Parse an ISO date or datetime into its UTC span `[startMs, endMs]`.
 * - Calendar date (`YYYY-MM-DD`): spans `[00:00:00.000Z, 23:59:59.999Z]` so `before` stays strictly
 *   prior to the start date and `after` stays strictly after the end date.
 * - Datetime with hour (`YYYY-MM-DDTHH:MM[...]`): exact instant (`startMs === endMs`), allowing
 *   same-day overpasses strictly before ignition or strictly after containment.
 * - Year (`YYYY`) or year-month (`YYYY-MM`): spans the full calendar year or month in UTC.
 */
function parseIsoBound(raw: string): ParsedBound | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s) return null

  let m = ISO_YEAR.exec(s)
  if (m) {
    const y = Number(m[1])
    return {
      startMs: Date.UTC(y, 0, 1, 0, 0, 0, 0),
      endMs: Date.UTC(y, 11, 31, 23, 59, 59, 999),
    }
  }

  m = ISO_MONTH.exec(s)
  if (m) {
    const y = Number(m[1])
    const mo = Number(m[2])
    if (mo < 1 || mo > 12) return null
    return {
      startMs: Date.UTC(y, mo - 1, 1, 0, 0, 0, 0),
      endMs: Date.UTC(y, mo - 1, daysInMonth(y, mo), 23, 59, 59, 999),
    }
  }

  m = ISO_DAY.exec(s)
  if (m) {
    const y = Number(m[1])
    const mo = Number(m[2])
    const d = Number(m[3])
    if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null
    return {
      startMs: Date.UTC(y, mo - 1, d, 0, 0, 0, 0),
      endMs: Date.UTC(y, mo - 1, d, 23, 59, 59, 999),
    }
  }

  m = ISO_DATETIME.exec(s)
  if (m) {
    const y = Number(m[1])
    const mo = Number(m[2])
    const d = Number(m[3])
    const hh = Number(m[4])
    const mm = Number(m[5])
    const ss = m[6] ? Number(m[6]) : 0
    const ms = m[7] ? Number(m[7].slice(0, 3).padEnd(3, '0')) : 0
    if (
      mo < 1 ||
      mo > 12 ||
      d < 1 ||
      d > daysInMonth(y, mo) ||
      hh > 23 ||
      mm > 59 ||
      ss > 59
    ) {
      return null
    }
    let offsetMin = 0
    const tz = m[8]
    if (tz && tz.toUpperCase() !== 'Z') {
      const sign = tz[0] === '-' ? -1 : 1
      const digits = tz.slice(1).replace(':', '')
      const oh = Number(digits.slice(0, 2))
      const om = Number(digits.slice(2, 4))
      if (oh > 23 || om > 59) return null
      offsetMin = sign * (oh * 60 + om)
    }
    const utcMs = Date.UTC(y, mo - 1, d, hh, mm, ss, ms) - offsetMin * 60_000
    if (!Number.isFinite(utcMs)) return null
    return { startMs: utcMs, endMs: utcMs }
  }

  return null
}

function normalizeLon(lon: number): number | null {
  if (!Number.isFinite(lon) || Math.abs(lon) > 360) return null
  if (lon === 180 || lon === -180) return lon
  const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180
  return wrapped === -180 && lon > 0 ? 180 : wrapped
}

function normalizeLat(lat: number): number | null {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return null
  return lat
}

function formatStacUtc(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

// ---------- Geometry containment (antimeridian-safe) ----------

function unwrapLonNear(lon: number, refLon: number): number {
  let d = lon - refLon
  while (d > 180) d -= 360
  while (d < -180) d += 360
  return refLon + d
}

function pointNearRing(lon: number, lat: number, ring: number[][], eps: number): boolean {
  let inside = false
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity

  const n = ring.length
  if (n < 3) return false

  for (let i = 0, j = n - 1; i < n; j = i++) {
    const p1 = ring[i]
    const p2 = ring[j]
    if (!Array.isArray(p1) || !Array.isArray(p2) || p1.length < 2 || p2.length < 2) continue
    const x1 = unwrapLonNear(p1[0], lon)
    const y1 = p1[1]
    const x2 = unwrapLonNear(p2[0], lon)
    const y2 = p2[1]

    if (x1 < minX) minX = x1
    if (x1 > maxX) maxX = x1
    if (y1 < minY) minY = y1
    if (y1 > maxY) maxY = y1

    // Near-edge tolerance check (point within eps of segment).
    const dx = x2 - x1
    const dy = y2 - y1
    const len2 = dx * dx + dy * dy
    if (len2 > 0) {
      const t = Math.max(0, Math.min(1, ((lon - x1) * dx + (lat - y1) * dy) / len2))
      const px = x1 + t * dx
      const py = y1 + t * dy
      if ((lon - px) * (lon - px) + (lat - py) * (lat - py) <= eps * eps) return true
    }

    if ((y1 > lat) !== (y2 > lat)) {
      const xCross = x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1)
      if (lon < xCross) inside = !inside
    }
  }

  if (lon < minX - eps || lon > maxX + eps || lat < minY - eps || lat > maxY + eps) return false
  return inside
}

function pointInPolygonRings(lon: number, lat: number, rings: unknown, eps: number): boolean {
  if (!Array.isArray(rings) || rings.length === 0) return false
  const outer = rings[0]
  if (!Array.isArray(outer) || !pointNearRing(lon, lat, outer as number[][], eps)) return false
  // Respect interior holes (only exclude if strictly inside a hole without touching its boundary).
  for (let i = 1; i < rings.length; i++) {
    const hole = rings[i]
    if (Array.isArray(hole) && pointNearRing(lon, lat, hole as number[][], 0)) return false
  }
  return true
}

/**
 * Verify that a STAC item's footprint geometry actually covers `(lon, lat)`.
 * Returns `true` when geometry is absent (trusting upstream `intersects`), or when the point
 * falls inside (or within ~200 m of) the item's Polygon / MultiPolygon footprint.
 */
function geometryCoversPoint(geom: StacGeometry | null | undefined, lon: number, lat: number): boolean {
  if (!geom || !geom.type || !Array.isArray(geom.coordinates)) return true
  const eps = 0.002 // ~200 m edge tolerance against minor reprojection rounding
  if (geom.type === 'Polygon') {
    return pointInPolygonRings(lon, lat, geom.coordinates, eps)
  }
  if (geom.type === 'MultiPolygon') {
    for (const poly of geom.coordinates) {
      if (pointInPolygonRings(lon, lat, poly, eps)) return true
    }
    return false
  }
  return true
}

// ---------- Sensor selection, normalization, and URLs ----------

function collectionsForWindow(provider: ProviderId, startMs: number, endMs: number): string[] {
  if (endMs < LANDSAT_L1_START_MS) return []

  const cols: string[] = []
  if (endMs >= SENTINEL2_START_MS) {
    cols.push(provider === 'pc' ? 'sentinel-2-l2a' : 'sentinel-2-c1-l2a')
  }
  if (endMs >= LANDSAT_L2_START_MS) {
    cols.push('landsat-c2-l2')
  }
  // Pre-1982 (or windows crossing August 1982): Landsat 1-3 MSS Level-1 on Planetary Computer.
  if (provider === 'pc' && startMs < LANDSAT_L2_START_MS && startMs <= LANDSAT_L1_END_MS) {
    cols.push('landsat-c2-l1')
  }
  return cols
}

function initialWindowDays(refMs: number): number {
  if (refMs >= SENTINEL2_START_MS) return 45
  if (refMs >= LANDSAT_L2_START_MS) return 75
  return 120
}

function expandedWindowDays(refMs: number): number {
  if (refMs >= SENTINEL2_START_MS) return 120
  return 180
}

function normalizePlatform(
  rawPlatform: unknown,
  collection: string,
  itemId: string,
  timeMs: number,
): { label: string; constellation: Constellation; slcOff: boolean; isLandsat89: boolean; isMss: boolean } {
  const raw = typeof rawPlatform === 'string' ? rawPlatform.trim().toLowerCase() : ''

  if (collection.startsWith('sentinel-2') || raw.startsWith('sentinel-2') || /^S2[A-Z]_/i.test(itemId)) {
    const m = /sentinel-2([a-z])/i.exec(raw) ?? /^S2([A-Z])_/i.exec(itemId)
    const letter = m ? m[1].toUpperCase() : ''
    return {
      label: letter ? `Sentinel-2${letter}` : 'Sentinel-2',
      constellation: 'sentinel-2',
      slcOff: false,
      isLandsat89: false,
      isMss: false,
    }
  }

  const lm = /landsat[-_\s]?(\d)/i.exec(raw) ?? /^L[CETMO]0?(\d)_/i.exec(itemId)
  const num = lm ? Number(lm[1]) : 0
  const isMss = collection === 'landsat-c2-l1' || /^LM0?[1-5]_/i.test(itemId)
  const slcOff = num === 7 && timeMs >= LANDSAT7_SLC_OFF_MS
  const isLandsat89 = num === 8 || num === 9

  let label = num > 0 ? `Landsat ${num}` : 'Landsat'
  if (isMss) label += ' MSS'
  else if (slcOff) label += ' (SLC-off)'

  return { label, constellation: 'landsat', slcOff, isLandsat89, isMss }
}

function parseCloudPct(props: Record<string, unknown>): number | null {
  const raw = props['eo:cloud_cover']
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 100) return null
  return Math.round(raw * 10) / 10
}

function parseNodataPct(props: Record<string, unknown>): number | null {
  const raw = props['s2:nodata_pixel_percentage']
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 100) return null
  return raw
}

function buildLocalCropBox(lon: number, lat: number, halfLatDeg: number): [number, number, number, number] {
  const cosLat = Math.max(0.18, Math.cos((lat * Math.PI) / 180))
  const halfLonDeg = Math.min(1.5, halfLatDeg / cosLat)

  let s = Math.max(-85, lat - halfLatDeg)
  let n = Math.min(85, lat + halfLatDeg)
  if (n - s < 0.01) {
    s = Math.max(-85, lat - 0.01)
    n = Math.min(85, s + 0.02)
  }

  let w = Math.max(-180, lon - halfLonDeg)
  let e = Math.min(180, lon + halfLonDeg)
  if (e - w < 0.01) {
    if (lon >= 0) {
      e = 180
      w = 180 - Math.max(0.02, halfLonDeg)
    } else {
      w = -180
      e = -180 + Math.max(0.02, halfLonDeg)
    }
  }

  const r = (v: number) => Math.round(v * 10_000) / 10_000
  return [r(w), r(s), r(e), r(n)]
}

function buildPcCropUrl(previewHref: string, lon: number, lat: number, halfLatDeg: number, px: number): string | undefined {
  if (!previewHref.startsWith('https://')) return undefined
  try {
    const u = new URL(previewHref)
    if (u.hostname === 'planetarycomputer.microsoft.com' && u.pathname.endsWith('/item/preview.png')) {
      const [w, s, e, n] = buildLocalCropBox(lon, lat, halfLatDeg)
      u.pathname = u.pathname.replace(/\/item\/preview\.png$/, `/item/crop/${w},${s},${e},${n}.jpg`)
      u.searchParams.set('width', String(px))
      u.searchParams.set('height', String(px))
      return u.toString()
    }
    return previewHref
  } catch {
    return undefined
  }
}

function buildCopernicusViewerUrl(lon: number, lat: number, utcDay: string, datasetId: 'S2_L2A_CDAS' | 'LOTL2', zoom: number): string {
  const params = new URLSearchParams({
    zoom: String(zoom),
    lat: lat.toFixed(5),
    lng: lon.toFixed(5),
    themeId: 'DEFAULT-THEME',
    datasetId,
    fromTime: `${utcDay}T00:00:00.000Z`,
    toTime: `${utcDay}T23:59:59.999Z`,
    layerId: '1_TRUE_COLOR',
  })
  return `${COPERNICUS_BROWSER_BASE}?${params.toString()}`
}

function canonicalItemUrl(feature: StacFeature, provider: ProviderId, collection: string, id: string): string {
  const selfHref = feature.links?.find((l) => l.rel === 'self')?.href
  if (selfHref && selfHref.startsWith('https://')) return selfHref
  const base = provider === 'pc' ? PC_STAC_BASE : ES_STAC_BASE
  return `${base}/collections/${encodeURIComponent(collection)}/items/${encodeURIComponent(id)}`
}

function extractThumbnailAndViewer(
  feature: StacFeature,
  provider: ProviderId,
  lon: number,
  lat: number,
  utcDay: string,
  constellation: Constellation,
  isLandsat89: boolean,
  isMss: boolean,
): { thumbnail?: string; viewer?: string } {
  let thumbnail: string | undefined
  let viewer: string | undefined

  const halfLat = constellation === 'sentinel-2' ? 0.045 : isMss ? 0.13 : 0.08

  if (provider === 'pc') {
    const previewHref = feature.assets?.rendered_preview?.href
    if (previewHref) {
      thumbnail = buildPcCropUrl(previewHref, lon, lat, halfLat, 384)
    }
  } else {
    const linkThumb = feature.links?.find((l) => l.rel === 'thumbnail')?.href
    const assetThumb = feature.assets?.thumbnail?.href
    if (linkThumb && linkThumb.startsWith('https://')) thumbnail = linkThumb
    else if (assetThumb && assetThumb.startsWith('https://')) thumbnail = assetThumb
  }

  if (constellation === 'sentinel-2') {
    viewer = buildCopernicusViewerUrl(lon, lat, utcDay, 'S2_L2A_CDAS', 13)
  } else if (isLandsat89) {
    viewer = buildCopernicusViewerUrl(lon, lat, utcDay, 'LOTL2', 12)
  } else if (provider === 'pc') {
    const previewHref = feature.assets?.rendered_preview?.href
    if (previewHref) {
      viewer = buildPcCropUrl(previewHref, lon, lat, halfLat, 1024)
    }
  }

  return { thumbnail, viewer }
}

// ---------- HTTP fetch with timeout, abort forwarding, and concurrency control ----------

async function fetchStacSearch(
  provider: ProviderId,
  side: Side,
  collections: string[],
  lon: number,
  lat: number,
  windowStartMs: number,
  windowEndMs: number,
  budget: RequestBudget,
  signal: AbortSignal,
): Promise<StacFeature[]> {
  throwIfAborted(signal)
  if (budget.remaining <= 0 || collections.length === 0) return []
  budget.remaining--

  const base = provider === 'pc' ? PC_STAC_BASE : ES_STAC_BASE
  const params = new URLSearchParams({
    collections: collections.join(','),
    intersects: JSON.stringify({ type: 'Point', coordinates: [lon, lat] }),
    datetime: `${formatStacUtc(windowStartMs)}/${formatStacUtc(windowEndMs)}`,
    limit: String(SEARCH_LIMIT),
    sortby: side === 'before' ? '-properties.datetime' : '+properties.datetime',
    fields: provider === 'pc' ? PC_SEARCH_FIELDS : ES_SEARCH_FIELDS,
  })
  const url = `${base}/search?${params.toString()}`

  await acquireSlot(signal)
  const reqController = new AbortController()
  let timedOut = false
  const onParentAbort = () => reqController.abort()
  signal.addEventListener('abort', onParentAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    reqController.abort()
  }, REQUEST_TIMEOUT_MS)

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/geo+json, application/json' },
      signal: reqController.signal,
    })
    if (!res.ok) {
      throw new Error(`${provider.toUpperCase()} STAC HTTP ${res.status}`)
    }
    const data = (await res.json()) as StacFeatureCollection
    return Array.isArray(data?.features) ? data.features : []
  } catch (err) {
    if (signal.aborted) throw abortError()
    if (timedOut) throw new Error(`${provider.toUpperCase()} STAC request timed out`)
    throw err instanceof Error ? err : new Error(String(err))
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onParentAbort)
    releaseSlot()
  }
}

// ---------- Candidate conversion, deduplication, and ranking ----------

function rankCandidates(
  features: StacFeature[],
  provider: ProviderId,
  side: Side,
  lon: number,
  lat: number,
  refMs: number,
  windowStartMs: number,
  windowEndMs: number,
  limit = MAX_PER_SIDE,
): Scene[] {
  const byDayAndConstellation = new Map<string, Candidate>()

  for (const f of features) {
    const id = typeof f.id === 'string' && f.id.trim() ? f.id.trim() : null
    const collection = typeof f.collection === 'string' && f.collection.trim() ? f.collection.trim() : null
    const props = f.properties && typeof f.properties === 'object' ? f.properties : null
    if (!id || !collection || !props) continue

    const dtRaw = typeof props.datetime === 'string' ? props.datetime : null
    if (!dtRaw) continue
    const timeMs = Date.parse(dtRaw)
    if (!Number.isFinite(timeMs)) continue

    // Strict temporal boundary relative to the fire's start/end and search window.
    if (side === 'before' && !(timeMs < refMs && timeMs >= windowStartMs)) continue
    if (side === 'after' && !(timeMs > refMs && timeMs <= windowEndMs)) continue

    // Exclude nighttime / non-illuminated scenes if sun elevation is reported.
    const sunElev = props['view:sun_elevation']
    if (typeof sunElev === 'number' && Number.isFinite(sunElev) && sunElev <= 0) continue

    const nodataPct = parseNodataPct(props)
    if (nodataPct !== null && nodataPct >= 98) continue

    if (!geometryCoversPoint(f.geometry, lon, lat)) continue

    const { label, constellation, slcOff, isLandsat89, isMss } = normalizePlatform(
      props.platform,
      collection,
      id,
      timeMs,
    )
    const cloudPct = parseCloudPct(props)
    const utcDay = new Date(timeMs).toISOString().slice(0, 10)
    const cat = typeof props['landsat:collection_category'] === 'string' ? props['landsat:collection_category'] : ''
    const isL2Tier2 = collection === 'landsat-c2-l2' && cat === 'T2'
    const tierRank = isL2Tier2 ? 1 : 0

    const daysGap = Math.abs(refMs - timeMs) / DAY_MS
    const cloudScore = (cloudPct ?? 45) * 0.85
    const timeScore = daysGap * 1.15
    const sensorPenalty =
      constellation === 'sentinel-2'
        ? 0
        : isMss
          ? 15
          : slcOff
            ? 28
            : 10
    const tierPenalty = isL2Tier2 ? 12 : 0
    const nodataPenalty = (nodataPct ?? 0) * 0.15
    const score = cloudScore + timeScore + sensorPenalty + tierPenalty + nodataPenalty

    const url = canonicalItemUrl(f, provider, collection, id)
    const { thumbnail, viewer } = extractThumbnailAndViewer(
      f,
      provider,
      lon,
      lat,
      utcDay,
      constellation,
      isLandsat89,
      isMss,
    )

    const scene: Scene = {
      id,
      time: new Date(timeMs).toISOString(),
      platform: label,
      cloudPct,
      url,
      ...(viewer ? { viewer } : {}),
      ...(thumbnail ? { thumbnail } : {}),
    }

    const cand: Candidate = {
      scene,
      timeMs,
      utcDay,
      constellation,
      tierRank,
      slcOff,
      nodataPct: nodataPct ?? 0,
      score,
    }

    const key = `${utcDay}|${constellation}`
    const prev = byDayAndConstellation.get(key)
    if (!prev || isBetterSameDayTile(cand, prev)) {
      byDayAndConstellation.set(key, cand)
    }
  }

  // Deduplicate across constellations on the exact same UTC day (keep best-scoring sensor per day).
  const byDay = new Map<string, Candidate>()
  for (const cand of byDayAndConstellation.values()) {
    const prev = byDay.get(cand.utcDay)
    if (!prev || compareCandidates(cand, prev) < 0) {
      byDay.set(cand.utcDay, cand)
    }
  }

  const ranked = [...byDay.values()].sort(compareCandidates)
  return ranked.slice(0, limit).map((c) => c.scene)
}

function isBetterSameDayTile(a: Candidate, b: Candidate): boolean {
  if (a.tierRank !== b.tierRank) return a.tierRank < b.tierRank
  if (a.slcOff !== b.slcOff) return !a.slcOff
  if (Math.abs(a.nodataPct - b.nodataPct) >= 5) return a.nodataPct < b.nodataPct
  const ac = a.scene.cloudPct ?? 50
  const bc = b.scene.cloudPct ?? 50
  if (ac !== bc) return ac < bc
  return a.scene.id < b.scene.id
}

function compareCandidates(a: Candidate, b: Candidate): number {
  if (Math.abs(a.score - b.score) > 1e-6) return a.score - b.score
  const ac = a.scene.cloudPct ?? 50
  const bc = b.scene.cloudPct ?? 50
  if (ac !== bc) return ac - bc
  return a.scene.id.localeCompare(b.scene.id)
}

// ---------- Per-side orchestration with resilience & fallback ----------

async function searchSide(
  side: Side,
  lon: number,
  lat: number,
  refMs: number,
  nowMs: number,
  budget: RequestBudget,
  signal: AbortSignal,
): Promise<Scene[]> {
  throwIfAborted(signal)

  // Honest archive bounds: no optical satellite coverage before Landsat 1 or in the future.
  if (side === 'before' && refMs <= LANDSAT_L1_START_MS) return []
  if (side === 'after' && refMs >= nowMs) return []

  const nearAntimeridian = Math.abs(lon) >= ANTIMERIDIAN_DEG
  const initDays = initialWindowDays(refMs)
  const expDays = expandedWindowDays(refMs)

  const computeWindow = (days: number): [number, number] | null => {
    if (side === 'before') {
      const endMs = refMs - 1_000
      const startMs = Math.max(LANDSAT_L1_START_MS, refMs - days * DAY_MS)
      return startMs <= endMs ? [startMs, endMs] : null
    }
    const startMs = refMs + 1_000
    const endMs = Math.min(nowMs, refMs + days * DAY_MS)
    return startMs <= endMs ? [startMs, endMs] : null
  }

  const w1 = computeWindow(initDays)
  if (!w1) return []

  // Near the antimeridian (1982+), route Earth Search first to avoid PC's +-180 deg indexing gap.
  const primary: ProviderId = nearAntimeridian && w1[1] >= LANDSAT_L2_START_MS ? 'es' : 'pc'
  const secondary: ProviderId = primary === 'pc' ? 'es' : 'pc'

  let succeededProvider: ProviderId | null = null
  let lastError: Error | null = null

  const tryQuery = async (provider: ProviderId, win: [number, number]): Promise<{ ok: boolean; scenes: Scene[] }> => {
    const cols = collectionsForWindow(provider, win[0], win[1])
    if (cols.length === 0) return { ok: false, scenes: [] }
    try {
      const features = await fetchStacSearch(provider, side, cols, lon, lat, win[0], win[1], budget, signal)
      if (!succeededProvider) succeededProvider = provider
      return {
        ok: true,
        scenes: rankCandidates(features, provider, side, lon, lat, refMs, win[0], win[1]),
      }
    } catch (err) {
      if (isAbortError(err)) throw err
      lastError = err instanceof Error ? err : new Error(String(err))
      return { ok: false, scenes: [] }
    }
  }

  // Pass 1: primary provider on the tight window.
  const first = await tryQuery(primary, w1)
  if (first.scenes.length > 0) return first.scenes

  const w2 = expDays > initDays ? computeWindow(expDays) : null
  const hasWiderWindow = !!w2 && (w2[0] !== w1[0] || w2[1] !== w1[1])

  if (!first.ok) {
    // Primary errored (outage, timeout, HTTP 429/5xx): fail over to secondary provider.
    const fb = await tryQuery(secondary, w1)
    if (fb.scenes.length > 0) return fb.scenes
    if (fb.ok && hasWiderWindow && w2) {
      const fbWide = await tryQuery(secondary, w2)
      if (fbWide.scenes.length > 0) return fbWide.scenes
    }
  } else {
    // Primary responded cleanly with 0 scenes (e.g. polar winter or sparse historical archive):
    // widen the window once on primary, and if still empty check secondary once for catalog gaps.
    if (hasWiderWindow && w2) {
      const wide = await tryQuery(primary, w2)
      if (wide.scenes.length > 0) return wide.scenes
    }
    const altWin = w2 ?? w1
    if (collectionsForWindow(secondary, altWin[0], altWin[1]).length > 0) {
      const alt = await tryQuery(secondary, altWin)
      if (alt.scenes.length > 0) return alt.scenes
    }
  }

  if (!succeededProvider && lastError) {
    throw lastError
  }
  return []
}

// ---------- Public contract ----------

export async function searchScenes(
  query: { lon: number; lat: number; start: string; end: string },
  signal?: AbortSignal,
): Promise<{ before: Scene[]; after: Scene[] }> {
  throwIfAborted(signal)

  const lon = normalizeLon(query?.lon)
  const lat = normalizeLat(query?.lat)
  const startBound = parseIsoBound(query?.start)
  const endBound = parseIsoBound(query?.end)
  if (lon === null || lat === null || !startBound || !endBound) {
    return { before: [], after: [] }
  }

  const beforeCutoffMs = Math.min(startBound.startMs, endBound.startMs)
  const afterCutoffMs = Math.max(startBound.endMs, endBound.endMs)
  const nowMs = Date.now()

  // Fast exit before Landsat 1 (1972-07-25): zero network calls, zero invented coverage.
  if (beforeCutoffMs <= LANDSAT_L1_START_MS && afterCutoffMs < LANDSAT_L1_START_MS - 180 * DAY_MS) {
    return { before: [], after: [] }
  }

  // Normalize cache key (4 decimals ~= 11 m) so repeat openings of the same fire hit memory.
  const cacheKey = `${lon.toFixed(4)}|${lat.toFixed(4)}|${beforeCutoffMs}|${afterCutoffMs}`
  const cached = readCache(cacheKey, nowMs)
  if (cached) return cached

  let shared = inFlight.get(cacheKey)
  if (!shared) {
    const controller = new AbortController()
    const beforeBudget: RequestBudget = { remaining: MAX_REQUESTS_PER_SIDE }
    const afterBudget: RequestBudget = { remaining: MAX_REQUESTS_PER_SIDE }
    const promise = Promise.all([
      searchSide('before', lon, lat, beforeCutoffMs, nowMs, beforeBudget, controller.signal),
      searchSide('after', lon, lat, afterCutoffMs, nowMs, afterBudget, controller.signal),
    ])
      .then(([before, after]) => {
        const result: SceneSearchResult = { before, after }
        writeCache(cacheKey, result, Date.now())
        return result
      })
      .finally(() => {
        if (inFlight.get(cacheKey) === shared) inFlight.delete(cacheKey)
      })

    shared = { promise, controller, waiters: 0 }
    inFlight.set(cacheKey, shared)
  }

  shared.waiters++
  const current = shared

  return new Promise<SceneSearchResult>((resolve, reject) => {
    let settled = false

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort)
    }

    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      current.waiters = Math.max(0, current.waiters - 1)
      if (current.waiters === 0) current.controller.abort()
      reject(abortError())
    }

    if (signal) {
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }

    current.promise.then(
      (res) => {
        if (settled) return
        settled = true
        cleanup()
        current.waiters = Math.max(0, current.waiters - 1)
        resolve(cloneResult(res))
      },
      (err) => {
        if (settled) return
        settled = true
        cleanup()
        current.waiters = Math.max(0, current.waiters - 1)
        reject(err)
      },
    )
  })
}

// Keep the registered terrain layers separate from the mixed-sensor catalogue.
// Only a verified Sentinel L2A item can supply the co-registered SCL and RGB pair.
export async function sentinelCandidates(query: SceneQuery, side: Side, signal: AbortSignal) {
  const lon = normalizeLon(query.lon), lat = normalizeLat(query.lat)
  const start = parseIsoBound(query.start), end = parseIsoBound(query.end)
  if (lon == null || lat == null || !start || !end || start.startMs < Date.UTC(2016,0,1)) return []
  const first = Math.min(start.startMs, end.startMs), last = Math.max(start.endMs, end.endMs)
  const before = side === 'before'
  const from = before ? first - 45 * DAY_MS : last + 1
  const to = Math.min(Date.now(), before ? first - 1 : last + 45 * DAY_MS)
  if (from > to) return []
  const features = await fetchStacSearch('pc', side, ['sentinel-2-l2a'], lon, lat, from, to, { remaining: 1 }, signal)
  return rankCandidates(features.filter(f => f?.collection === 'sentinel-2-l2a'), 'pc', side, lon, lat, before ? first : last, from, to, 8)
}
