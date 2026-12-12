import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { defaults, features, gap, identity, observed, rank, quantile } from './engine.ts'

const read = (name) =>
  JSON.parse(gunzipSync(readFileSync(new URL('../../../../data/cache/v2/analogs/' + name + '.json.gz', import.meta.url))))
const pools = Object.fromEntries(['studies', 'regional', 'effis', 'world'].map((p) => [p, read(p)]))
const study = pools.studies.find((r) => r.id === 'pt-001')
const inputs = [
  study,
  pools.studies.find((r) => r.id.startsWith('gofer-')),
  pools.effis[0],
  pools.regional.find((r) => r.start.length === 4),
  pools.regional.find((r) => r.start.length === 10),
  pools.world[0],
  { ...pools.effis[0], id: 'es-' + pools.effis[0].id },
  {
    id: 'pinhao-2019-03-01',
    start: '2019-03-01T12:33Z',
    end: '2019-03-01T12:48Z',
    ha: 0.2272,
    lat: 41.394,
    lon: -7.615,
    country: 'PT',
  },
  { id: '21391187', year: 2025, start: '2025-08-13', end: '2025-08-26', ha: 37992, lat: 42.4, lon: -7.1, country: 'ES' },
]
for (const [pool, rows] of Object.entries(pools))
  test(pool + ' · all case families, stable ranking and no self or Spanish EFFIS duplicates', () => {
    for (const query of inputs) {
      const r = rank(rows, query, defaults(pool), pool)
      assert.equal(r.best.length, 20, query.id)
      assert.equal(r.stats.all.n + r.stats.all.missing, r.eligible)
      assert.equal(new Set(r.best.map((h) => identity(h.row))).size, 20)
      for (const [i, h] of r.best.entries()) {
        assert.notEqual(identity(h.row), identity(query))
        assert.ok(h.distance >= 0 && h.distance <= 1 && (!i || r.best[i - 1].distance <= h.distance))
        assert.ok(Math.abs(h.distance - Object.values(h.parts).reduce((s, v) => s + (v ?? 1), 0) / r.keys.length) < 1e-9)
      }
    }
  })
test('joint filtering, missing inputs, calendar precision and deterministic ties', () => {
  const c = { ...defaults('studies'), before: true, country: true, minHa: 500, maxHa: 5000, multiple: true, from: 2010, to: 2015 }
  const r = rank(pools.studies, study, c, 'studies')
  assert.ok(r.best.length > 0)
  for (const { row } of r.best) {
    assert.ok(
      row.country === 'PT' &&
        row.end.slice(0, 10) < study.start.slice(0, 10) &&
        row.ha >= 500 &&
        row.ha <= 5000 &&
        row.curve.length >= 2,
    )
  }
  assert.equal(features(inputs[3]).month, null)
  assert.equal(features(inputs[3]).span, null)
  assert.equal(features(inputs[4]).span, 0)
  assert.equal(gap('month', 12, 1), 1 / 6)
  const rows = [
    { ...study, id: 'z' },
    { ...study, id: 'a' },
    { ...study, id: 'b', ha: null },
  ]
  const portable = { ...defaults('studies'), chosen: ['lat', 'ha'] }
  assert.deepEqual(
    rank(rows, study, portable, 'studies').best.map((h) => h.id),
    ['a', 'z', 'b'],
  )
  assert.equal(rank(rows, study, { ...portable, complete: true }, 'studies').missing, 1)
  assert.equal(rank(rows, study, { ...portable, chosen: [] }, 'studies').best.length, 0)
})
test('no extrapolation or interpolation across missing maps, quartiles include zero', () => {
  const curve = [
    [3, 40],
    [10, 30],
  ]
  assert.equal(observed(curve, 2), null)
  assert.deepEqual(observed(curve, 8), [3, 40])
  assert.deepEqual(observed(curve, 10), [10, 30])
  assert.equal(observed(curve, 12), null)
  assert.equal(quantile([0, 1, 2, 4], 0.5), 1.5)
  assert.equal(quantile([], 0.5), null)
})
test('sensitivity recalculates every subset with the original constraints', async () => {
  const { stability } = await import('./engine.ts')
  const criteria = { ...defaults('studies'), country: true }
  const base = rank(pools.studies, study, criteria, 'studies')
  const out = stability(pools.studies, study, criteria, 'studies', base)
  assert.equal(out.length, base.keys.length)
  assert.ok(out.every((x) => x.retained <= 20 && x.available === 20))
  assert.ok(out.some((x) => x.retained < 20))
})
