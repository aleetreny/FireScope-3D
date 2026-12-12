import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cellRings } from './cellRings.ts'
import { inside } from './geo.ts'

test('exact footprint at every cell centre for every 3×3 mask, including islands, holes and the date line', () => {
  for (let mask = 0; mask < 512; mask++) {
    const shown = i => Boolean(mask & (1 << i))
    const rings = cellRings(3, 3, [179, 0, 182, 3], shown)
    for (let i = 0; i < 9; i++)
      assert.equal(inside([179.5 + i % 3, 2.5 - Math.floor(i / 3)], rings), shown(i))
    for (const ring of rings) assert.deepEqual(ring.at(-1), ring[0])
  }
})

test('changing the cursor includes only the known cells and suppresses undated cells', () => {
  const steps = [0, -2, 1, -1, 4]
  const rings = k => cellRings(5, 1, [0, 0, 5, 1], i => steps[i] >= 0 && steps[i] <= k)
  assert.equal(rings(-1).length, 0)
  assert.equal(rings(0).length, 1)
  assert.equal(rings(2).length, 2)
  assert.equal(rings(4).length, 3)
})
