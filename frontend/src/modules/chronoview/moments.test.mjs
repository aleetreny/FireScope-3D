// node --test src/modules/chronoview/moments.test.mjs
// ATLAS_DATA accepts the edition root or its atlas folder (default: frontend/public/atlas of this checkout).
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import {
  afterCut, caveats, CLEAR, cutFrom, defaults, deliveries, detectionsAt, drawnAt, KEYS, knownSteps, lastAt, moments, onClock,
  readState, sentinelYears, stepTimes, toQuery, widestGap,
} from './moments.ts'
import { isoInstant, parseInstant } from '../twoClocks/clock.ts'

const root = process.env.ATLAS_DATA ?? new URL('../../../public/atlas/', import.meta.url).pathname
const atlas = existsSync(root + '/atlas/context') ? root + '/atlas' : root
if (process.env.ATLAS_DATA) assert.ok(existsSync(atlas+'/context/ourense-maps.json'), 'Missing pinned Ourense data')
const H = 3_600_000
const exact = JSON.parse(readFileSync(new URL('../../atlas/ourense-delivery.json', import.meta.url)))
const ourense = existsSync(atlas + '/context/ourense-maps.json')
  ? JSON.parse(readFileSync(atlas + '/context/ourense-maps.json')).steps.map(s => ({ ...s, delivered: exact[s.source] ?? s.delivered }))
  : null

test('capture clock: a side knows the maps observed by its instant, newest last', () => {
  const times = [10, 20, 20, 40]
  assert.deepEqual(knownSteps(times, undefined, 'capture', 5), { shown: [], front: -1 })
  assert.deepEqual(knownSteps(times, undefined, 'capture', 20), { shown: [0, 1, 2], front: 2 })
  assert.deepEqual(knownSteps(times, undefined, 'capture', 39.999), { shown: [0, 1, 2], front: 2 })
  assert.deepEqual(knownSteps(times, undefined, 'capture', 40), { shown: [0, 1, 2, 3], front: 3 })
})

test('delivery clock: out-of-order deliveries and ties follow delivery, then source order', () => {
  const times = [10, 20, 30, 40], delivered = [15, 60, 50, 50]
  assert.deepEqual(knownSteps(times, delivered, 'delivery', 49), { shown: [0], front: 0 })
  assert.deepEqual(knownSteps(times, delivered, 'delivery', 50), { shown: [0, 2, 3], front: 3 })
  assert.deepEqual(knownSteps(times, delivered, 'delivery', 60), { shown: [0, 1, 2, 3], front: 1 })
})

test('Ourense: every delivery to the microsecond, and nothing delivered later is known', { skip: !ourense && 'no atlas data' }, () => {
  const times = stepTimes(ourense), delivered = deliveries(ourense)
  assert.equal(delivered.length, 10)
  let outOfOrder = 0
  for (const [i, d] of delivered.entries()) {
    const at = parseInstant(isoInstant(d))
    assert.equal(at, d)
    const now = knownSteps(times, delivered, 'delivery', d)
    assert.ok(now.shown.includes(i))
    for (const j of now.shown) assert.ok(delivered[j] <= d)
    for (let j = 0; j < 10; j++) if (delivered[j] > d) assert.ok(!now.shown.includes(j))
    const before = knownSteps(times, delivered, 'delivery', d - 0.001)
    assert.ok(!before.shown.includes(i), 'one microsecond earlier the map was not yet delivered')
    if (now.front !== Math.max(...now.shown)) outOfOrder++
  }
  // MONIT07 (observed 26 Aug) arrived before MONIT03 and MONIT04 (observed 22 and 23 Aug).
  assert.ok(outOfOrder > 0)
  const capture = knownSteps(times, delivered, 'capture', times[7])
  assert.deepEqual(capture.shown, [0, 1, 2, 3, 4, 5, 6, 7])
  const published = knownSteps(times, delivered, 'delivery', times[7])
  assert.deepEqual(published.shown, [0, 1, 2], 'by publication, at 26 Aug 11:21 only three maps were public')
  assert.equal(published.front, 2)
})

test('the replay cut: only a pinned instant is a cut, and it applies on its own axis', () => {
  assert.equal(cutFrom(new URLSearchParams('case=x'), 100), null)
  assert.deepEqual(cutFrom(new URLSearchParams('case=x&time=2025-08-20T00:00:00Z'), 100), { at: 100, axis: 'capture' })
  assert.deepEqual(cutFrom(new URLSearchParams('case=x&step=3&clock=delivery'), 100), { at: 100, axis: 'delivery' })
  const m = { id: 's2', kind: 'map', at: 50, known: 150, step: 1 }
  assert.equal(afterCut(m, { at: 100, axis: 'capture' }), false)
  assert.equal(afterCut(m, { at: 100, axis: 'delivery' }), true, 'observed before the cut but published after it')
  assert.equal(drawnAt({ ...m, at: 400 }, { at: 100, axis: 'capture' }, false), 100)
  assert.equal(drawnAt({ ...m, at: 400 }, { at: 100, axis: 'capture' }, true), 400)
})

const base = { entry: { id: 'x', start: '2022-08-06T09:00Z', end: '2022-08-10T23:00Z', collection: 'europe' }, prepared: [], sentinel: true, now: Date.parse('2026-12-14T00:00:00Z') }
test('moments: maps on either clock, prepared scenes and Sentinel-2 dates that can be searched', () => {
  const steps = [{ time: '2022-08-06T10:00Z', delivered: '2022-08-07T10:00Z' }, { time: '2022-08-08T10:00Z', delivered: '2022-08-08T12:00Z' }]
  const prepared = [{ origin: 'lab', side: 'before', date: '2022-08-01', url: 'u', box: [0, 0, 1, 1] }, { origin: 'lab', side: 'after', date: '2022-08-20', url: 'v', box: [0, 0, 1, 1] }]
  const cap = moments({ ...base, steps, prepared }, 'capture')
  const del = moments({ ...base, steps, prepared }, 'delivery')
  assert.deepEqual(cap.filter(m => m.kind === 'map').map(m => m.id), ['s1', 's2'])
  assert.deepEqual(del.filter(m => m.kind === 'map').map(m => [m.id, m.at]), [['p1', Date.parse('2022-08-07T10:00Z')], ['p2', Date.parse('2022-08-08T12:00Z')]])
  assert.deepEqual(cap.filter(m => m.kind === 'scene').map(m => m.id), ['lab-b', 'lab-a', 's2-b', 's2-a', 's2-2019', 's2-2020', 's2-2021', 's2-2023', 's2-2024', 's2-2025', 's2-2026'])
  // Sentinel-2 L2A starts in 2016; no year after today.
  assert.deepEqual(sentinelYears('2017-07-01', Date.parse('2019-01-01')), [2016, 2018, 2019])
  // Before Sentinel-2: no before/after search, but a later year that the catalogue covers.
  assert.deepEqual(moments({ ...base, steps, entry: { ...base.entry, start: '2012-08-06', end: '2012-08-09' } }, 'capture').filter(m => m.origin === 'sentinel').map(m => m.id), ['s2-2016'])
  assert.equal(moments({ ...base, steps, sentinel: false }, 'capture').some(m => m.origin === 'sentinel'), false)
  assert.equal(onClock('s2', 'delivery'), 'p2')
  assert.equal(onClock('lab-a', 'delivery'), 'lab-a')
})

test('defaults: the pair ends at the replay step and never passes the cut', () => {
  const steps = [1, 2, 3, 4].map(d => ({ time: `2022-08-0${5 + d}T10:00Z` }))
  const list = moments({ ...base, steps }, 'capture')
  assert.deepEqual(defaults(list, 2, null, false), ['s2', 's3'])
  assert.deepEqual(defaults(list, 0, null, false), ['s1', 's2'])
  assert.deepEqual(defaults(list, -1, null, false), ['s3', 's4'])
  const cut = { at: Date.parse('2022-08-07T12:00Z'), axis: 'capture' }
  assert.deepEqual(defaults(list, 3, cut, false), ['s1', 's2'])
  assert.deepEqual(defaults(list, 3, cut, true), ['s3', 's4'])
  const single = moments({ ...base, steps: [{ time: '2022-08-10T00:00Z' }], prepared: [{ origin: 'effis', side: 'before', date: '2022-08-01T11:00Z', url: 'a', box: [0, 0, 1, 1] }] }, 'capture')
  assert.deepEqual(defaults(single, 0, null, false), ['efs-b', 's2-a'])
  const old = moments({ ...base, sentinel: false, steps: [{ time: '2012-08-10T00:00Z' }] }, 'capture')
  assert.deepEqual(defaults(old, 0, null, false), ['s1', undefined], 'one outline and no image: no invented second moment')
})

test('URL: every parameter carries the cv prefix, round-trips and is cleared on exit', () => {
  const s = { mode: 'swipe', a: 'p2', b: 's2-2023', x: 37, view: '2d', clock: 'delivery', open: true }
  const q = new URLSearchParams(Object.entries(toQuery(s)).filter(([, v]) => v != null))
  for (const k of q.keys()) assert.ok(k.startsWith('cv'))
  assert.deepEqual(readState(q), s)
  assert.deepEqual(Object.keys(CLEAR).sort(), [...KEYS].sort())
  assert.ok(Object.values(CLEAR).every(v => v === undefined))
  assert.deepEqual(readState(new URLSearchParams('cv=bad&cva=../x&cvb=lab-z&cvx=900')), { x: 100 })
  assert.deepEqual(toQuery({ ...s, mode: 'side', x: 50, view: '3d', clock: 'capture', open: false }), { cv: 'side', cva: 'p2', cvb: 's2-2023', cvx: undefined, cvd: undefined, cvk: undefined, cvf: undefined })
})

test('detections and gaps: nothing later than a side, nothing interpolated', () => {
  const pts = [{ time: '2022-08-06T10:00:00Z' }, { time: '2022-08-06T11:00:00Z' }]
  assert.equal(detectionsAt(pts, Date.parse('2022-08-06T10:59:59Z')).length, 1)
  assert.equal(detectionsAt(pts, Date.parse('2022-08-06T11:00:00Z')).length, 2)
  assert.equal(lastAt([1, 2, 3], 0), -1)
  assert.equal(lastAt([1, 2, 3], 2.5), 1)
  assert.equal(widestGap([0, H, 31 * H, 32 * H], 0, 32 * H), 30)
  assert.equal(widestGap([0, H, 31 * H, 32 * H], 31 * H, 32 * H), 1)
})

test('caveats: season, sensor, masking, resolution, single outline and empty intervals', () => {
  const jan = Date.parse('2022-01-10'), jul = Date.parse('2022-07-10'), jul2 = Date.parse('2023-07-20')
  const scene = (observed, sensor = 'Sentinel-2A', usable = 1, resolutionM = 10) => ({ kind: 'scene', observed, sensor, usable, resolutionM })
  assert.deepEqual(caveats(scene(jan), scene(jul), { maps: 2, unit: 'map' }).sort(), ['reference', 'season'])
  assert.deepEqual(caveats(scene(jul), scene(jul2, 'Landsat 8', 0.9, 30), { maps: 2, unit: 'map' }).sort(), ['masked', 'reference', 'resolution', 'sensor'])
  assert.deepEqual(caveats({ kind: 'map' }, { kind: 'map' }, { maps: 1, unit: 'map' }).sort(), ['reference', 'single'])
  assert.deepEqual(caveats({ kind: 'map' }, undefined, { maps: 1, unit: 'map' }), ['single'])
  assert.deepEqual(caveats({ kind: 'map' }, scene(jul), { maps: 1, unit: 'map' }).sort(), ['mixed', 'reference', 'single'])
  assert.deepEqual(caveats({ kind: 'map' }, { kind: 'map' }, { maps: 900, unit: 'hour', gapHours: 1 }).sort(), ['reference', 'retrospective'])
  assert.deepEqual(caveats({ kind: 'map' }, { kind: 'map' }, { maps: 9, unit: 'day', gapHours: 72 }).sort(), ['bitmap', 'gap', 'reference'])
})

test('a later capture arriving early has the correct neighbour, even with ties', () => {
  const ms = [10, 20, 40, 30, 30].map((at,step)=>({kind:'map',id:'p'+(step+1),step,at,known:at}))
  assert.deepEqual(defaults(ms,3,null,false),['p2','p4'])
  assert.deepEqual(defaults(ms,2,null,false),['p5','p3'])
  assert.equal(afterCut({kind:'scene', at:9, known:9},{at:20,axis:'delivery'}),true)
  assert.equal(afterCut({kind:'scene', at:9, known:9},{at:20,axis:'capture'}),false)
  assert.equal(moments({...base,entry:{...base.entry,start:'2018'},steps:[]},'capture').length,0)
})
