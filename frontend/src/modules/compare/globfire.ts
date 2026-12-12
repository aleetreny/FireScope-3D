import {
  chronicleCurve,
  features,
  identity,
  km,
  quantile,
  resultLimit,
  scales,
  ScatterReservoir,
  weightOf,
  type Criteria,
  type Curve,
  type DistributionStats,
  type Features,
  type FullCoverage,
  type Hit,
  type RecordRow,
  type Results,
  type Stability,
  type Variable,
} from './engine.ts'

export interface FullYearIndex {
  year: number
  count: number
}

export interface CompactYear {
  year: number
  count: number
  points: ArrayBuffer
  countries: Uint8Array
  grid: [number, number, number][]
  bytes: number
}

const DAY_MS = 86400000
const FULL_VARS: Variable[] = ['ha', 'month', 'lat', 'span', 'year']

export function isoDay(year: number, dayOffset: number): string {
  return new Date(Date.UTC(year, 0, 1) + dayOffset * DAY_MS).toISOString().slice(0, 10)
}

function wrapDeg(delta: number): number {
  let d = ((delta + 540) % 360) - 180
  if (d < -180) d += 360
  return d
}

// Safe lower bound (in km) from (qLat, qLon) to any point inside the 1° cell [x-0.5, x+0.5] x [y-0.5, y+0.5].
function cellMinKm(qLat: number, qLon: number, x: number, y: number): number {
  const cLat = Math.max(y - 0.5, Math.min(y + 0.5, qLat))
  const dCenter = wrapDeg(qLon - x)
  let cLon: number
  if (Math.abs(dCenter) <= 0.5) {
    cLon = qLon
  } else {
    cLon = dCenter > 0 ? x + 0.5 : x - 0.5
  }
  return km(qLat, qLon, cLat, cLon)
}

// Memory-bounded exact (for ha, span, month, year) and 0.01° (for lat) streaming distribution accumulator.
class StreamingStat {
  readonly metric: Variable
  readonly log: boolean
  n = 0
  min = Infinity
  max = -Infinity
  private bins: Uint32Array
  private overflow: number[] = []
  private readonly mode: 'ha' | 'span' | 'month' | 'year' | 'lat'

  constructor(metric: Variable) {
    this.metric = metric
    this.log = metric === 'ha' || metric === 'span'
    if (metric === 'ha') {
      this.mode = 'ha'
      this.bins = new Uint32Array(65536)
    } else if (metric === 'span') {
      this.mode = 'span'
      this.bins = new Uint32Array(512)
    } else if (metric === 'month') {
      this.mode = 'month'
      this.bins = new Uint32Array(13)
    } else if (metric === 'year') {
      this.mode = 'year'
      this.bins = new Uint32Array(128)
    } else {
      this.mode = 'lat'
      this.bins = new Uint32Array(18001)
    }
  }

  add(v: number) {
    this.n++
    if (v < this.min) this.min = v
    if (v > this.max) this.max = v
    if (this.mode === 'ha') {
      if (v >= 0 && v < 65536 && (v | 0) === v) this.bins[v]++
      else this.overflow.push(v)
    } else if (this.mode === 'span') {
      const days = v / 24
      if (days >= 0 && days < 512 && (days | 0) === days) this.bins[days]++
      else this.overflow.push(v)
    } else if (this.mode === 'month') {
      if (v >= 0 && v < 13) this.bins[v]++
    } else if (this.mode === 'year') {
      const idx = v - 1980
      if (idx >= 0 && idx < 128) this.bins[idx]++
      else this.overflow.push(v)
    } else {
      const idx = Math.max(0, Math.min(18000, Math.round((v + 90) * 100)))
      this.bins[idx]++
    }
  }

  private binValue(idx: number): number {
    if (this.mode === 'ha') return idx
    if (this.mode === 'span') return idx * 24
    if (this.mode === 'month') return idx
    if (this.mode === 'year') return idx + 1980
    return idx / 100 - 90
  }

  private orderStat(targetIdx: number, sortedOverflow: number[]): number {
    let acc = 0
    const bins = this.bins
    for (let i = 0; i < bins.length; i++) {
      const c = bins[i]
      if (!c) continue
      if (acc + c > targetIdx) return this.binValue(i)
      acc += c
    }
    return sortedOverflow[targetIdx - acc]
  }

  snapshot(hits: number[], eligible: number, matchedCount: number): DistributionStats {
    const sortedHits = hits.slice().sort((a, b) => a - b)
    const matched = {
      n: sortedHits.length,
      missing: matchedCount - sortedHits.length,
      quartiles: [0.25, 0.5, 0.75].map((q) => quantile(sortedHits, q)),
    }
    if (!this.n) {
      return {
        all: { n: 0, missing: eligible, quartiles: [null, null, null] },
        matched,
        min: 0,
        max: 0,
        log: this.log,
        base: Array<number>(12).fill(0),
        selected: Array<number>(12).fill(0),
      }
    }
    const sortedOverflow = this.overflow.length ? this.overflow.slice().sort((a, b) => a - b) : []
    const qAt = (q: number) => {
      const x = (this.n - 1) * q
      const lo = Math.floor(x)
      const hi = Math.ceil(x)
      const vLo = this.orderStat(lo, sortedOverflow)
      if (lo === hi) return vLo
      const vHi = this.orderStat(hi, sortedOverflow)
      return vLo + (vHi - vLo) * (x - lo)
    }
    const all = { n: this.n, missing: eligible - this.n, quartiles: [0.25, 0.5, 0.75].map(qAt) }
    const min = this.min
    const max = this.max
    const transform = (x: number) => (this.log ? Math.log10(x + 1) : x)
    const tMin = transform(min)
    const tSpan = transform(max) - tMin || 1
    const base = Array<number>(12).fill(0)
    const bins = this.bins
    for (let i = 0; i < bins.length; i++) {
      const c = bins[i]
      if (!c) continue
      const v = this.binValue(i)
      const slot = Math.max(0, Math.min(11, Math.floor((12 * (transform(v) - tMin)) / tSpan)))
      base[slot] += c
    }
    for (let i = 0; i < sortedOverflow.length; i++) {
      const v = sortedOverflow[i]
      const slot = Math.max(0, Math.min(11, Math.floor((12 * (transform(v) - tMin)) / tSpan)))
      base[slot]++
    }
    const selected = Array<number>(12).fill(0)
    for (const x of sortedHits) {
      const slot = Math.max(0, Math.min(11, Math.floor((12 * (transform(x) - tMin)) / tSpan)))
      selected[slot]++
    }
    return { all, matched, min, max, log: this.log, base, selected }
  }
}

interface SubEntry {
  key: string
  distance: number
  shared: number
}

function insertSub(list: SubEntry[], entry: SubEntry, limit: number) {
  if (list.length === limit) {
    const worst = list[limit - 1]
    if (
      entry.distance > worst.distance ||
      (entry.distance === worst.distance &&
        (entry.shared < worst.shared || (entry.shared === worst.shared && entry.key >= worst.key)))
    )
      return
  }
  list.push(entry)
  let pos = list.length - 1
  while (pos > 0) {
    const prev = list[pos - 1]
    const cur = list[pos]
    const less =
      cur.distance < prev.distance ||
      (cur.distance === prev.distance &&
        (cur.shared > prev.shared || (cur.shared === prev.shared && cur.key < prev.key)))
    if (!less) break
    list[pos - 1] = cur
    list[pos] = prev
    pos--
  }
  if (list.length > limit) list.pop()
}

export class FullAggregator {
  readonly query: RecordRow
  readonly ref: Features
  readonly criteria: Criteria
  readonly codes: string[]
  readonly keys: Variable[]
  readonly keyWeights: number[]
  readonly totalWeight: number
  readonly usedWeights: Partial<Record<Variable, number>>
  readonly limit: number
  readonly requestedYears: number[]
  readonly totalGlobFire: number
  readonly targetRecords: number

  private readonly minShared: number
  private readonly targetCcIdx: number
  private readonly targetYear: number | null
  private readonly targetIdNum: number
  private readonly qStartUtcMs: number
  private readonly hasQueryCoords: boolean
  private readonly qLat: number
  private readonly qLon: number
  private readonly maxKm: number | null
  private readonly monthWindow: number | null
  private readonly refMonth: number | null
  private readonly refHa: number
  private readonly refSpan: number
  private readonly refLat: number
  private readonly refYear: number
  private readonly xKey: Variable
  private readonly yKey: Variable

  private readonly best: Hit[] = []
  private readonly subBest: SubEntry[][]
  private readonly subTotalWeight: number[]
  private readonly subMinShared: number[]
  private readonly stat: StreamingStat
  private readonly scatter: ScatterReservoir

  scannedYears: number[] = []
  failedYears: number[] = []
  scannedRecords = 0
  eligible = 0
  missing = 0
  bytesLoaded = 0
  private readonly startedAt = Date.now()

  constructor(
    target: RecordRow,
    criteria: Criteria,
    codes: string[],
    requestedYears: number[],
    targetRecords: number,
    totalGlobFire: number,
  ) {
    this.query = target
    this.ref = features(target)
    this.criteria = criteria
    this.codes = codes
    this.requestedYears = requestedYears.slice()
    this.targetRecords = targetRecords
    this.totalGlobFire = totalGlobFire
    this.limit = resultLimit(criteria)
    this.keys = criteria.chosen.filter((k) => FULL_VARS.includes(k) && this.ref[k] != null && weightOf(criteria, k) > 0)
    this.keyWeights = this.keys.map((k) => weightOf(criteria, k))
    this.totalWeight = this.keyWeights.reduce((s, w) => s + w, 0)
    this.usedWeights = {}
    for (let i = 0; i < this.keys.length; i++) this.usedWeights[this.keys[i]] = this.keyWeights[i]
    this.minShared = criteria.complete ? this.keys.length : Math.ceil(this.keys.length / 2)

    this.targetCcIdx = criteria.country
      ? target.country === 'ZZ'
        ? -2
        : codes.indexOf(target.country)
      : -1
    this.targetYear = target.year ?? null
    const cleanId = target.id.replace(/^es-effis-/, 'effis-')
    this.targetIdNum = /^\d+$/.test(cleanId) ? Number(cleanId) : -1
    this.qStartUtcMs =
      target.start.length >= 10
        ? Date.UTC(
            Number(target.start.slice(0, 4)),
            Number(target.start.slice(5, 7)) - 1,
            Number(target.start.slice(8, 10)),
          )
        : NaN
    this.hasQueryCoords = Number.isFinite(target.lat) && Number.isFinite(target.lon)
    this.qLat = target.lat
    this.qLon = target.lon
    this.maxKm = criteria.maxKm != null && criteria.maxKm > 0 && this.hasQueryCoords ? criteria.maxKm : null
    this.monthWindow = criteria.monthWindow != null && this.ref.month != null ? criteria.monthWindow : null
    this.refMonth = this.ref.month
    this.refHa = this.ref.ha ?? NaN
    this.refSpan = this.ref.span ?? NaN
    this.refLat = this.ref.lat ?? NaN
    this.refYear = this.ref.year ?? NaN

    const metric = FULL_VARS.includes(criteria.metric) ? criteria.metric : 'ha'
    this.stat = new StreamingStat(metric)
    this.xKey = criteria.xMetric && FULL_VARS.includes(criteria.xMetric) ? criteria.xMetric : 'ha'
    this.yKey = criteria.yMetric && FULL_VARS.includes(criteria.yMetric) ? criteria.yMetric : 'span'
    this.scatter = new ScatterReservoir(this.xKey, this.yKey, 300)

    this.subBest = this.keys.length > 1 ? this.keys.map(() => []) : []
    this.subTotalWeight = this.keys.map((_, j) => this.totalWeight - this.keyWeights[j])
    this.subMinShared = this.keys.map(() =>
      criteria.complete ? this.keys.length - 1 : Math.ceil((this.keys.length - 1) / 2),
    )
  }

  addYear(data: CompactYear) {
    const { year, count, points, countries, grid, bytes } = data
    if (points.byteLength !== count * 16 || countries.byteLength !== count) {
      throw new Error('Inconsistent GlobFire binary register for ' + year)
    }
    this.scannedYears.push(year)
    this.scannedRecords += count
    this.bytesLoaded += bytes

    const c = this.criteria
    const keys = this.keys
    const keyLen = keys.length
    if (!keyLen) return

    // Quick year-level filter short-circuits
    if (c.from != null && year < c.from) return
    if (c.to != null && year > c.to) return
    if (c.country && this.targetCcIdx < 0) return

    let cutoffDay = Infinity
    if (c.before) {
      if (!Number.isFinite(this.qStartUtcMs)) return
      cutoffDay = Math.floor((this.qStartUtcMs - Date.UTC(year, 0, 1)) / DAY_MS)
      if (cutoffDay <= 0) return
    }

    // Precompute UTC month & year lookup for day offsets 0..500 (zero Date allocations in hot loop)
    const monthByDoy = new Uint8Array(512)
    const yearByDoy = new Uint16Array(512)
    const epochMs = Date.UTC(year, 0, 1)
    for (let d = 0; d < 512; d++) {
      const dt = new Date(epochMs + d * DAY_MS)
      monthByDoy[d] = dt.getUTCMonth() + 1
      yearByDoy[d] = dt.getUTCFullYear()
    }

    const view = new DataView(points)
    const minHa = c.minHa
    const maxHa = c.maxHa
    const filterCountry = c.country
    const targetCc = this.targetCcIdx
    const checkSelf = this.targetYear === year && this.targetIdNum >= 0
    const selfId = this.targetIdNum
    const maxKm = this.maxKm
    const monthWindow = this.monthWindow
    const refMonth = this.refMonth
    const qLat = this.qLat
    const qLon = this.qLon
    const hasCoords = this.hasQueryCoords
    const metric = this.stat.metric
    const xKey = this.xKey
    const yKey = this.yKey
    const limit = this.limit
    const totalW = this.totalWeight
    const minShared = this.minShared

    // Map active keys to compact indices for inner loop
    const keyCodes = new Uint8Array(keyLen) // 0=ha, 1=month, 2=lat, 3=span, 4=year
    for (let k = 0; k < keyLen; k++) {
      const name = keys[k]
      keyCodes[k] = name === 'ha' ? 0 : name === 'month' ? 1 : name === 'lat' ? 2 : name === 'span' ? 3 : 4
    }
    const keyW = this.keyWeights
    const hasSub = keyLen > 1
    const keyGaps = new Float64Array(keyLen)
    const keyOk = new Uint8Array(keyLen)
    const yearPrefix = year + '/'
    const inv65535 = 1 / 65535

    let i = 0
    for (let g = 0; g < grid.length; g++) {
      const cell = grid[g]
      const cx = cell[0]
      const cy = cell[1]
      const cellCount = cell[2]

      // Grid-cell spatial pruning when maxKm is active (1 km safety buffer for 6-decimal rounding)
      if (maxKm != null && cellMinKm(qLat, qLon, cx, cy) > maxKm + 1) {
        i += cellCount
        continue
      }

      const xBase = cx - 0.5
      const yBase = cy - 0.5

      for (let j = 0; j < cellCount; j++, i++) {
        const off = i * 16
        const idNum = view.getUint32(off, true)
        if (checkSelf && idNum === selfId) continue
        if (filterCountry && countries[i] !== targetCc) continue

        const rawHa = view.getUint32(off + 4, true)
        const haVal = rawHa > 0 ? rawHa : -1
        if (minHa != null && (haVal < 0 || haVal < minHa)) continue
        if (maxHa != null && (haVal < 0 || haVal > maxHa)) continue

        const first = view.getUint16(off + 8, true)
        const last = view.getUint16(off + 10, true)
        if (last >= cutoffDay) continue

        const month = first < 512 ? monthByDoy[first] : new Date(epochMs + first * DAY_MS).getUTCMonth() + 1
        if (monthWindow != null && refMonth != null) {
          const dm = Math.abs(month - refMonth)
          if (Math.min(dm, 12 - dm) > monthWindow) continue
        }

        const startYear = first < 512 ? yearByDoy[first] : new Date(epochMs + first * DAY_MS).getUTCFullYear()
        if (c.from != null && startYear < c.from) continue
        if (c.to != null && startYear > c.to) continue

        const lon = Math.round((xBase + view.getUint16(off + 12, true) * inv65535) * 1e6) / 1e6
        const lat = Math.round((yBase + view.getUint16(off + 14, true) * inv65535) * 1e6) / 1e6

        let distKm = -1
        if (maxKm != null) {
          distKm = km(qLat, qLon, lat, lon)
          if (distKm > maxKm) continue
        }

        const span = last >= first ? (last - first) * 24 : -1

        // Compute per-key gaps
        let shared = 0
        let sum = 0
        for (let k = 0; k < keyLen; k++) {
          const code = keyCodes[k]
          const w = keyW[k]
          let d = -1
          if (code === 0) {
            if (haVal > 0) {
              d = Math.abs(Math.log10(this.refHa / haVal)) / scales.ha
              if (d > 1) d = 1
            }
          } else if (code === 1) {
            const dm = Math.abs(this.refMonth! - month)
            d = Math.min(dm, 12 - dm) / scales.month
            if (d > 1) d = 1
          } else if (code === 2) {
            d = Math.abs(this.refLat - lat) / scales.lat
            if (d > 1) d = 1
          } else if (code === 3) {
            if (span >= 0) {
              d = Math.abs(Math.log10((1 + this.refSpan) / (1 + span))) / scales.span
              if (d > 1) d = 1
            }
          } else {
            d = Math.abs(this.refYear - startYear) / scales.year
            if (d > 1) d = 1
          }
          if (d < 0) {
            keyOk[k] = 0
            keyGaps[k] = 1
            sum += w
          } else {
            keyOk[k] = 1
            keyGaps[k] = d
            shared++
            sum += w * d
          }
        }

        // Single-pass leave-one-out sensitivity update (exact eligibility per subset)
        if (hasSub) {
          let rowKey: string | null = null
          for (let k = 0; k < keyLen; k++) {
            const subW = this.subTotalWeight[k]
            if (subW <= 0) continue
            const subShared = shared - keyOk[k]
            if (!subShared || subShared < this.subMinShared[k]) continue
            const subDist = (sum - keyW[k] * keyGaps[k]) / subW
            const subList = this.subBest[k]
            if (subList.length === limit && subDist > subList[limit - 1].distance) continue
            rowKey ??= yearPrefix + idNum
            insertSub(subList, { key: rowKey, distance: subDist, shared: subShared }, limit)
          }
        }

        if (!shared || shared < minShared) {
          this.missing++
          continue
        }

        this.eligible++

        // Streaming distribution update
        const mVal =
          metric === 'ha'
            ? haVal > 0
              ? haVal
              : NaN
            : metric === 'span'
              ? span >= 0
                ? span
                : NaN
              : metric === 'month'
                ? month
                : metric === 'year'
                  ? startYear
                  : lat
        if (Number.isFinite(mVal)) this.stat.add(mVal)

        // Streaming 2D scatter reservoir update
        const xVal =
          xKey === 'ha'
            ? haVal > 0
              ? haVal
              : NaN
            : xKey === 'span'
              ? span >= 0
                ? span
                : NaN
              : xKey === 'month'
                ? month
                : xKey === 'year'
                  ? startYear
                  : lat
        const yVal =
          yKey === 'ha'
            ? haVal > 0
              ? haVal
              : NaN
            : yKey === 'span'
              ? span >= 0
                ? span
                : NaN
              : yKey === 'month'
                ? month
                : yKey === 'year'
                  ? startYear
                  : lat
        if (Number.isFinite(xVal) && Number.isFinite(yVal)) this.scatter.add(xVal, yVal)

        // Top-k check (strict > preserves exact tie-breaking)
        const distance = sum / totalW
        if (this.best.length === limit && distance > this.best[limit - 1].distance) continue

        // Allocate Hit only when entering top-k candidates
        const idStr = String(idNum)
        const ccStr = this.codes[countries[i]] ?? 'ZZ'
        const startStr = isoDay(year, first)
        const endStr = isoDay(year, last)
        const row: RecordRow = {
          id: idStr,
          year,
          country: ccStr,
          lon,
          lat,
          start: startStr,
          end: endStr,
          ha: haVal > 0 ? haVal : null,
          regIndex: i,
        }
        const f: Features = {
          ha: haVal > 0 ? haVal : null,
          lat,
          month,
          span: span >= 0 ? span : null,
          year: startYear,
          slope: null,
          elevation: null,
          wind: null,
          temp: null,
          rh: null,
          trees: null,
          forest: null,
          natura: null,
          compact: null,
        }
        const parts: Partial<Features> = {}
        for (let k = 0; k < keyLen; k++) {
          const kName = keys[k]
          parts[kName] = keyOk[k] ? keyGaps[k] : null
        }
        const finalKm = distKm >= 0 ? distKm : hasCoords ? km(qLat, qLon, lat, lon) : null
        this.best.push({
          id: idStr,
          distance,
          row,
          features: f,
          parts,
          shared,
          hours: f.span,
          km: finalKm != null ? Math.round(finalKm * 10) / 10 : null,
          sources: ['GlobFire · JRC'],
        })
        this.best.sort((a, b) => {
          if (a.distance !== b.distance) return a.distance - b.distance
          if (b.shared !== a.shared) return b.shared - a.shared
          const ia = identity(a.row),
            ib = identity(b.row)
          return ia < ib ? -1 : ia > ib ? 1 : 0
        })
        if (this.best.length > limit) this.best.pop()
      }
    }
    if (i !== count) throw new Error('GlobFire grid count mismatch for ' + year)
  }

  recordFailure(year: number) {
    this.failedYears.push(year)
  }

  snapshot(done: boolean, cancelled: boolean): Results {
    const metric = this.stat.metric
    const chosen = this.best.flatMap((h) => h.features[metric] ?? [])
    const coverage: FullCoverage = {
      requestedYears: this.requestedYears.slice(),
      scannedYears: this.scannedYears.slice(),
      failedYears: this.failedYears.slice(),
      cancelled,
      done,
      scannedRecords: this.scannedRecords,
      targetRecords: this.targetRecords,
      totalGlobFire: this.totalGlobFire,
      bytesLoaded: this.bytesLoaded,
      elapsedMs: Date.now() - this.startedAt,
      trajectoriesLoaded: false,
    }
    return {
      query: this.query,
      ref: this.ref,
      keys: this.keys,
      weights: this.usedWeights,
      best: this.best.slice(),
      total: this.scannedRecords,
      eligible: this.eligible,
      missing: this.missing,
      stats: this.stat.snapshot(chosen, this.eligible, this.best.length),
      scatter: this.scatter.snapshot(),
      coverage,
    }
  }

  sensitivity(): Stability {
    const original = new Set(this.best.map((h) => identity(h.row)))
    return this.keys.map((key, idx) => {
      const list = this.subBest[idx] ?? []
      return {
        key,
        retained: list.filter((e) => original.has(e.key)).length,
        available: list.length,
      }
    })
  }
}

// Decode FLC1 cell burn days for selected register indices only (exact match with pipeline/analogs/world.py).
export function decodeYearCurves(
  daysBuf: ArrayBuffer,
  targets: { regIndex: number; ha: number }[],
): Map<number, { curve: Curve; dated: number | null }> {
  const bytes = new Uint8Array(daysBuf)
  if (bytes.byteLength < 8) throw new Error('Truncated FLC1 header')
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])
  if (magic !== 'FLC1') throw new Error('Invalid FLC1 header')
  const n = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, true)
  const wanted = new Map<number, number>()
  for (const t of targets) wanted.set(t.regIndex, t.ha)

  const ranges = new Map<number, [number, number]>()
  let p = 8
  let offset = 0
  for (let i = 0; i < n; i++) {
    let size = 0
    let shift = 0
    while (true) {
      if (p >= bytes.byteLength) throw new Error('Truncated FLC1 varint table')
      const b = bytes[p++]
      size += (b & 127) * 2 ** shift
      if (b < 128) break
      shift += 7
    }
    if (wanted.has(i)) ranges.set(i, [offset, size])
    offset += size
  }
  if (p + offset !== bytes.byteLength) throw new Error('Bad FLC1 cell total')

  const out = new Map<number, { curve: Curve; dated: number | null }>()
  for (const [idx, [relOffset, len]] of ranges.entries()) {
    const ha = wanted.get(idx) ?? 0
    const slice = bytes.subarray(p + relOffset, p + relOffset + len)
    out.set(idx, chronicleCurve(slice, ha))
  }
  return out
}

// Exact verification helper: decode an entire CompactYear into RecordRow[] (used in tests for 1:1 parity checks).
export function decodeYearRows(data: CompactYear, codes: string[]): RecordRow[] {
  const { year, count, points, countries, grid } = data
  const view = new DataView(points)
  const out: RecordRow[] = new Array(count)
  let i = 0
  for (const [cx, cy, cellCount] of grid) {
    for (let j = 0; j < cellCount; j++, i++) {
      const off = i * 16
      const idNum = view.getUint32(off, true)
      const rawHa = view.getUint32(off + 4, true)
      const first = view.getUint16(off + 8, true)
      const last = view.getUint16(off + 10, true)
      const dx = view.getUint16(off + 12, true)
      const dy = view.getUint16(off + 14, true)
      out[i] = {
        id: String(idNum),
        year,
        country: codes[countries[i]] ?? 'ZZ',
        lon: Math.round((cx - 0.5 + dx / 65535) * 1e6) / 1e6,
        lat: Math.round((cy - 0.5 + dy / 65535) * 1e6) / 1e6,
        start: isoDay(year, first),
        end: isoDay(year, last),
        ha: rawHa > 0 ? rawHa : null,
        regIndex: i,
      }
    }
  }
  return out
}
