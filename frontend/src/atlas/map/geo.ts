// Geometry helpers: source rings (even-odd, holes listed as plain rings) to GeoJSON polygons,
// simple measures for labels, and point-in-outline tests for the hover readout.
import type { Box, Point, Step } from '../data'

function areaOf(ring: Point[]) {
  let a = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1])
  return a / 2
}
export function inRing([x, y]: Point, ring: Point[]) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i],
      [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
/** Even-odd containment across all rings of a step. */
export function inside(p: Point, rings: Point[][]) {
  let k = false
  for (const r of rings) if (r.length > 2 && inRing(p, r)) k = !k
  return k
}
function boxOf(ring: Point[]): Box {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  for (const [x, y] of ring) {
    if (x < w) w = x
    if (x > e) e = x
    if (y < s) s = y
    if (y > n) n = y
  }
  return [w, s, e, n]
}
const close = (r: Point[]) => (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) ? [...r, r[0]] : r)

/** Group even-odd rings into polygons with holes: depth parity decides outer or hole. */
export function polygons(rings: Point[][]): GeoJSON.Position[][][] {
  const valid = rings.filter((r) => r.length > 2)
  const boxes = valid.map(boxOf)
  const sizes = valid.map((r) => Math.abs(areaOf(r)))
  const parent = new Array<number>(valid.length).fill(-1)
  const depth = new Array<number>(valid.length).fill(0)
  for (let i = 0; i < valid.length; i++) {
    const p = valid[i][0],
      [bw, bs, be, bn] = boxes[i]
    let best = -1
    for (let j = 0; j < valid.length; j++) {
      if (i === j || sizes[j] <= sizes[i]) continue
      const [w, s, e, n] = boxes[j]
      if (bw < w || be > e || bs < s || bn > n) continue
      if (!inRing(p, valid[j])) continue
      depth[i]++
      if (best < 0 || sizes[j] < sizes[best]) best = j
    }
    parent[i] = best
  }
  const out = new Map<number, GeoJSON.Position[][]>()
  valid.forEach((r, i) => {
    if (depth[i] % 2 === 0) out.set(i, [close(r)])
  })
  valid.forEach((r, i) => {
    if (depth[i] % 2 === 1 && parent[i] >= 0) out.get(parent[i])?.push(close(r))
  })
  return [...out.values()]
}

export function centroid(rings: Point[][]): Point | undefined {
  let ax = 0, ay = 0, aa = 0
  for (const r of rings) {
    const a = areaOf(r)
    if (!Number.isFinite(a) || !a) continue
    const [w, s, e, n] = boxOf(r)
    ax += ((w + e) / 2) * Math.abs(a)
    ay += ((s + n) / 2) * Math.abs(a)
    aa += Math.abs(a)
  }
  return aa ? [ax / aa, ay / aa] : undefined
}

/** Where the newest growth is: the vertex of this map farthest from the previous outline's centre. */
export function head(step: Step, previous?: Step): Point | undefined {
  const c = previous && centroid(previous.rings)
  if (!c) return centroid(step.rings)
  const cos = Math.cos((c[1] * Math.PI) / 180)
  let best: Point | undefined, d = -1
  for (const r of step.rings)
    for (const p of r) {
      if (previous && inside(p, previous.rings)) continue
      const dd = ((p[0] - c[0]) * cos) ** 2 + (p[1] - c[1]) ** 2
      if (dd > d) {
        d = dd
        best = p
      }
    }
  return best ?? centroid(step.rings)
}

/** Bearing (degrees from north) of the growth between two maps, from centre to centre. */
export function growthBearing(step: Step, previous?: Step) {
  if (!previous) return null
  const a = centroid(previous.rings),
    b = head(step, previous)
  if (!a || !b) return null
  const cos = Math.cos((a[1] * Math.PI) / 180)
  const dx = (b[0] - a[0]) * cos,
    dy = b[1] - a[1]
  if (Math.hypot(dx, dy) < 1e-6) return null
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360
}

export function perimeterKm(rings: Point[][]) {
  let m = 0
  for (const r of rings)
    for (let i = 1; i < r.length; i++) {
      const [x0, y0] = r[i - 1],
        [x1, y1] = r[i]
      const cos = Math.cos((((y0 + y1) / 2) * Math.PI) / 180)
      m += Math.hypot((x1 - x0) * cos, y1 - y0) * 111.195
    }
  return m
}
export const compass = (deg: number) => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round((((deg % 360) + 360) % 360) / 22.5) % 16]
