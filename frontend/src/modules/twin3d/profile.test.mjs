import { strict as assert } from 'node:assert'
import test from 'node:test'
import { elevation } from './terrain.ts'
import { trace, measure, physicalHeight, observation } from './profile.ts'
import { importAreas, snapshot } from '../proTools/records.ts'
import { utc } from '../../i18n/field.ts'

test('DEM vertices, bilinear centre, signed elevation, no extrapolation and real zero', () => {
  const grid = { width: 2, height: 2, box: [0, 0, 1, 1], values: Int16Array.of(-5, 0, 5, 20) }
  assert.equal(elevation(grid, [0, 1]), -5)
  assert.equal(elevation(grid, [1, 0]), 20)
  assert.equal(elevation(grid, [0.5, 0.5]), 5)
  assert.equal(elevation(grid, [1.001, 0]), null)
  assert.equal(physicalHeight(0, 3), 0)
  assert.equal(physicalHeight(250, 2.5), 100)
  assert.equal(physicalHeight(undefined, 1), null)
  assert.equal(physicalHeight(30, 0), null)
})

test('Preserve vertices and never bridge a missing DEM sample', () => {
  const v = [
    [0, 0],
    [0.001, 0],
    [0.001, 0.001],
  ]
  const points = trace(v, 120)
  assert.deepEqual(
    points.map((p) => p.point),
    v,
  )
  assert(Math.abs(points[2].metres - 221.893766615) < 0.001)
  const heights = [10, null, 90]
  const result = measure(points, () => heights.shift())
  assert.equal(result.ascent, null)
  assert.equal(result.samples[2].slope, null)
  const slope = measure(points, (pt) => (pt[1] === 0 ? 0 : 110.57427582))
  assert(Math.abs(slope.samples[2].slope - 45) < 0.001)
})

const square = [
  [0, 0],
  [2, 0],
  [2, 2],
  [0, 2],
  [0, 0],
]
const hole = [
  [0.5, 0.5],
  [0.5, 1.5],
  [1.5, 1.5],
  [1.5, 0.5],
  [0.5, 0.5],
]
const steps = [[square, hole], [square], [square]].map((rings, i) => ({
  rings,
  missing: i === 1 ? [square] : [],
  time: new Date(i * 3600000).toISOString(),
  ha: i + 1,
}))
test('Holes, open lower bound, coverage gaps, rewind, clock and delivery step gates', () => {
  const at = (step, clock) => observation([1, 1], steps, step, clock)
  assert.equal(at(-1, 7200000).first, null)
  assert.equal(at(1, 7200000).first, null)
  assert.equal(at(2, 7199999).first, null)
  const h = at(2, 7200000)
  assert.equal(h.lower, steps[0].time)
  assert.equal(h.first, steps[2].time)
  assert.equal(h.gaps, 1)
  const first = observation([0.1, 0.1], steps, 2, 7200000)
  assert.equal(first.first, steps[0].time)
  assert.equal(first.lower, null)
})

test('Field notes, exports and report labels keep the precision of static records', () => {
  for (const start of ['1975', '2018-02-26', '2025-08-03T00:00:00.000Z', '']) {
    const p = {
      entry: { id: 'test', start, source: 'source', lon: 1, lat: 1 },
      steps: [{ ...steps[0], time: start }], step: 0, clockMs: Date.parse(start),
    }
    const oldNote = { point: [1, 1], body: 'A', at: start ? new Date(p.clockMs).toISOString() : null }
    const { asOf, rows, features } = snapshot(p, [oldNote])
    assert.equal(asOf, start || null)
    assert.equal(rows[0].as_of_utc, asOf)
    assert.equal(features.at(-1).properties.time_utc, asOf)
    assert.equal(utc(asOf ?? ''), start.includes('T') ? '2025-08-03 00:00Z' : start || '—')
    if (start) {
      const replay = snapshot({ ...p, steps }, [])
      assert.equal(replay.asOf, oldNote.at)
    }
  }
})

test('Export subset and local import rejects bad CRS, range, closure, empty data', () => {
  const p = { steps, step: 0, clockMs: 0, entry: { id: 'case', name: 'case', lon: 1, lat: 1, source: 'source' } }
  const { features, rows } = snapshot(p, [])
  assert.equal(rows.length, 1)
  assert.equal(features.length, 2)
  assert.equal(features[1].geometry.coordinates[0].length, 2)
  assert.equal(snapshot({ ...p, step: -1 }, []).features.length, 1)
  const parse = (obj) => importAreas('test', JSON.stringify(obj))
  assert.deepEqual(parse(features[1]).box, [0, 0, 2, 2])
  for (const invalid of [
    { ...features[1], crs: 'EPSG:3857' },
    { type: 'FeatureCollection', features: [] },
    ...[
      [...square.slice(1)],
      [[181, 0], ...square.slice(1), [181, 0]],
      [
        [0, 0],
        [1, 1],
        [2, 2],
        [0, 0],
      ],
    ].map((r) => ({ type: 'Polygon', coordinates: [r] })),
  ])
    assert.throws(() => parse(invalid))
})

test('The known delivery set governs profiles and exported observations, including non-consecutive captures', () => {
  const series = Array.from({length:8},(_,i)=>({...steps[0],rings:i===2||i===7?[square]:[],time:new Date(i*1000).toISOString()}))
  const p={entry:{id:'cut',source:'file',lon:1,lat:1},steps:series,knownSteps:[0,1,7],step:7,clockMs:8000}
  assert.deepEqual(snapshot(p,[]).rows.map(r=>r.step),[1,2,8])
  assert.equal(observation([.1,.1],series,7,8000,new Set(p.knownSteps)).index,7)
})
test('A profile across the dateline stays near 180° and matches the WGS84 survey distance',()=>{
  const path=trace([[179.995,0],[-179.995,0]],25)
  assert.ok(path.every(s=>Math.abs(s.point[0])>179.99))
  assert.ok(Math.abs(path.at(-1).metres-1113.19490793)<.001)
})
