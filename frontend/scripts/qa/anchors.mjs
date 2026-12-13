// Selection and labels need a point on land, never a centroid in a hole or the sea.
import assert from 'node:assert/strict'
import * as geo from '../../src/atlas/map/geo.ts'
const box = (x, y, w, h) => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
]
const cases = [
  [box(0, 0, 10, 10), box(2, 2, 6, 6)],
  [box(0, 0, 1, 2), box(8, 0, 1, 2)],
  [
    [
      [0, 0],
      [0, 5],
      [1, 5],
      [1, 1],
      [5, 1],
      [5, 0],
    ],
  ],
  [box(179.9, 0, 0.2, 0.1)],
  [box(-6, 48, 0.0000001, 0.0000001)],
]
for (const rings of cases) {
  const p = (geo.anchor ?? geo.centroid)(rings, [-4, -4])
  assert(p && geo.inside(p, rings), JSON.stringify({ rings, p }))
  assert.deepEqual(geo.anchor(rings, p), p)
}
assert.equal(geo.anchor([]), undefined)
console.log('anchors OK')
