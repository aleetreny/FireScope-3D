// Independent decoder for the packed geographic data. No DOM or browser required.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'

const root = process.argv[2] ?? 'frontend/public/atlas'
const read = (...parts) => readFileSync(join(root, ...parts))
const index = JSON.parse(read('shapes', 'index.json'))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
let count = 0, irregular = 0
assert.equal(index.version, 'FLA1')
assert.equal(index.years.length, 24)
for (const meta of index.years) {
  const key = meta.year + '.bin'
  const rawPoints = read('points', key)
  const points = rawPoints[0] === 0x1f && rawPoints[1] === 0x8b && rawPoints.length !== 16 * meta.count ? gunzipSync(rawPoints) : rawPoints
  const packed = read('shapes', key)
  assert.equal(hash(points), meta.pointsSHA256)
  assert.equal(hash(packed), meta.sha256)
  const data = gunzipSync(packed)
  assert.equal(data.toString('ascii', 0, 4), 'FLA1')
  assert.equal(data.readUInt32LE(4), points.length / 16)
  assert.equal(meta.count, points.length / 16)
  let offset = 8, components = 0, holes = 0, edges = 0, exceptions = 0
  const next = () => {
    let shift = 0, n = 0
    do {
      if (offset >= data.length || shift > 28) throw Error('Invalid packed integer')
      const byte = data[offset++]
      n += (byte & 127) * 2 ** shift
      if (byte < 128) return n
      shift += 7
    } while (true)
  }
  const signed = () => {
    const n = next()
    return (n >>> 1) ^ -(n & 1)
  }
  for (let i = 0; i < meta.count; i++) {
    const rings = next()
    if (rings === 0) {
      const n = next()
      assert.equal(data[offset], 1)
      assert.equal(data.readUInt32LE(offset + 1), 6)
      assert.ok(n >= 9 && offset + n <= data.length)
      if (process.argv.includes('--exceptions')) {
        console.log(meta.year, points.readUInt32LE(16 * i), offset, n)
      }
      offset += n
      exceptions++
      continue
    }
    let x = 0, y = 0
    for (let j = 0; j < rings; j++) {
      x += signed()
      y += signed()
      const header = next()
      if (header & 1) {
        if (j === 0) throw Error('Orphan hole')
        holes++
      } else components++
      const length = (header & ~1) + 4
      let a = x, b = y
      for (let k = 0; k < length; k++) {
        const direction = (data[offset + (k >>> 2)] >>> (2 * (k % 4))) & 3
        if (direction === 0) a++
        if (direction === 1) b++
        if (direction === 2) a--
        if (direction === 3) b--
      }
      if (x !== a || y !== b || Math.abs(x)>43200 || Math.abs(y)>21600) {
        throw Error('Broken ring ' + meta.year + '/' + points.readUInt32LE(16*i))
      }
      offset += Math.ceil(length / 4)
      edges += length
    }
  }
  assert.deepEqual([offset, components, holes, edges, exceptions],
    [data.length, meta.components, meta.holes, meta.edges, meta.wkb])
  count += meta.count
  irregular += exceptions
}
assert.equal(count, 12567011)
assert.equal(irregular, 13)
console.error('Verified', count, 'GlobFire perimeters including', irregular, 'raw WKB exceptions')
