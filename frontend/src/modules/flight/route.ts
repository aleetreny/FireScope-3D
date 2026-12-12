import type { Box, Point } from '../../atlas/data'
import { polygons } from '../../atlas/map/geo.ts'

const rad = Math.PI / 180
const wrap = (lon: number) => lon - 360 * Math.floor((lon + 180) / 360)
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
const north = (lat: number) => Math.asinh(Math.tan(clamp(lat, -85.051129, 85.051129) * rad))

type Stop = {
  view: 'overview' | 'edge' | 'site' | 'reverse' | 'overhead'
  center: Point
  pitch: number
  bearing: number
  span?: number
  sector?: number
  marker?: Point
}

export interface Route {
  stops: Stop[]
  // Local Mercator coordinates, scaled to metres at the first vertex.
  rings: Point[][]
  box: Box
  world: number
}

function bounds(rings: Point[][]): Box {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  for (const ring of rings) for (const [x, y] of ring) {
    w = Math.min(w, x)
    e = Math.max(e, x)
    s = Math.min(s, y)
    n = Math.max(n, y)
  }
  return [w, s, e, n]
}

function area(ring: Point[]) {
  let a = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1])
  }
  return Math.abs(a) / 2
}

/** Only the supplied, visible rings can generate landmarks. Neither an entry's
 * final area nor the enclosing box of a replay is a proxy for its current step. */
export function route(location: Point, visible?: Point[][]): Route {
  const valid = visible?.filter(r => r.length >= 3 && r.every(([x, y]) =>
    Number.isFinite(x) && Number.isFinite(y) && Math.abs(y) <= 90)) ?? []
  const [x0, y0] = valid[0]?.[0] ?? location
  const radius = 6378137 * Math.cos(clamp(y0, -85, 85) * rad)
  const world = 2 * Math.PI * radius
  const origin = north(y0)
  const toMap = ([x, y]: Point): Point => [wrap(x0 + x / (radius * rad)), Math.atan(Math.sinh(origin + y / radius)) / rad]
  // A common longitude branch keeps islands and holes together at the date line,
  // even if the catalogue's arithmetic centre is on the other side of the globe.
  const rings = valid.map(r => r.map(([x, y]): Point => [wrap(x - x0) * rad * radius, (north(y) - origin) * radius]))
    .filter(r => area(r) > 0)
  const parts = (polygons(rings) as Point[][][]).map(([rim, ...holes]) => {
    const [w, s, e, n] = bounds([rim])
    return { rim, size: area(rim) - holes.reduce((a, h) => a + area(h), 0), span: Math.max(e - w, n - s) }
  }).filter(p => p.size > 0).sort((a, b) => b.size - a.size)

  if (!parts.length) {
    const center: Point = [wrap(location[0]), clamp(location[1], -85.051129, 85.051129)]
    return {
      world: 2 * Math.PI * 6378137 * Math.cos(center[1] * rad), rings: [], box: [0, 0, 0, 0],
      stops: [
        { view: 'overview', center, pitch: 38, bearing: -18, span: 4200 },
        { view: 'site', center, pitch: 58, bearing: 24, span: 1150 },
        { view: 'reverse', center, pitch: 53, bearing: 110, span: 790 },
        { view: 'overhead', center, pitch: 0, bearing: 0, span: 2200 },
      ],
    }
  }

  const box = bounds(rings)
  const [w, s, e, n] = box
  const cx = (w + e) / 2, cy = (s + n) / 2
  const center = toMap([cx, cy])
  const angle = ([x, y]: Point) => Math.atan2(x - cx, y - cy) / rad
  const visits: { point: Point; span: number }[] = []
  const main = parts[0]
  // Give each major island a stop before filling the gaps on the largest
  // perimeter. All the close views centre on real exterior vertices, never a
  // bounding-box corner or a centroid that might fall in a hole.
  function visit(part: typeof main) {
    let point = part.rim[0], best = -Infinity
    for (const p of part.rim) {
      let score = -p[1] - 0.28 * p[0]
      if (visits.length) {
        score = Infinity
        for (const { point: [x, y] } of visits) score = Math.min(score, (x - p[0]) ** 2 + (y - p[1]) ** 2)
      }
      if (score > best) {
        best = score
        point = p
      }
    }
    if (visits.length && best < (part.span * 0.12) ** 2) return false
    visits.push({ point, span: clamp(Math.min(part.span * 0.58, Math.sqrt(part.size) * 1.3), 95, 4000) })
    return true
  }
  for (const part of parts.slice(0, 4)) if (parts.length <= 4 || part.size >= main.size * 0.01) visit(part)
  while (visits.length < 3) {
    if (!visit(main)) break
  }
  // Start on the near side. Follow adjacent landmarks instead of zigzagging
  // across the whole scar in the order in which they were selected.
  const start = angle(visits[0].point)
  const order = (p: Point) => (start - angle(p) + 360) % 360
  visits.sort((a, b) => order(a.point) - order(b.point))
  const stops: Stop[] = [{ view: 'overview', center, pitch: 40, bearing: -12 }]
  visits.forEach(({ point, span }, i) => stops.push({
    view: 'edge', center: toMap(point), marker: point, sector: (Math.round(angle(point) / 45) + 8) % 8,
    span, pitch: i % 2 ? 55 : 60, bearing: 10 - 37 * i,
  }))
  stops.push({ view: 'overhead', center, pitch: 0, bearing: 0 })
  return { stops, rings, box, world }
}

/** Fit the two establishing views in the usable stage. Detail scale follows
 * the island being inspected, independent of gaps between separate burns. */
export function camera(path: Route, index: number, width: number, height: number, phone: boolean, terrain: boolean) {
  const stop = path.stops[index]
  const padding = { top: Math.min(height * 0.2, phone ? 116 : 64), bottom: Math.min(height * 0.2, 70), left: 0, right: 0 }
  const w = Math.max(1, width), h = Math.max(1, height - padding.top - padding.bottom)
  const pitch = terrain ? stop.pitch : 0
  const bearing = terrain ? stop.bearing : 0
  const [west, south, east, north] = path.box
  const dx = east - west, dy = north - south
  const c = Math.abs(Math.cos(bearing * rad)), s = Math.abs(Math.sin(bearing * rad))
  const across = dx * c + dy * s, depth = dy * c + dx * s
  // With the atlas's default vertical field of view the focal length is 1.5
  // stage heights. Allow for the closer half of the tilted footprint growing
  // in perspective, as well as the foreshortening along the viewing axis.
  const near = depth * Math.sin(pitch * rad) / (3 * Math.max(1, height))
  const fit = Math.max(across / (w * 0.8), depth * Math.cos(pitch * rad) / (h * 0.82)) + near
  const mpp = stop.span ? stop.span / Math.min(w, h * 1.35) : Math.max(fit, 220 / Math.min(w, h))
  const zoom = clamp(Math.log2(path.world / (512 * mpp)), 0.4, stop.span ? 18.2 : 17.2)
  return { center: stop.center, zoom, bearing, pitch, padding }
}
