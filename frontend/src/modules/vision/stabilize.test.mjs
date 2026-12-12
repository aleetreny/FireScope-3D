import assert from 'node:assert/strict'
import test from 'node:test'
import { motion, stabilize } from './stabilize.ts'
test('recover translation, decline textureless frames and cuts', () => {
  const w = 64,
    h = 36
  const a = Uint8Array.from({ length: w * h }, (_, i) => Math.sin(i * i * 0.341) * 120 + 122)
  const b = a.map((_, i) => a[i + 2 * w - 3] ?? 0)
  assert.deepEqual(motion(a, b, w, h), { dx: 3, dy: -2 })
  assert.equal(
    motion(
      b.map(() => 0),
      b,
      w,
      h,
    ),
    null,
  )
  assert.equal(
    motion(
      a,
      b.map((_, i) => i % 255),
      w,
      h,
    ),
    null,
  )
})
test('warp first, smooth only in overlap and decay old pixels', () => {
  const curr = new Float32Array([1, 0, 0, 0]),
    last = new Float32Array([0, 1, 0, 0])
  stabilize(curr, last, 4, 1, 1, 0)
  assert.ok(curr[0] === 1 && curr[1] === 0 && Math.abs(curr[2] - 0.35) < 1e-6)
})
