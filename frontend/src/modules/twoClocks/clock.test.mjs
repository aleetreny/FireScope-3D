import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { timeline, stamp, paint, isoInstant, parseInstant } from './clock.ts'

const data = JSON.parse(readFileSync(process.env.FIRELINE_DIST
  ? process.env.FIRELINE_DIST + '/atlas/v2/two-clocks/index.json'
  : new URL('../../../../data/cache/v2/two-clocks/index.json', import.meta.url)))
test('all 480 deliveries, including every first map and every cutoff immediately before it', () => {
  let first = 0,
    comparisons = 0
  assert.equal(data.areas.length, 152)
  for (const a of data.areas)
    for (const p of a.products) {
      const at = stamp(p, 'delivery')
      const us = BigInt(Date.parse(p.delivered)) * 1000n + BigInt((p.delivered.split('.')[1] ?? '').replace('Z','').padEnd(6,'0').slice(3,6))
      assert.equal(BigInt(Math.round(at * 1000)), us)
      assert.equal(parseInstant(isoInstant(at)), at)
      assert.ok(!timeline(a, 'delivery', Number(us - 1n) / 1000).seen.includes(p))
      const delivered = timeline(a, 'delivery', at)
      assert.equal(delivered.current.product, p.product)
      assert.equal(delivered.prior?.product ?? null, p.previous)
      assert.ok(stamp(p, 'capture') <= at)
      const earlier = timeline(a, 'delivery', at - 1)
      assert.ok(!earlier.seen.includes(p))
      assert.equal(earlier.current?.product ?? null, p.previous)
      if (!p.previous) {
        first++
        assert.equal(p.changes, null)
        continue
      }
      const c = Object.values(p.changes)
      assert.equal(c.length, 9)
      assert.equal(c[2] + c[5] + c[8], p.burned)
      assert.equal(c[1] + c[2] + c[4] + c[5] + c[7] + c[8], p.analysed)
      comparisons++
    }
  assert.deepEqual([first, comparisons], [152, 328])
})
test('Ourense has more newly observed burned cells than new classifications on common support', () => {
  const a = data.areas.find((x) => x.id === 'EMSR837-AOI01')
  const { current: p } = timeline(a, 'delivery', Date.parse('2025-08-21T23:59Z'))
  assert.deepEqual([p.changes.new_support_burn, p.changes.clear_to_burn, p.changes.burn_to_clear], [14746, 7757, 2494])
})
test('Santa Cristina d’Aro reverses capture and delivery order. Remove unavailable comparison pixels', () => {
  const a = data.areas.find((x) => x.id === 'EMSR888-AOI01')
  const at = Date.parse('2026-07-03T12:00Z')
  assert.equal(timeline(a, 'delivery', at).current, undefined)
  const early = timeline(a, 'capture', at)
  assert.equal(early.current, a.products[1])
  assert.equal(early.prior, undefined)
  const later = timeline(a, 'delivery', Date.parse('2026-07-04T21:00Z'))
  assert.equal(later.prior, a.products[0])
  for (let focus = 0; focus < 9; focus++) {
    const bytes = () => new Uint8ClampedArray(Array.from({ length: 9 }, (_, i) => [30 * i, 30 * i, 30 * i, 255]).flat())
    const image = bytes()
    paint(image, true, focus)
    assert.equal(image.filter((v, i) => i % 4 === 3 && v > 0).length, 1)
    assert.equal(image[focus * 4 + 3], 245)
    const plain = bytes()
    paint(plain, false, null)
    for (let i = 0; i < 9; i++) assert.deepEqual(plain.slice(i * 4, i * 4 + 4), plain.slice((i % 3) * 4, (i % 3) * 4 + 4))
  }
})
test('no premature delivery at microsecond cutoffs', () => {
  const a = data.areas.find((x) => x.id === 'EMSR837-AOI01')
  const ms = Date.parse('2025-08-21T03:38:39.755Z')
  const cut = parseInstant('2025-08-21T03:38:39.755218Z')
  assert.equal(parseInstant('2025-08-21T05:38:39.755218+02:00'),cut)
  assert.ok(parseInstant(isoInstant(cut - 0.00025)) < cut)
  assert.ok(parseInstant('2025-08-21T03:38:39.75521799Z') < cut)
  assert.equal(timeline(a, 'delivery', ms).seen.length, 1)
  assert.equal(timeline(a, 'delivery', ms + 1).seen.length, 2)
})
