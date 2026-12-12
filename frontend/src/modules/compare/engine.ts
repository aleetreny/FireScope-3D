import type { Analog } from '../../contracts/atlasV2'
export type Pool = 'studies' | 'regional' | 'effis' | 'world' | 'world-full'
export type Curve = [number, number][]
export interface RecordRow {
  id: string
  year?: number
  source?: string
  name?: string
  country: string
  start: string
  end: string
  lat: number
  lon: number
  ha: number | null
  curve?: Curve
  dated?: number | null
  regIndex?: number
  forest?: number | null
  natura?: number | null
  compact?: number | null
  wind?: number | null
  temp?: number | null
  rh?: number | null
  slope?: number | null
  elevation?: number | null
  trees?: number | null
}
// One unit of distance. Area and span are transformed before scaling.
export const scales = {
  ha: 1,
  month: 6,
  lat: 30,
  span: 1,
  year: 20,
  slope: 20,
  elevation: 1500,
  wind: 30,
  temp: 20,
  rh: 60,
  trees: 100,
  forest: 100,
  natura: 100,
  compact: 1,
}
export type Variable = keyof typeof scales
export type Features = Record<Variable, number | null>
export interface Criteria {
  country: boolean
  before: boolean
  multiple: boolean
  complete: boolean
  minHa: number | null
  maxHa: number | null
  from: number | null
  to: number | null
  chosen: Variable[]
  metric: Variable
  weights?: Partial<Record<Variable, number>>
  limit?: number
  maxKm?: number | null
  monthWindow?: number | null
  xMetric?: Variable
  yMetric?: Variable
}
export interface Hit extends Analog {
  row: RecordRow
  parts: Partial<Features>
  shared: number
  km?: number | null
}
export interface ScatterData {
  xKey: Variable
  yKey: Variable
  xLog: boolean
  yLog: boolean
  xMin: number
  xMax: number
  yMin: number
  yMax: number
  pairCount: number
  background: [number, number][]
  xMedianAll: number | null
  yMedianAll: number | null
}
export interface FullCoverage {
  requestedYears: number[]
  scannedYears: number[]
  failedYears: number[]
  cancelled: boolean
  done: boolean
  scannedRecords: number
  targetRecords: number
  totalGlobFire: number
  bytesLoaded: number
  elapsedMs: number
  trajectoriesLoaded?: boolean
}
export interface Preset {
  id: string
  label: { es: string; en: string; pt: string }
  chosen: Variable[]
  weights: Partial<Record<Variable, number>>
}
export const variables = (pool: Pool): Variable[] =>
  (Object.keys(scales) as Variable[]).filter(
    (k) =>
      ['ha', 'month', 'lat', 'span', 'year'].includes(k) ||
      (pool === 'studies' && ['slope', 'elevation', 'wind', 'temp', 'rh', 'trees'].includes(k)) ||
      (pool === 'effis' && ['forest', 'natura', 'compact'].includes(k)),
  )
export function weightOf(c: Criteria, key: Variable): number {
  const w = c.weights?.[key]
  return w == null || !Number.isFinite(w) ? 1 : Math.max(0, w)
}
export function resultLimit(c: Criteria): number {
  const k = c.limit ?? 20
  return Number.isFinite(k) && k > 0 ? Math.min(100, Math.max(1, Math.round(k))) : 20
}
export function presets(pool: Pool): Preset[] {
  const base = variables(pool).filter((v) => v !== 'year')
  const balanced: Preset = {
    id: 'balanced',
    label: { es: 'Equilibrado', en: 'Balanced', pt: 'Equilibrado' },
    chosen: base,
    weights: {},
  }
  if (pool === 'studies')
    return [
      balanced,
      {
        id: 'meteo',
        label: { es: 'Meteorología', en: 'Weather', pt: 'Meteorologia' },
        chosen: ['ha', 'month', 'wind', 'temp', 'rh'],
        weights: { wind: 2, temp: 2, rh: 2, ha: 1, month: 1 },
      },
      {
        id: 'terrain',
        label: { es: 'Relieve y bosque', en: 'Terrain & forest', pt: 'Relevo e floresta' },
        chosen: ['ha', 'lat', 'slope', 'elevation', 'trees'],
        weights: { slope: 2, elevation: 2, trees: 2, ha: 1, lat: 1 },
      },
    ]
  if (pool === 'effis')
    return [
      balanced,
      {
        id: 'landscape',
        label: { es: 'Paisaje y forma', en: 'Landscape & shape', pt: 'Paisagem e forma' },
        chosen: ['ha', 'month', 'forest', 'natura', 'compact'],
        weights: { forest: 2, natura: 2, compact: 2, ha: 1, month: 1 },
      },
      {
        id: 'scale',
        label: { es: 'Escala y estación', en: 'Scale & season', pt: 'Escala e estação' },
        chosen: ['ha', 'month', 'lat', 'span'],
        weights: { ha: 2, month: 2, lat: 1, span: 1 },
      },
    ]
  if (pool === 'world' || pool === 'world-full')
    return [
      balanced,
      {
        id: 'season',
        label: { es: 'Estación y latitud', en: 'Season & latitude', pt: 'Estação e latitude' },
        chosen: ['ha', 'month', 'lat', 'span'],
        weights: { month: 2, lat: 2, ha: 1, span: 1 },
      },
      {
        id: 'scale',
        label: { es: 'Tamaño y ventana', en: 'Size & span', pt: 'Área e intervalo' },
        chosen: ['ha', 'month', 'lat', 'span'],
        weights: { ha: 2, span: 2, month: 1, lat: 1 },
      },
    ]
  return [balanced]
}
export function defaults(pool: Pool): Criteria {
  const vars = variables(pool)
  const yMetric: Variable = pool === 'studies' ? 'wind' : pool === 'effis' ? 'forest' : 'span'
  return {
    country: false,
    before: false,
    multiple: false,
    complete: false,
    minHa: null,
    maxHa: null,
    from: null,
    to: null,
    chosen: vars.filter((v) => v !== 'year'),
    metric: 'ha',
    weights: {},
    limit: 20,
    maxKm: null,
    monthWindow: null,
    xMetric: 'ha',
    yMetric: vars.includes(yMetric) ? yMetric : 'lat',
  }
}
export function km(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const u = Math.PI / 180
  const h =
    Math.sin(((lat1 - lat2) * u) / 2) ** 2 +
    Math.cos(lat1 * u) * Math.cos(lat2 * u) * Math.sin(((lon1 - lon2) * u) / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)))
}
export function features(r: RecordRow): Features {
  const dated = r.start.length >= 10
  const span = dated && r.end.length >= 10 ? (Date.parse(r.end) - Date.parse(r.start)) / 3600000 : NaN
  const year = Number(r.start.slice(0, 4))
  return {
    ha: r.ha && r.ha > 0 ? r.ha : null,
    lat: Number.isFinite(r.lat) ? r.lat : null,
    month: dated ? Number(r.start.slice(5, 7)) : null,
    span: span >= 0 ? span : null,
    year: year || null,
    slope: r.slope ?? null,
    elevation: r.elevation ?? null,
    wind: r.wind ?? null,
    temp: r.temp ?? null,
    rh: r.rh ?? null,
    trees: r.trees ?? null,
    forest: r.forest ?? null,
    natura: r.natura ?? null,
    compact: r.compact ?? null,
  }
}
export const identity = (r: RecordRow) => (r.year ? r.year + '/' : '') + r.id.replace(/^es-effis-/, 'effis-')
export function gap(key: Variable, a: number, b: number) {
  let delta = Math.abs(a - b)
  if (key === 'ha') delta = Math.abs(Math.log10(a / b))
  if (key === 'span') delta = Math.abs(Math.log10((1 + a) / (1 + b)))
  if (key === 'month') delta = Math.min(delta, 12 - delta)
  return Math.min(1, delta / scales[key])
}
export function circularMonthGap(a: number, b: number): number {
  const d = Math.abs(a - b)
  return Math.min(d, 12 - d)
}
export function allowed(row: RecordRow, f: Features, query: RecordRow, ref: Features, c: Criteria, distKm?: number | null) {
  if (
    (c.country && (query.country === 'ZZ' || row.country !== query.country)) ||
    (c.before && (row.end.length < 10 || query.start.length < 10 || row.end.slice(0, 10) >= query.start.slice(0, 10))) ||
    (c.multiple && (row.curve?.length ?? 0) < 2) ||
    (c.minHa != null && (f.ha == null || f.ha < c.minHa)) ||
    (c.maxHa != null && (f.ha == null || f.ha > c.maxHa)) ||
    (c.from != null && (f.year == null || f.year < c.from)) ||
    (c.to != null && (f.year == null || f.year > c.to))
  )
    return false
  if (c.monthWindow != null && ref.month != null) {
    if (f.month == null || circularMonthGap(f.month, ref.month) > c.monthWindow) return false
  }
  if (c.maxKm != null && c.maxKm > 0 && Number.isFinite(query.lat) && Number.isFinite(query.lon)) {
    const d = distKm !== undefined ? distKm : Number.isFinite(row.lat) && Number.isFinite(row.lon) ? km(query.lat, query.lon, row.lat, row.lon) : null
    if (d == null || d > c.maxKm) return false
  }
  return true
}
export function quantile(sorted: number[], q: number) {
  if (!sorted.length) return null
  const x = (sorted.length - 1) * q
  const v = sorted[Math.floor(x)]
  return v + (sorted[Math.ceil(x)] - v) * (x % 1)
}
function stats(x: number[], n: number) {
  x.sort((a, b) => a - b)
  return { n: x.length, missing: n - x.length, quartiles: [0.25, 0.5, 0.75].map((q) => quantile(x, q)) }
}
export function distribution(values: number[], hits: number[], metric: Variable, n: number, count: number) {
  const all = stats(values, n),
    matched = stats(hits, count)
  const log = metric === 'ha' || metric === 'span'
  const transform = (x: number) => (log ? Math.log10(x + 1) : x)
  const min = values[0] ?? 0,
    max = values[values.length - 1] ?? 0
  const buckets = (xs: number[]) => {
    const bars = Array<number>(12).fill(0)
    const span = transform(max) - transform(min) || 1
    for (const x of xs) {
      const slot = Math.floor((12 * (transform(x) - transform(min))) / span)
      bars[Math.max(0, Math.min(11, slot))]++
    }
    return bars
  }
  return { all, matched, min, max, log, base: buckets(values), selected: buckets(hits) }
}
export type DistributionStats = ReturnType<typeof distribution>

// Deterministic reservoir sampler (Algorithm R with fixed mulberry32 seed) for 2D scatter background.
export class ScatterReservoir {
  readonly xKey: Variable
  readonly yKey: Variable
  readonly xLog: boolean
  readonly yLog: boolean
  readonly cap: number
  pairCount = 0
  xMin = Infinity
  xMax = -Infinity
  yMin = Infinity
  yMax = -Infinity
  points: [number, number][] = []
  private rng = 0x9e3779b9
  constructor(xKey: Variable, yKey: Variable, cap = 300) {
    this.xKey = xKey
    this.yKey = yKey
    this.xLog = xKey === 'ha' || xKey === 'span'
    this.yLog = yKey === 'ha' || yKey === 'span'
    this.cap = cap
  }
  private nextRand(): number {
    let t = (this.rng += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  add(x: number, y: number) {
    if (x < this.xMin) this.xMin = x
    if (x > this.xMax) this.xMax = x
    if (y < this.yMin) this.yMin = y
    if (y > this.yMax) this.yMax = y
    const n = ++this.pairCount
    if (this.points.length < this.cap) {
      this.points.push([x, y])
    } else {
      const j = Math.floor(this.nextRand() * n)
      if (j < this.cap) this.points[j] = [x, y]
    }
  }
  snapshot(): ScatterData {
    const xs = this.points.map((p) => p[0]).sort((a, b) => a - b)
    const ys = this.points.map((p) => p[1]).sort((a, b) => a - b)
    return {
      xKey: this.xKey,
      yKey: this.yKey,
      xLog: this.xLog,
      yLog: this.yLog,
      xMin: this.pairCount ? this.xMin : 0,
      xMax: this.pairCount ? this.xMax : 0,
      yMin: this.pairCount ? this.yMin : 0,
      yMax: this.pairCount ? this.yMax : 0,
      pairCount: this.pairCount,
      background: this.points.slice(),
      xMedianAll: quantile(xs, 0.5),
      yMedianAll: quantile(ys, 0.5),
    }
  }
}

export function chronicleCurve(days: Uint8Array, ha: number): { curve: Curve; dated: number | null } {
  const length = days.length
  if (!length || !(ha > 0)) return { curve: [], dated: null }
  const hist = new Uint32Array(254)
  let maxDay = -1
  for (let i = 0; i < length; i++) {
    const d = days[i]
    if (d < 254) {
      hist[d]++
      if (d > maxDay) maxDay = d
    }
  }
  const curve: Curve = []
  let known = 0
  for (let day = 0; day <= maxDay; day++) {
    const c = hist[day]
    if (c) {
      known += c
      curve.push([day * 24, Math.round(((ha * known) / length) * 1000) / 1000])
    }
  }
  return { curve, dated: known / length }
}

export interface Results {
  query: RecordRow
  ref: Features
  keys: Variable[]
  weights: Partial<Record<Variable, number>>
  best: Hit[]
  total: number
  eligible: number
  missing: number
  stats: DistributionStats
  scatter: ScatterData
  coverage?: FullCoverage
}

export function rank(rows: RecordRow[], target: RecordRow, c: Criteria, pool: Pool): Results {
  const targetKey = identity(target)
  const query = rows.find((r) => identity(r) === targetKey) ?? target
  const ref = features(query)
  const keys = c.chosen.filter((k) => ref[k] != null && weightOf(c, k) > 0)
  const keyWeights = keys.map((k) => weightOf(c, k))
  const totalWeight = keyWeights.reduce((s, w) => s + w, 0)
  const usedWeights: Partial<Record<Variable, number>> = {}
  for (let i = 0; i < keys.length; i++) usedWeights[keys[i]] = keyWeights[i]
  const kLimit = resultLimit(c)
  const xKey = c.xMetric ?? 'ha'
  const yKey = c.yMetric ?? (pool === 'studies' ? 'wind' : pool === 'effis' ? 'forest' : 'span')
  const scatter = new ScatterReservoir(xKey, yKey, 300)
  const best: Hit[] = []
  const values: number[] = []
  const hasQueryCoords = Number.isFinite(query.lat) && Number.isFinite(query.lon)
  let eligible = 0,
    missing = 0
  for (const row of rows) {
    if (identity(row) === targetKey) continue
    const f = features(row)
    const distKm =
      hasQueryCoords && Number.isFinite(row.lat) && Number.isFinite(row.lon)
        ? km(query.lat, query.lon, row.lat, row.lon)
        : null
    if (!allowed(row, f, query, ref, c, distKm)) continue
    let shared = 0,
      sum = 0
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]
      const w = keyWeights[i]
      if (f[key] == null) sum += w
      else {
        shared++
        sum += w * gap(key, ref[key]!, f[key]!)
      }
    }
    if (!shared || shared < (c.complete ? keys.length : Math.ceil(keys.length / 2))) {
      missing++
      continue
    }
    eligible++
    const value = f[c.metric]
    if (value != null) values.push(value)
    const xv = f[xKey],
      yv = f[yKey]
    if (xv != null && yv != null) scatter.add(xv, yv)
    const distance = sum / totalWeight
    if (best.length === kLimit && distance > best[kLimit - 1].distance) continue
    const parts: Partial<Features> = {}
    for (const key of keys) parts[key] = f[key] == null ? null : gap(key, ref[key]!, f[key]!)
    best.push({
      id: row.id,
      distance,
      row,
      features: f,
      parts,
      shared,
      hours: f.span,
      km: distKm != null ? Math.round(distKm * 10) / 10 : null,
      sources: [row.source ?? (pool === 'effis' ? 'EFFIS · JRC' : 'GlobFire · JRC')],
    })
    best.sort((a, b) => {
      if (a.distance !== b.distance) return a.distance - b.distance
      if (b.shared !== a.shared) return b.shared - a.shared
      const ia = identity(a.row),
        ib = identity(b.row)
      return ia < ib ? -1 : ia > ib ? 1 : 0
    })
    if (best.length > kLimit) best.pop()
  }
  const chosen = best.flatMap((h) => h.features[c.metric] ?? [])
  return {
    query,
    ref,
    keys,
    weights: usedWeights,
    best,
    total: rows.length,
    eligible,
    missing,
    stats: distribution(values, chosen, c.metric, eligible, best.length),
    scatter: scatter.snapshot(),
  }
}
export function observed(curve: Curve | undefined, h: number) {
  if (!curve?.length || h < curve[0][0] || h > curve[curve.length - 1][0]) return null
  let i = curve.length - 1
  while (i > 0 && curve[i][0] > h) i--
  return curve[i]
}

// A diagnostic of rank sensitivity, not a confidence interval. Reapply all
// eligibility rules, including the missing-data threshold, on each deletion.
export function stability(rows: RecordRow[], target: RecordRow, c: Criteria, pool: Pool, base: Results) {
  const original = new Set(base.best.map((h) => identity(h.row)))
  return base.keys.map((key) => {
    const { best } = rank(rows, target, { ...c, chosen: c.chosen.filter((v) => v !== key) }, pool)
    return { key, retained: best.filter((h) => original.has(identity(h.row))).length, available: best.length }
  })
}
export type Stability = ReturnType<typeof stability>
