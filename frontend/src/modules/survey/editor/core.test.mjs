import test from 'node:test'
import assert from 'node:assert/strict'
import { add, commit, formatLngLat, insert, move, near, nearest, parseLngLat, redo, remove, segments, snapTo, start, undo } from './core.ts'

test('history: undo and redo restore every step, a new edit drops the redo branch', () => {
  let h = start([])
  h = commit(h, add(h.present, [1, 1], 'line'))
  h = commit(h, add(h.present, [2, 2], 'line'))
  h = commit(h, move(h.present, 0, [0, 0]))
  assert.deepEqual(h.present, [[0, 0], [2, 2]])
  h = undo(h)
  assert.deepEqual(h.present, [[1, 1], [2, 2]])
  h = undo(undo(h))
  assert.deepEqual(h.present, [])
  assert.equal(undo(h), h, 'undo at the start is a no-op')
  h = redo(redo(h))
  assert.deepEqual(h.present, [[1, 1], [2, 2]])
  h = commit(h, remove(h.present, 1))
  assert.equal(h.future.length, 0)
  assert.equal(redo(h), h)
  assert.equal(commit(h, [[1, 1]]), h, 'an identical geometry is not a new step')
})

test('history keeps a bounded number of steps', () => {
  let h = start([])
  for (let i = 0; i < 260; i++) h = commit(h, [[i, 0]])
  assert.equal(h.past.length, 200)
  assert.deepEqual(h.present, [[259, 0]])
})

test('point mode keeps a single point; line and polygon append and insert in order', () => {
  assert.deepEqual(add([[1, 1]], [5, 5], 'point'), [[5, 5]])
  const line = add(add([], [0, 0], 'line'), [1, 0], 'line')
  assert.deepEqual(insert(line, 1, [0.5, 0.2]), [[0, 0], [0.5, 0.2], [1, 0]])
  assert.deepEqual(segments([[0, 0], [1, 0], [1, 1]], 'polygon'), [[0, 1], [1, 2], [2, 0]])
  assert.deepEqual(segments([[0, 0], [1, 0], [1, 1]], 'line'), [[0, 1], [1, 2]])
  assert.deepEqual(segments([[0, 0]], 'point'), [])
})

test('antimeridian: a new vertex stays within 180° of its neighbour', () => {
  assert.deepEqual(near([-179.9, 10], [179.9, 10]), [180.1, 10])
  assert.deepEqual(near([179.9, 10], [-179.9, 10]), [-180.1, 10])
  assert.deepEqual(add([[179.5, 0]], [-179.5, 0], 'line'), [[179.5, 0], [180.5, 0]])
  assert.deepEqual(move([[179.5, 0], [180.5, 0]], 1, [-178, 1]), [[179.5, 0], [182, 1]])
})

test('nearest picks the closest screen point inside the radius only', () => {
  const pts = [[0, 0], [10, 0], [12, 0]]
  assert.equal(nearest(pts, [11.5, 0], 5), 2)
  assert.equal(nearest(pts, [50, 50], 5), -1)
})

test('snap prefers a reference vertex, then the closest point on an edge, within the radius', () => {
  const project = ([x, y]) => [x * 100, -y * 100]
  const ring = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]
  assert.deepEqual(snapTo([96, -4], [ring], project, 10), [1, 0])
  const e = snapTo([50, -6], [ring], project, 10)
  assert.ok(Math.abs(e[0] - 0.5) < 1e-9 && Math.abs(e[1]) < 1e-9)
  assert.equal(snapTo([50, -50], [ring], project, 10), null)
  // the lon/lat window skips far vertices but still finds an edge that crosses it
  let calls = 0
  const counted = (p) => (calls++, project(p))
  const long = [[-10, 0], [10, 0]]
  const hit = snapTo([20, -3], [long], counted, 10, [0.1, -0.1, 0.3, 0.1])
  assert.ok(Math.abs(hit[0] - 0.2) < 1e-9)
  assert.equal(calls, 2)
})

test('coordinates are written latitude first with hemispheres in each language', () => {
  assert.equal(formatLngLat([-7.100123, 42.361234], 'es'), '42,36123° N · 7,10012° O')
  assert.equal(formatLngLat([-7.100123, 42.361234], 'en'), '42.36123° N · 7.10012° W')
  assert.equal(formatLngLat([2.87, -33.5], 'pt'), '33,50000° S · 2,87000° E')
  assert.equal(formatLngLat([181, 0], 'en'), '0.00000° N · 179.00000° W')
})

test('typed coordinates: decimals, signs, hemispheres, DMS and reversed order', () => {
  const ok = (s) => {
    const r = parseLngLat(s)
    assert.ok(r.ok, s)
    return r.point.map((v) => Math.round(v * 1e6) / 1e6)
  }
  assert.deepEqual(ok('42.36123, -7.10012'), [-7.10012, 42.36123])
  assert.deepEqual(ok('42,36123 -7,10012'), [-7.10012, 42.36123])
  assert.deepEqual(ok('42,36123; -7,10012'), [-7.10012, 42.36123])
  assert.deepEqual(ok('42,36123° N · 7,10012° O'), [-7.10012, 42.36123])
  assert.deepEqual(ok('7.1 W 42.5 N'), [-7.1, 42.5])
  assert.deepEqual(ok(`42°21'40"N 7°6'0"W`), [-7.1, 42.361111])
  assert.deepEqual(ok('-33.9, 151.2'), [151.2, -33.9])
  assert.deepEqual(parseLngLat('42,36'), { ok: false, reason: 'count' })
  assert.deepEqual(parseLngLat(''), { ok: false, reason: 'count' })
  assert.deepEqual(parseLngLat('95, 10'), { ok: false, reason: 'range' })
  assert.deepEqual(parseLngLat('10, 190'), { ok: false, reason: 'range' })
})
