import assert from 'node:assert/strict'
import test from 'node:test'
import { camera, route } from './route.ts'

const rectangle = (x, y, w, h) => [[x, y], [x+w, y], [x+w, y+h], [x, y+h]]
const edges = path => path.stops.filter(s => s.view === 'edge')
const zoom = (path, index) => camera(path, index, 990, 580, false, true).zoom
const onRim = (p, rim) => rim.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9)

test('The overview fits every island, while detail visits exterior vertices, without moving or closing source rings', () => {
  const a = rectangle(-8.74, 42, 0.02, 0.01)
  const b = rectangle(-8.69, 42, 0.003, 0.002)
  const hole = rectangle(-8.739, 42.001, 0.018, 0.008)
  const source = [b, hole, a]
  const before = structuredClone(source)
  const path = route([10, 8], source)
  assert.deepEqual(source, before)
  assert.equal(edges(path).length, 3)
  for (const ring of [a, b]) assert(edges(path).some(stop => onRim(stop.center, ring)))
  assert(edges(path).every(stop => !onRim(stop.center, hole)))
  assert(path.stops[0].center[0] > a[1][0] && path.stops[0].center[0] < b[0][0])
  assert(zoom(path, 1) > zoom(path, 0) + 1)
})

test('Date line crossings and already unwrapped shapes stay on a single narrow branch', () => {
  const ring = rectangle(179.99, 62, 0.03, 0.012)
  const wrapped = ring.map(([x, y]) => [x > 180 ? x - 360 : x, y])
  const island = rectangle(-179.96, 62, .004, .005)
  for (const rim of [ring, wrapped, wrapped.toReversed()]) {
    const path = route([0, 62], [rim, island])
    assert(path.stops.every(s => Math.abs(s.center[0]) > 179.9 && Math.abs(s.center[0]) <= 180))
    assert(path.box[2] - path.box[0] < 3000)
    assert(zoom(path, 0) > 11)
    assert(edges(path).some(s => onRim(s.center, island)))
  }
})

test('No visible contour or unusable geometry means a location tour only', () => {
  const location = [-0.009813, 44.058995]
  const expected = route(location)
  for (const missing of [[], [[]], [[[1,2],[1,2],[1,2]]], [[[2,3],[4,5],[NaN,7]]]]) {
    assert.deepEqual(route(location, missing), expected)
  }
  assert(!expected.rings.length)
  assert(expected.stops.every(s => s.center[0] === location[0] && s.center[1] === location[1]))
  assert(zoom(expected, 2) > zoom(expected, 0) + 2)
})

test('Finite overview and distinct close-ups for a tiny burn and a large scar, including a narrow phone and flat mode', () => {
  for (const size of [0.0001, 2.5]) {
    const path = route([0, 0], [rectangle(-100, 31, size, size * 0.84)])
    for (const [w, h, phone] of [[998, 585, false], [320, 490, true], [740, 215, true]]) {
      const overview = camera(path, 0, w, h, phone, true)
      const close = camera(path, 1, w, h, phone, true)
      assert(close.zoom > overview.zoom + 0.9)
      assert(close.pitch > overview.pitch && close.pitch < 70)
      assert(close.zoom <= 19.5 && overview.zoom > 0)
      const flat = camera(path, 1, w, h, phone, false)
      assert.equal(flat.pitch, 0)
      assert.equal(flat.bearing, 0)
      assert.deepEqual(flat.center, close.center)
    }
  }
})
