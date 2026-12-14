// Pure state of the vertex editor: history, edits, snapping and coordinate text.
// No map or DOM here, so every rule can be tested with node --test.

export type LngLat = [number, number]
export type XY = [number, number]
export type Mode = 'point' | 'line' | 'polygon'
export type Locale = 'es' | 'en' | 'pt'

export interface History {
  past: LngLat[][]
  present: LngLat[]
  future: LngLat[][]
}

const LIMIT = 200
export const MIN_POINTS: Record<Mode, number> = { point: 1, line: 2, polygon: 3 }

export const same = (a: LngLat[], b: LngLat[]) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1])
export const start = (points: LngLat[]): History => ({ past: [], present: points.map((p) => [p[0], p[1]]), future: [] })
export const commit = (h: History, next: LngLat[]): History =>
  same(h.present, next) ? h : { past: [...h.past, h.present].slice(-LIMIT), present: next, future: [] }
export const undo = (h: History): History =>
  h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h
export const redo = (h: History): History =>
  h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h

/** Keep a new longitude within 180° of its neighbour, so a line can cross the antimeridian. */
export const near = (p: LngLat, ref?: LngLat): LngLat => {
  if (!ref) return p
  let lon = p[0]
  while (lon - ref[0] > 180) lon -= 360
  while (ref[0] - lon > 180) lon += 360
  return [lon, p[1]]
}

export function add(points: LngLat[], p: LngLat, mode: Mode): LngLat[] {
  return mode === 'point' ? [p] : [...points, near(p, points[points.length - 1])]
}
export const insert = (points: LngLat[], i: number, p: LngLat) => [...points.slice(0, i), near(p, points[i - 1] ?? points[i]), ...points.slice(i)]
export const move = (points: LngLat[], i: number, p: LngLat) => points.map((q, k) => (k === i ? near(p, points[i - 1] ?? points[i + 1]) : q))
export const remove = (points: LngLat[], i: number) => points.filter((_, k) => k !== i)

/** Segments between consecutive points; a polygon also closes its ring. */
export function segments(points: LngLat[], mode: Mode): [number, number][] {
  if (mode === 'point' || points.length < 2) return []
  const out: [number, number][] = points.slice(1).map((_, i) => [i, i + 1])
  if (mode === 'polygon' && points.length >= 3) out.push([points.length - 1, 0])
  return out
}

export const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Index of the closest screen point within radius, or -1. */
export function nearest(points: XY[], at: XY, radius: number) {
  let best = -1,
    d = radius
  points.forEach((p, i) => {
    const e = dist(p, at)
    if (e <= d) [best, d] = [i, e]
  })
  return best
}

/** Parameter of the closest point on segment ab to p, clamped to [0, 1]. */
export function along(a: XY, b: XY, p: XY) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1]
  const l = dx * dx + dy * dy
  return l ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0
}

/**
 * Snap a screen position to the closest reference vertex, else to the closest
 * point on a reference edge, within `radius` pixels. Vertices win so a corner
 * can be picked exactly. `box` limits the projected candidates to the lon/lat
 * window around the pointer, which keeps long outlines cheap.
 */
export function snapTo(
  at: XY,
  refs: LngLat[][],
  project: (p: LngLat) => XY,
  radius: number,
  box?: [number, number, number, number],
): LngLat | null {
  let vertex: LngLat | null = null,
    edge: LngLat | null = null,
    dv = radius,
    de = radius
  const inside = (p: LngLat) => !box || (p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3])
  const crosses = (p: LngLat, q: LngLat) =>
    !box || !(Math.max(p[0], q[0]) < box[0] || Math.min(p[0], q[0]) > box[2] || Math.max(p[1], q[1]) < box[1] || Math.min(p[1], q[1]) > box[3])
  for (const ref of refs) {
    const cache: XY[] = []
    const xy = (i: number) => (cache[i] ??= project(ref[i]))
    for (let i = 0; i < ref.length; i++) {
      const p = ref[i]
      if (inside(p)) {
        const d = dist(xy(i), at)
        if (d <= dv) [vertex, dv] = [p, d]
      }
      if (!i || !crosses(ref[i - 1], p)) continue
      const a = xy(i - 1),
        b = xy(i),
        q = ref[i - 1]
      const t = along(a, b, at)
      const d = dist([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], at)
      if (d <= de) [edge, de] = [[q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t], d]
    }
  }
  return vertex ?? edge
}

const HEMI: Record<Locale, { n: string; s: string; e: string; w: string }> = {
  es: { n: 'N', s: 'S', e: 'E', w: 'O' },
  en: { n: 'N', s: 'S', e: 'E', w: 'W' },
  pt: { n: 'N', s: 'S', e: 'E', w: 'O' },
}

const fixed = (v: number, locale: Locale, digits: number) =>
  Math.abs(v).toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false })

/** 42,36123° N · 7,10012° O, latitude first as in the rest of the atlas. 5 decimals ≈ 1 m. */
export function formatLngLat([lon, lat]: LngLat, locale: Locale, digits = 5) {
  const h = HEMI[locale]
  const x = ((((lon + 180) % 360) + 360) % 360) - 180
  return `${fixed(lat, locale, digits)}° ${lat < 0 ? h.s : h.n} · ${fixed(x, locale, digits)}° ${x < 0 ? h.w : h.e}`
}

export type Parsed = { ok: true; point: LngLat } | { ok: false; reason: 'count' | 'range' }

const NUM = String.raw`(\d+(?:[.,]\d+)?)`
const TOKEN = new RegExp(String.raw`([+\-−]?)\s*${NUM}\s*°?\s*(?:${NUM}\s*['′]\s*)?(?:${NUM}\s*(?:["″]|'')\s*)?([NSEWO])?`, 'g')

/**
 * Read "latitude, longitude" as people paste or type it: decimal point or
 * comma, signs or hemispheres (N S E W/O), or degrees, minutes and seconds.
 * Hemisphere letters may reverse the order ("7.1 W 42.3 N").
 */
export function parseLngLat(text: string): Parsed {
  const s = text.toUpperCase().replace(/[·;]/g, ' ')
  const values: { v: number; axis?: 'lat' | 'lon' }[] = []
  for (const m of s.matchAll(TOKEN)) {
    const [, sign, d, min, sec, hemi] = m
    if (!d) continue
    const n = (x?: string) => (x ? Number(x.replace(',', '.')) : 0)
    let v = n(d) + n(min) / 60 + n(sec) / 3600
    if (sign === '-' || sign === '−' || hemi === 'S' || hemi === 'W' || hemi === 'O') v = -v
    values.push({ v, axis: hemi === 'N' || hemi === 'S' ? 'lat' : hemi ? 'lon' : undefined })
  }
  if (values.length !== 2) return { ok: false, reason: 'count' }
  const [a, b] = values
  const [lat, lon] = a.axis === 'lon' || b.axis === 'lat' ? [b.v, a.v] : [a.v, b.v]
  if (!(Math.abs(lat) <= 85.05 && Math.abs(lon) <= 180)) return { ok: false, reason: 'range' }
  return { ok: true, point: [lon, lat] }
}
