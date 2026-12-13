// Geometry helpers: source rings (even-odd, holes listed as plain rings) to GeoJSON polygons,
// simple measures for labels, and point-in-outline tests for the hover readout.
// Maps can hold thousands of rings (Ourense: 11,536 in one map), so containment goes through two indexes,
// built once per ring list: a grid of ring boxes and, for long rings, their edges by horizontal band.
// They only skip rings and edges that cannot pass the plain tests, so every result is unchanged.
import type { Box, Point, Step } from '../data'

function areaOf(ring: Point[]) {
  let a = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1])
  return a / 2
}

/** Edges of a long ring bucketed by horizontal band: a ray from y only crosses edges whose span holds y. */
interface Bands {
  s: number
  n: number
  scale: number
  edges: number[][]
}
const bandCache = new WeakMap<Point[], Bands | null>()
const bandAt = (b: Bands, y: number) => Math.min(b.edges.length - 1, Math.max(0, Math.floor((y - b.s) * b.scale)))
function bandsOf(ring: Point[]) {
  let b = bandCache.get(ring)
  if (b !== undefined) return b
  b = null
  if (ring.length > 32) {
    let s = Infinity,
      n = -Infinity
    for (const p of ring) {
      if (p[1] < s) s = p[1]
      if (p[1] > n) n = p[1]
    }
    const count = Math.min(4096, ring.length >> 3)
    b = { s, n, scale: n > s ? count / (n - s) : 0, edges: Array.from({ length: count }, () => []) }
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const lo = bandAt(b, Math.min(ring[i][1], ring[j][1])),
        hi = bandAt(b, Math.max(ring[i][1], ring[j][1]))
      for (let k = lo; k <= hi; k++) b.edges[k].push(i)
    }
  }
  bandCache.set(ring, b)
  return b
}
export function inRing(p: Point, ring: Point[]) {
  return locate(p, ring, false) === true
}

// For grouping, a shared vertex has no inside/outside answer. Keep the
// half-open ray rule for the public point test used by the hover readout.
function locate([x, y]: Point, ring: Point[], checkBoundary: boolean) {
  let inside = false
  const b = bandsOf(ring)
  if (b && (y < b.s || y > b.n)) return false
  const edges = b?.edges[bandAt(b, y)]
  const count = edges?.length ?? ring.length
  for (let k = 0; k < count; k++) {
    const i = edges ? edges[k] : k
    const [xi, yi] = ring[i],
      [xj, yj] = ring[i ? i - 1 : ring.length - 1]
    if (checkBoundary &&
        x >= Math.min(xi, xj) && x <= Math.max(xi, xj) &&
        y >= Math.min(yi, yj) && y <= Math.max(yi, yj) &&
        (x - xi) * (yj - yi) === (y - yi) * (xj - xi)) return undefined
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

// Non-crossing rings can meet at a point (notably in the Bombers archive).
// Test the first unambiguous point, even when the ring starts at that contact.
function encloses(outer: Point[], child: Point[]) {
  for (let i = 0; i < child.length; i++) {
    const p = child[i], q = child[(i + 1) % child.length]
    const vertex = locate(p, outer, true)
    if (vertex !== undefined) return vertex
    const mid = locate([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], outer, true)
    if (mid !== undefined) return mid
  }
  return false
}

/** The usable rings of a list (three points or more) in a grid of their boxes: a cell lists, in ring order,
 * every ring whose box overlaps it, so a point is only tested against rings whose box can hold it. */
interface Grid {
  rings: Point[][]
  boxes: Box[]
  box: Box
  side: number
  sx: number
  sy: number
  cells: number[][]
}
const gridCache = new WeakMap<Point[][], Grid>()
const cellX = (g: Grid, x: number) => Math.min(g.side - 1, Math.max(0, Math.floor((x - g.box[0]) * g.sx)))
const cellY = (g: Grid, y: number) => Math.min(g.side - 1, Math.max(0, Math.floor((y - g.box[1]) * g.sy)))
function gridOf(list: Point[][]) {
  let g = gridCache.get(list)
  if (g) return g
  const rings = list.filter((r) => r.length > 2)
  const boxes = rings.map(boxOf)
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [w, s, e, n] of boxes) {
    if (w < box[0]) box[0] = w
    if (s < box[1]) box[1] = s
    if (e > box[2]) box[2] = e
    if (n > box[3]) box[3] = n
  }
  const side = Math.max(1, Math.min(256, Math.ceil(Math.sqrt(rings.length))))
  g = { rings, boxes, box, side, sx: box[2] > box[0] ? side / (box[2] - box[0]) : 0, sy: box[3] > box[1] ? side / (box[3] - box[1]) : 0, cells: Array.from({ length: side * side }, () => []) }
  for (let i = 0; i < rings.length; i++) {
    const [w, s, e, n] = boxes[i]
    for (let y = cellY(g, s), y1 = cellY(g, n); y <= y1; y++) for (let x = cellX(g, w), x1 = cellX(g, e); x <= x1; x++) g.cells[y * side + x].push(i)
  }
  gridCache.set(list, g)
  return g
}
const none: number[] = []
/** Rings of the grid whose box may hold the point, in ring order. */
function near(g: Grid, [x, y]: Point) {
  const [w, s, e, n] = g.box
  return x < w || x > e || y < s || y > n ? none : g.cells[cellY(g, y) * g.side + cellX(g, x)]
}

/** Even-odd containment across all rings of a step. */
export function inside(p: Point, rings: Point[][]) {
  const g = gridOf(rings)
  let k = false
  for (const i of near(g, p)) if (inRing(p, g.rings[i])) k = !k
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
  const g = gridOf(rings)
  const valid = g.rings,
    boxes = g.boxes
  const sizes = valid.map((r) => Math.abs(areaOf(r)))
  const parent = new Array<number>(valid.length).fill(-1)
  const depth = new Array<number>(valid.length).fill(0)
  for (let i = 0; i < valid.length; i++) {
    const p = valid[i][0],
      [bw, bs, be, bn] = boxes[i]
    let best = -1
    // a ring whose box holds this ring's box also holds its first vertex: the cell of that vertex lists it
    for (const j of near(g, p)) {
      if (i === j || sizes[j] <= sizes[i]) continue
      const [w, s, e, n] = boxes[j]
      if (bw < w || be > e || bs < s || bn > n) continue
      if (!encloses(valid[j], valid[i])) continue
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

/** Display anchor only. Never replace the surveyed position or use for analysis.
 * Choose the widest interior segment of a scanline through the largest piece.
 * Pair intersections across *all* rings to exclude holes, independent of winding. */
export function anchor(rings: Point[][], preferred?: Point): Point | undefined {
  const { rings: valid, boxes } = gridOf(rings)
  if (!valid.length) return
  if (preferred && inside(preferred, rings)) {
    // Decimal source points can lie exactly on a quantized diagonal, with
    // opposite containment decisions after projecting or serializing it.
    const [x, y] = preferred, d = 1e-10
    if (inside([x-d, y], rings) && inside([x+d, y], rings) &&
        inside([x, y-d], rings) && inside([x, y+d], rings)) return preferred
  }
  let largest = 0, size = 0
  for (let i = 0; i < valid.length; i++) {
    const area = Math.abs(areaOf(valid[i]))
    if (area > size) { largest = i; size = area }
  }
  const [, bottom, , top] = boxes[largest]
  if (!(top > bottom)) return
  // Avoid all vertices, including a horizontal edge exactly at the midpoint.
  const middle = (bottom + top) / 2
  let low = bottom, high = top
  for (const ring of valid) for (const [, y] of ring) {
    if (y <= middle) low = Math.max(low, y)
    else high = Math.min(high, y)
  }
  const y = (low + high) / 2, xs: number[] = []
  for (const ring of valid) {
    let [a, b] = ring[ring.length - 1]
    for (const [x, z] of ring) {
      if ((b > y) !== (z > y)) xs.push(a + (y - b) * (x - a) / (z - b))
      a = x
      b = z
    }
  }
  xs.sort((a, b) => a - b)
  let width = 0, result: Point | undefined
  for (let i = 1; i < xs.length; i += 2) {
    const w = xs[i] - xs[i - 1]
    if (w > width) { width = w; result = [(xs[i-1] + xs[i]) / 2, y] }
  }
  return result
}

/** Where the newest growth is: the vertex of this map farthest from the previous outline's centre. */
export function head(step: Step, previous?: Step): Point | undefined {
  const c = previous && centroid(previous.rings)
  if (!c) return anchor(step.rings)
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
  return best ?? anchor(step.rings)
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
      m += Math.hypot((((x1 - x0 + 540) % 360) - 180) * cos, y1 - y0) * 111.195
    }
  return m
}
export const compass = (deg: number) => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round((((deg % 360) + 360) % 360) / 22.5) % 16]
