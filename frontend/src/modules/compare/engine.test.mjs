import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { defaults, features, gap, identity, observed, presets, rank, quantile, stability } from './engine.ts'
import { decodeYearCurves, decodeYearRows, FullAggregator } from './globfire.ts'

const dist = process.env.FIRELINE_DIST
const root = dist ? resolve(dist, 'atlas') : fileURLToPath(new URL('../../../public/atlas/', import.meta.url))
const analogs = dist ? resolve(root, 'v2/analogs') : fileURLToPath(new URL('../../../../data/cache/v2/analogs/', import.meta.url))
const read = (name) => JSON.parse(gunzipSync(readFileSync(resolve(analogs, name + '.json.gz'))))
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

function loadRealYear(year) {
  const atlas = (rel) => readFileSync(resolve(root, rel))
  const unzipBuf = (b) => (b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b)
  const ptsRaw = atlas(`points/${year}.bin`)
  const ccRaw = atlas(`countries/${year}.bin`)
  const gaRaw = atlas(`global-atlas/${year}.json`)
  const pts = unzipBuf(ptsRaw)
  const cc = unzipBuf(ccRaw)
  const ga = JSON.parse(unzipBuf(gaRaw).toString('utf8'))
  return {
    year,
    count: cc.byteLength,
    points: pts.buffer.slice(pts.byteOffset, pts.byteOffset + pts.byteLength),
    countries: new Uint8Array(cc.buffer, cc.byteOffset, cc.byteLength),
    grid: ga.grid,
    bytes: ptsRaw.byteLength + ccRaw.byteLength + gaRaw.byteLength,
  }
}

const codes = JSON.parse(readFileSync(resolve(root, 'geography/countries.json'), 'utf8'))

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

test('multivariable weights, presets, radius, circular month window, top-k and 2D scatter', () => {
  const base = rank(pools.studies, study, defaults('studies'), 'studies')
  const unitWeighted = rank(
    pools.studies,
    study,
    { ...defaults('studies'), weights: Object.fromEntries(defaults('studies').chosen.map((k) => [k, 1])) },
    'studies',
  )
  assert.deepEqual(
    base.best.map((h) => [h.id, h.distance]),
    unitWeighted.best.map((h) => [h.id, h.distance]),
  )

  const meteo = presets('studies').find((p) => p.id === 'meteo')
  assert.ok(meteo)
  const weighted = rank(pools.studies, study, { ...defaults('studies'), chosen: meteo.chosen, weights: meteo.weights, limit: 10 }, 'studies')
  assert.equal(weighted.best.length, 10)
  for (const h of weighted.best) {
    const totalW = weighted.keys.reduce((s, k) => s + (weighted.weights[k] ?? 1), 0)
    const expected = weighted.keys.reduce((s, k) => s + (weighted.weights[k] ?? 1) * (h.parts[k] ?? 1), 0) / totalW
    assert.ok(Math.abs(h.distance - expected) < 1e-12)
  }

  const near = rank(pools.studies, study, { ...defaults('studies'), maxKm: 250, limit: 50 }, 'studies')
  assert.ok(near.best.length > 0 && near.best.every((h) => h.km != null && h.km <= 250))

  // Circular month window: December case with ±1 month keeps Nov, Dec, Jan only
  const decCase = { ...study, id: 'dec-test', start: '2020-12-15', end: '2020-12-18' }
  const winter = rank(pools.world, decCase, { ...defaults('world'), monthWindow: 1 }, 'world')
  assert.ok(winter.best.length === 20)
  for (const h of winter.best) {
    assert.ok([11, 12, 1].includes(h.features.month), `unexpected month ${h.features.month}`)
  }

  // Deterministic 2D scatter summary
  const s1 = rank(pools.world, study, { ...defaults('world'), xMetric: 'ha', yMetric: 'lat' }, 'world').scatter
  const s2 = rank(pools.world, study, { ...defaults('world'), xMetric: 'ha', yMetric: 'lat' }, 'world').scatter
  assert.deepEqual(s1, s2)
  assert.equal(s1.background.length, 300)
  assert.ok(s1.pairCount > 40000 && s1.xMin > 0 && s1.xMax >= s1.xMin)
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

test('sensitivity recalculates every subset with the original constraints', () => {
  const criteria = { ...defaults('studies'), country: true }
  const base = rank(pools.studies, study, criteria, 'studies')
  const out = stability(pools.studies, study, criteria, 'studies', base)
  assert.equal(out.length, base.keys.length)
  assert.ok(out.every((x) => x.retained <= 20 && x.available === 20))
  assert.ok(out.some((x) => x.retained < 20))
})

test('FullAggregator exact parity with brute-force rank() on full 2025 GlobFire (421,184 records)', () => {
  const y2025 = loadRealYear(2025)
  const allRows = decodeYearRows(y2025, codes)
  assert.equal(allRows.length, 421184)

  const ourense = allRows.find((r) => r.id === '21391187')
  assert.ok(ourense)

  // 1. Default criteria + self-exclusion + exact quartiles + single-pass leave-one-out sensitivity
  const crit = { ...defaults('world-full'), weights: { ha: 2, month: 1, lat: 1.5, span: 1 }, metric: 'ha' }
  const brute = rank(allRows, ourense, crit, 'world-full')
  const bruteSens = stability(allRows, ourense, crit, 'world-full', brute)

  const agg = new FullAggregator(ourense, crit, codes, [2025], 421184, 12567011)
  agg.addYear(y2025)
  const streamed = agg.snapshot(true, false)
  const streamedSens = agg.sensitivity()

  assert.equal(streamed.total, 421184)
  assert.equal(streamed.eligible, brute.eligible)
  assert.equal(streamed.missing, brute.missing)
  assert.equal(streamed.best.length, 20)
  assert.ok(streamed.best.every((h) => identity(h.row) !== '2025/21391187'))
  assert.deepEqual(
    streamed.best.map((h) => identity(h.row)),
    brute.best.map((h) => identity(h.row)),
  )
  for (let i = 0; i < 20; i++) {
    assert.ok(Math.abs(streamed.best[i].distance - brute.best[i].distance) < 1e-12)
    assert.equal(streamed.best[i].shared, brute.best[i].shared)
    assert.equal(streamed.best[i].km, brute.best[i].km)
  }
  assert.deepEqual(streamed.stats, brute.stats)
  assert.deepEqual(streamedSens, bruteSens)
  assert.equal(streamed.scatter.pairCount, brute.scatter.pairCount)
  assert.equal(streamed.scatter.xMin, brute.scatter.xMin)
  assert.equal(streamed.scatter.xMax, brute.scatter.xMax)

  // 2. Grid-cell spatial pruning (maxKm = 500) + country/monthWindow/span metric parity
  const regionalCrit = { ...defaults('world-full'), maxKm: 500, monthWindow: 1, metric: 'span', limit: 10 }
  const bruteReg = rank(allRows, ourense, regionalCrit, 'world-full')
  const aggReg = new FullAggregator(ourense, regionalCrit, codes, [2025], 421184, 12567011)
  aggReg.addYear(y2025)
  const streamReg = aggReg.snapshot(true, false)

  assert.equal(streamReg.eligible, bruteReg.eligible)
  assert.ok(streamReg.eligible > 0 && streamReg.eligible < 5000)
  assert.deepEqual(
    streamReg.best.map((h) => identity(h.row)),
    bruteReg.best.map((h) => identity(h.row)),
  )
  assert.deepEqual(streamReg.stats, bruteReg.stats)

  // 3. Latitude streaming quantiles within 0.01°
  const latCrit = { ...defaults('world-full'), country: true, metric: 'lat' }
  const bruteLat = rank(allRows, ourense, latCrit, 'world-full')
  const aggLat = new FullAggregator(ourense, latCrit, codes, [2025], 421184, 12567011)
  aggLat.addYear(y2025)
  const streamLat = aggLat.snapshot(true, false)
  assert.equal(streamLat.eligible, bruteLat.eligible)
  for (let q = 0; q < 3; q++) {
    assert.ok(Math.abs(streamLat.stats.all.quartiles[q] - bruteLat.stats.all.quartiles[q]) <= 0.01)
  }
})

test('FullAggregator cross-year before filter and FLC1 on-demand curve decoding match world.json.gz', () => {
  const y2024 = loadRealYear(2024)
  const all2024 = decodeYearRows(y2024, codes)
  const janQuery = {
    id: 'jan-test',
    start: '2025-01-05',
    end: '2025-01-10',
    ha: 500,
    lat: -33.5,
    lon: 150.5,
    country: 'AU',
  }
  const beforeCrit = { ...defaults('world-full'), before: true, country: true }
  const brute = rank(all2024, janQuery, beforeCrit, 'world-full')
  const agg = new FullAggregator(janQuery, beforeCrit, codes, [2024], y2024.count, 12567011)
  agg.addYear(y2024)
  const streamed = agg.snapshot(true, false)
  assert.equal(streamed.eligible, brute.eligible)
  assert.deepEqual(
    streamed.best.map((h) => identity(h.row)),
    brute.best.map((h) => identity(h.row)),
  )
  assert.ok(streamed.best.every((h) => h.row.end < '2025-01-05'))

  // Verify FLC1 curve decoding on 2025 matches all 1,646 sampled 2025 rows in world.json.gz
  const y2025 = loadRealYear(2025)
  const rows2025 = decodeYearRows(y2025, codes)
  const byId = new Map(rows2025.map((r) => [r.id, r]))
  const sampled2025 = pools.world.filter((r) => r.year === 2025)
  assert.equal(sampled2025.length, 1646)
  const daysRaw = readFileSync(resolve(root, 'days/2025.bin'))
  const daysBuf = gunzipSync(daysRaw)
  const targets = sampled2025.map((r) => ({ regIndex: byId.get(r.id).regIndex, ha: r.ha }))
  const decoded = decodeYearCurves(daysBuf.buffer.slice(daysBuf.byteOffset, daysBuf.byteOffset + daysBuf.byteLength), targets)
  assert.equal(decoded.size, sampled2025.length)
  for (const r of sampled2025) {
    const idx = byId.get(r.id).regIndex
    const got = decoded.get(idx)
    assert.equal(got.curve.length, r.curve.length)
    for (let k = 0; k < r.curve.length; k++) {
      assert.equal(got.curve[k][0], r.curve[k][0])
      // JS Math.round (half-up) vs Python round (half-to-even) can differ by 0.001 on exact .xxx5 ties
      assert.ok(Math.abs(got.curve[k][1] - r.curve[k][1]) <= 0.001001)
    }
    assert.ok(Math.abs(got.dated - r.dated) < 1e-12)
  }
})
