import type { Box, Point } from '../data'

// Camera landmarks and locator only. Trace the displayed cells on demand so
// the flight never visits a later step or invents a perimeter around a point.
export function cellRings(w: number, h: number, [west, south, east, north]: Box, visible: (i: number) => boolean): Point[][] {
  const stride = w + 1
  const edges = new Uint8Array(stride * (h + 1))
  // Walk clockwise around each pixel in image coordinates. Interior edges
  // occur twice in opposite directions and can be omitted entirely.
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (!visible(i)) continue
      const v = i + y
      if (!y || !visible(i - w)) edges[v] |= 1
      if (x + 1 === w || !visible(i + 1)) edges[v + 1] |= 2
      if (y + 1 === h || !visible(i + w)) edges[v + stride + 1] |= 4
      if (!x || !visible(i - 1)) edges[v + stride] |= 8
    }
  }
  const moves = [1, stride, -1, -stride]
  const vertex = (i: number): Point => [
    west + (i % stride) * (east - west) / w,
    north - Math.floor(i / stride) * (north - south) / h,
  ]
  const rings: Point[][] = []
  for (let start = 0; start < edges.length; start++) {
    while (edges[start]) {
      const ring = [vertex(start)]
      let i = start
      let direction = 31 - Math.clz32(edges[i])
      do {
        edges[i] &= ~(1 << direction)
        i += moves[direction]
        if (i === start) break
        // At diagonally touching corners stay on the same foreground cell.
        const right = (direction + 1) & 3
        const next = edges[i] & (1 << right) ? right : 31 - Math.clz32(edges[i])
        if (next !== direction) ring.push(vertex(i))
        direction = next
      } while (direction >= 0)
      if (i === start && ring.length >= 3) rings.push([...ring, ring[0]])
    }
  }
  return rings
}
