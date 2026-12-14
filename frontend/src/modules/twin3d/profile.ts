import type { Point, Step } from '../../atlas/data'
import { inside } from '../../atlas/map/geo.ts'
import { geodesic, local } from '../survey/geometry.ts'
import { rad } from './terrain.ts'

export function physicalHeight(drawn: number | undefined, factor: number) {
  return drawn != null && Number.isFinite(drawn) && factor > 0 ? drawn / factor : null
}

// Sample each segment along the mountain transect, preserving the actual bends.
// Only the horizontal path and a continuous DEM are interpolated, never dates.
export function trace(vertices: Point[], spacing = 50) {
  if (vertices.length < 2) return []
  const route = local(vertices)
  const lengths = route.slice(1).map((b, i) => geodesic(route[i], b))
  const stride = Math.max(spacing, lengths.reduce((a, b) => a + b, 0) / 4096)
  let metres = 0
  const out = [{ point: vertices[0], metres }]
  for (const [i, length] of lengths.entries()) {
    const count = Math.ceil(length / stride)
    const [x, y] = route[i],
      [lon, lat] = route[i + 1]
    for (let j = 1; j <= count; j++) {
      const t = j / count
      const point: Point = j === count ? route[i + 1].slice() as Point : [x + t * (lon - x), y + t * (lat - y)]
      metres += length / count
      if(point[0]>180) point[0]-=360
      if(point[0]<-180) point[0]+=360
      out.push({ point, metres })
    }
  }
  return out
}

export function observation(point: Point, steps: Step[], step: number, clockMs: number, known?:ReadonlySet<number>) {
  let previous: string | null = null
  let gaps = 0
  for (let i = 0; i <= step && i < steps.length; i++) {
    if(known && !known.has(i))continue
    const s = steps[i]
    if (!(Date.parse(s.time) <= clockMs)) continue
    if (!s.rings.length || (s.missing?.length && inside(point, s.missing))) {
      gaps++
      continue
    }
    if (inside(point, s.rings)) {
      const lower = previous && Date.parse(previous) < Date.parse(s.time) ? previous : null
      return { lower, first: s.time, index: i, gaps, source: s.source, quality: s.quality }
    }
    previous = s.time
  }
  return { lower: null, first: null, gaps }
}

export function measure(path: ReturnType<typeof trace>, read: (point: Point) => number | null) {
  let ascent = 0,
    descent = 0,
    covered = 0
  let last: number | null = null
  const samples = path.map(({ point, metres }, i) => {
    const z = read(point)
    const run = i ? metres - path[i - 1].metres : 0
    let slope = null
    if (z != null && last != null && run > 0) {
      const rise = z - last
      slope = Math.atan2(rise, run) / rad
      ascent += Math.max(0, rise)
      descent += Math.max(0, -rise)
      covered += run
    }
    last = z
    return { point, metres, z, slope }
  })
  return { samples, ascent: covered ? ascent : null, descent: covered ? descent : null, covered }
}
