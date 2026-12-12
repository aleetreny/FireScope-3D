import type { Analog } from '../../contracts/atlasV2'
export type Pool = 'studies' | 'regional' | 'effis' | 'world'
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
type Features = Record<Variable, number | null>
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
}
export interface Hit extends Analog {
  row: RecordRow
  parts: Partial<Features>
  shared: number
}
export const variables = (pool: Pool) =>
  (Object.keys(scales) as Variable[]).filter(
    (k) =>
      ['ha', 'month', 'lat', 'span', 'year'].includes(k) ||
      (pool === 'studies' && ['slope', 'elevation', 'wind', 'temp', 'rh', 'trees'].includes(k)) ||
      (pool === 'effis' && ['forest', 'natura', 'compact'].includes(k)),
  )
export function defaults(pool: Pool): Criteria {
  return {
    country: false,
    before: false,
    multiple: false,
    complete: false,
    minHa: null,
    maxHa: null,
    from: null,
    to: null,
    chosen: variables(pool).filter((v) => v !== 'year'),
    metric: 'ha',
  }
}
export function features(r: RecordRow): Features {
  const dated = r.start.length >= 10
  const span = dated && r.end.length >= 10 ? (Date.parse(r.end) - Date.parse(r.start)) / 3600000 : NaN
  const year = Number(r.start.slice(0, 4))
  return {
    ha: r.ha && r.ha > 0 ? r.ha : null,
    lat: r.lat,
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
function allowed(row: RecordRow, f: Features, query: RecordRow, c: Criteria) {
  return !(
    (c.country && (query.country === 'ZZ' || row.country !== query.country)) ||
    (c.before && (row.end.length < 10 || query.start.length < 10 || row.end.slice(0, 10) >= query.start.slice(0, 10))) ||
    (c.multiple && (row.curve?.length ?? 0) < 2) ||
    (c.minHa != null && (f.ha == null || f.ha < c.minHa)) ||
    (c.maxHa != null && (f.ha == null || f.ha > c.maxHa)) ||
    (c.from != null && (f.year == null || f.year < c.from)) ||
    (c.to != null && (f.year == null || f.year > c.to))
  )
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
    for (const x of xs) {
      const slot = Math.floor((12 * (transform(x) - transform(min))) / (transform(max) - transform(min) || 1))
      bars[Math.min(11, slot)]++
    }
    return bars
  }
  return { all, matched, min, max, log, base: buckets(values), selected: buckets(hits) }
}
export function rank(rows: RecordRow[], target: RecordRow, c: Criteria, pool: Pool) {
  const targetKey = identity(target)
  const query = rows.find((r) => identity(r) === targetKey) ?? target
  const ref = features(query)
  const keys = c.chosen.filter((k) => ref[k] != null)
  const best: Hit[] = []
  const values: number[] = []
  let eligible = 0,
    missing = 0
  for (const row of rows) {
    if (identity(row) === targetKey) continue
    const f = features(row)
    if (!allowed(row, f, query, c)) continue
    let shared = 0,
      sum = 0
    for (const key of keys) {
      if (f[key] == null) sum += 1
      else {
        shared++
        sum += gap(key, ref[key]!, f[key])
      }
    }
    if (!shared || shared < (c.complete ? keys.length : Math.ceil(keys.length / 2))) {
      missing++
      continue
    }
    eligible++
    const value = f[c.metric]
    if (value != null) values.push(value)
    const distance = sum / keys.length
    if (best.length === 20 && distance > best[19].distance) continue
    const parts: Partial<Features> = {}
    for (const key of keys) parts[key] = f[key] == null ? null : gap(key, ref[key]!, f[key])
    best.push({
      id: row.id,
      distance,
      row,
      features: f,
      parts,
      shared,
      hours: f.span,
      sources: [row.source ?? (pool === 'effis' ? 'EFFIS · JRC' : 'GlobFire · JRC')],
    })
    best.sort((a, b) => a.distance - b.distance || b.shared - a.shared || (identity(a.row) < identity(b.row) ? -1 : 1))
    if (best.length > 20) best.pop()
  }
  const chosen = best.flatMap((h) => h.features[c.metric] ?? [])
  return {
    query,
    ref,
    keys,
    best,
    total: rows.length,
    eligible,
    missing,
    stats: distribution(values, chosen, c.metric, eligible, best.length),
  }
}
export type Results = ReturnType<typeof rank>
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
