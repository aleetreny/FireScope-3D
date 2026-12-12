import { rank, stability, type Criteria, type Curve, type Pool, type RecordRow, type Stability } from './engine'
import { decodeYearCurves, FullAggregator, type CompactYear, type FullYearIndex } from './globfire'

async function unzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength))
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buf
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}

export type WorkerRequest =
  | {
      kind?: 'pool'
      id: number
      check?: boolean
      url: string
      target: RecordRow
      criteria: Criteria
      pool: Exclude<Pool, 'world-full'>
    }
  | { kind: 'full-meta'; id: number; atlasBase: string }
  | {
      kind: 'full-scan'
      id: number
      atlasBase: string
      years: number[]
      target: RecordRow
      criteria: Criteria
    }
  | { kind: 'full-sensitivity'; id: number }
  | { kind: 'cancel'; id: number }
  | {
      kind: 'full-curves'
      id: number
      atlasBase: string
      targets: { key: string; year: number; regIndex: number; ha: number }[]
    }

const poolCache = new Map<string, Promise<RecordRow[]>>()
const yearCache = new Map<number, CompactYear>()
const MAX_CACHED_YEARS = 3

let metaCache: { atlasBase: string; promise: Promise<{ years: FullYearIndex[]; codes: string[]; totalGlobFire: number }> } | undefined
let lastPoolId = 0
let activeScanId = 0
let scanCtrl: AbortController | undefined
let curvesCtrl: AbortController | undefined
let lastFullSensitivity: { id: number; data: Stability } | undefined

const decoder = new TextDecoder()

function rememberYear(data: CompactYear) {
  yearCache.delete(data.year)
  yearCache.set(data.year, data)
  while (yearCache.size > MAX_CACHED_YEARS) {
    const oldest = yearCache.keys().next().value
    if (oldest != null) yearCache.delete(oldest)
    else break
  }
}

function getPool(url: string): Promise<RecordRow[]> {
  let job = poolCache.get(url)
  if (!job) {
    job = fetch(url)
      .then(async (r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status)
        const records = JSON.parse(decoder.decode(await unzip(await r.arrayBuffer())))
        if (!Array.isArray(records) || !records.length) throw new Error('Invalid register')
        return records as RecordRow[]
      })
      .catch((err) => {
        poolCache.delete(url)
        throw err
      })
    poolCache.set(url, job)
  }
  return job
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<{ data: T; bytes: number }> {
  const r = await fetch(url, { signal })
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url)
  const raw = await r.arrayBuffer()
  const bytes = raw.byteLength
  const data = JSON.parse(decoder.decode(await unzip(raw))) as T
  return { data, bytes }
}

async function fetchBin(url: string, signal?: AbortSignal): Promise<{ buf: ArrayBuffer; bytes: number }> {
  const r = await fetch(url, { signal })
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url)
  const raw = await r.arrayBuffer()
  const bytes = raw.byteLength
  const buf = await unzip(raw)
  return { buf, bytes }
}

function getFullMeta(atlasBase: string, signal?: AbortSignal) {
  if (!metaCache || metaCache.atlasBase !== atlasBase) {
    const promise = Promise.all([
      fetchJson<{ years: FullYearIndex[] }>(atlasBase + 'global-atlas/index.json', signal),
      fetchJson<string[]>(atlasBase + 'geography/countries.json', signal),
    ])
      .then(([idx, cc]) => {
        if (!Array.isArray(idx.data?.years) || !Array.isArray(cc.data)) {
          throw new Error('Invalid GlobFire metadata')
        }
        const years = idx.data.years.map((y) => ({ year: y.year, count: y.count }))
        const totalGlobFire = years.reduce((s, y) => s + y.count, 0)
        return { years, codes: cc.data, totalGlobFire }
      })
      .catch((err) => {
        if (metaCache?.atlasBase === atlasBase) metaCache = undefined
        throw err
      })
    metaCache = { atlasBase, promise }
  }
  return metaCache.promise
}

async function loadYear(atlasBase: string, year: number, expectedCount: number, signal: AbortSignal): Promise<CompactYear> {
  const hit = yearCache.get(year)
  if (hit) {
    rememberYear(hit)
    return { ...hit, bytes: 0 }
  }
  const [pts, cc, ga] = await Promise.all([
    fetchBin(atlasBase + 'points/' + year + '.bin', signal),
    fetchBin(atlasBase + 'countries/' + year + '.bin', signal),
    fetchJson<{ grid: [number, number, number][] }>(atlasBase + 'global-atlas/' + year + '.json', signal),
  ])
  const count = pts.buf.byteLength / 16
  if (!Number.isInteger(count) || count !== expectedCount || cc.buf.byteLength !== count || !Array.isArray(ga.data?.grid)) {
    throw new Error('Inconsistent GlobFire files for ' + year)
  }
  const compact: CompactYear = {
    year,
    count,
    points: pts.buf,
    countries: new Uint8Array(cc.buf),
    grid: ga.data.grid,
    bytes: pts.bytes + cc.bytes + ga.bytes,
  }
  rememberYear(compact)
  return compact
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError'
}

self.onmessage = async ({ data }: { data: WorkerRequest }) => {
  if (data.kind === 'cancel') {
    if (activeScanId === data.id && scanCtrl) scanCtrl.abort()
    if (curvesCtrl) {
      curvesCtrl.abort()
      curvesCtrl = undefined
    }
    return
  }

  if (data.kind === 'full-sensitivity') {
    if (lastFullSensitivity && lastFullSensitivity.id === data.id) {
      self.postMessage({ id: data.id, sensitivity: lastFullSensitivity.data })
    }
    return
  }

  if (data.kind === 'full-meta') {
    try {
      const meta = await getFullMeta(data.atlasBase)
      self.postMessage({
        id: data.id,
        meta: {
          years: meta.years,
          totalGlobFire: meta.totalGlobFire,
          cachedYears: [...yearCache.keys()],
        },
      })
    } catch {
      self.postMessage({ id: data.id, metaError: true })
    }
    return
  }

  if (data.kind === 'full-curves') {
    if (curvesCtrl) curvesCtrl.abort()
    const ctrl = new AbortController()
    curvesCtrl = ctrl
    const byYear = new Map<number, { key: string; regIndex: number; ha: number }[]>()
    for (const t of data.targets) {
      const list = byYear.get(t.year)
      if (list) list.push(t)
      else byYear.set(t.year, [t])
    }
    const curves: Record<string, { curve: Curve; dated: number | null }> = {}
    const failedYears: number[] = []
    let bytesLoaded = 0
    for (const [year, items] of byYear.entries()) {
      if (ctrl.signal.aborted) return
      try {
        const { buf, bytes } = await fetchBin(data.atlasBase + 'days/' + year + '.bin', ctrl.signal)
        bytesLoaded += bytes
        const decoded = decodeYearCurves(buf, items)
        for (const item of items) {
          const d = decoded.get(item.regIndex)
          if (d) curves[item.key] = d
        }
      } catch (err) {
        if (ctrl.signal.aborted || isAbort(err)) return
        failedYears.push(year)
      }
    }
    if (!ctrl.signal.aborted) {
      self.postMessage({ id: data.id, curves, failedYears, bytesLoaded })
    }
    return
  }

  if (data.kind === 'full-scan') {
    if (scanCtrl) scanCtrl.abort()
    if (curvesCtrl) {
      curvesCtrl.abort()
      curvesCtrl = undefined
    }
    activeScanId = data.id
    lastFullSensitivity = undefined
    const ctrl = new AbortController()
    scanCtrl = ctrl
    try {
      const meta = await getFullMeta(data.atlasBase, ctrl.signal)
      if (activeScanId !== data.id || ctrl.signal.aborted) return
      const byYear = new Map(meta.years.map((y) => [y.year, y.count]))
      const years = data.years.filter((y) => byYear.has(y))
      const targetRecords = years.reduce((s, y) => s + (byYear.get(y) ?? 0), 0)
      const agg = new FullAggregator(
        data.target,
        data.criteria,
        meta.codes,
        years,
        targetRecords,
        meta.totalGlobFire,
      )
      if (!years.length) {
        self.postMessage({
          id: data.id,
          done: true,
          progress: { currentYear: null, doneYears: 0, totalYears: 0, cachedYears: [...yearCache.keys()] },
          results: agg.snapshot(true, false),
        })
        return
      }
      let cancelled = false
      for (let idx = 0; idx < years.length; idx++) {
        if (activeScanId !== data.id) return
        if (ctrl.signal.aborted) {
          cancelled = true
          break
        }
        const year = years[idx]
        self.postMessage({
          id: data.id,
          progress: { currentYear: year, doneYears: idx, totalYears: years.length, cachedYears: [...yearCache.keys()] },
        })
        try {
          const compact = await loadYear(data.atlasBase, year, byYear.get(year)!, ctrl.signal)
          if (activeScanId !== data.id) return
          if (ctrl.signal.aborted) {
            cancelled = true
            break
          }
          agg.addYear(compact)
        } catch (err) {
          if (activeScanId !== data.id) return
          if (ctrl.signal.aborted || isAbort(err)) {
            cancelled = true
            break
          }
          agg.recordFailure(year)
        }
        const doneNow = idx === years.length - 1
        if (!doneNow) {
          self.postMessage({
            id: data.id,
            progress: {
              currentYear: years[idx + 1] ?? null,
              doneYears: idx + 1,
              totalYears: years.length,
              cachedYears: [...yearCache.keys()],
            },
            results: agg.snapshot(false, false),
          })
        }
      }
      if (activeScanId !== data.id) return
      lastFullSensitivity = { id: data.id, data: agg.sensitivity() }
      if (!cancelled && agg.scannedYears.length === 0 && agg.failedYears.length > 0) {
        self.postMessage({ id: data.id, error: true, failedYears: agg.failedYears })
        return
      }
      self.postMessage({
        id: data.id,
        done: true,
        progress: {
          currentYear: null,
          doneYears: agg.scannedYears.length + agg.failedYears.length,
          totalYears: years.length,
          cachedYears: [...yearCache.keys()],
        },
        results: agg.snapshot(true, cancelled),
      })
    } catch (err) {
      if (activeScanId !== data.id || ctrl.signal.aborted || isAbort(err)) return
      self.postMessage({ id: data.id, error: true })
    } finally {
      if (scanCtrl === ctrl) scanCtrl = undefined
    }
    return
  }

  // Static pools: studies, regional, effis, world
  if (scanCtrl) {
    scanCtrl.abort()
    scanCtrl = undefined
  }
  if (curvesCtrl) {
    curvesCtrl.abort()
    curvesCtrl = undefined
  }
  lastPoolId = data.id
  try {
    const pool = await getPool(data.url)
    if (lastPoolId !== data.id) return
    const results = rank(pool, data.target, data.criteria, data.pool)
    if (data.check) {
      self.postMessage({ id: lastPoolId, sensitivity: stability(pool, data.target, data.criteria, data.pool, results) })
    } else {
      self.postMessage({ id: lastPoolId, results })
    }
  } catch {
    if (lastPoolId === data.id) self.postMessage({ id: lastPoolId, error: true })
  }
}
