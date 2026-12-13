// Materialize a one-request, read-only index of the original annual GlobFire assets.
// Only the decoded contents enter the client pin. gzip output varies across systems.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'

const root = resolve(import.meta.dirname, '..')
const cache = resolve(root, 'data/cache/globfire-fast')
const check = process.argv.includes('--check')
const tree = resolve(cache, check ? 'test' : 'tree')
// In offline verification, reproduce every block in memory but only retain the
// requested worker fixtures. Never stage the entire second archive on CI.
const keep = check && process.env.GLOBFIRE_FIXTURES
  ? new Set(JSON.parse(process.env.GLOBFIRE_FIXTURES)) : null
const groups = 512
const sha = data => createHash('sha256').update(data).digest()
const json = path => JSON.parse(readFileSync(resolve(root, path)))
const parent = new URL(json('infra/data-base.json').base).pathname.split('/').at(-2)
const manifest = check ? null : readFileSync(resolve(root, 'data/cache/distribution', parent + '.json'))
if (manifest) assert.equal(sha(manifest).toString('hex'), parent)
const index = manifest && JSON.parse(manifest)
function read(file) {
  const data = readFileSync(resolve(root, 'frontend/public/atlas', file))
  if (index) assert.equal(sha(data).toString('hex'), index['atlas/' + file][3], file)
  return data.readUInt16BE(0) === 0x1f8b ? gunzipSync(data) : data
}
const world = JSON.parse(read('global-atlas/index.json'))
const codes = JSON.parse(read('geography/countries.json'))
const pin = { parent, groups, codes, url: world.url, roots: {}, ranges: {} }
// The year intervals overlap slightly. Year-free lookup is safe only while the
// ID itself is unique across the complete edition, not just within a year.
const used = new Uint8Array(1 << 25)

function offsets(data, magic, n) {
  assert.equal(data.toString('ascii', 0, 4), magic)
  assert.equal(data.readUInt32LE(4), n)
  const starts = new Uint32Array(n + 1)
  let pos = 8
  function next() {
    let value = 0, step = 1
    do {
      if (pos >= data.length || step > 2 ** 28) throw Error('Invalid varint')
      value += (data[pos] & 127) * step
      step *= 128
    } while (data[pos++] & 128)
    return value
  }
  if (magic === 'FLA1') {
    for (let i = 0; i < n; i++) {
      starts[i] = pos
      const count = next()
      if (!count) {
        const size = next()
        pos += size // raw WKB exception
      }
      for (let j = 0; j < count; j++) {
        next()
        next()
        const h = next()
        pos += Math.ceil((h - (h % 2) + 4) / 4)
      }
    }
    starts[n] = pos
  } else {
    for (let i = 0; i < n; i++) {
      const size = magic === 'FLC1' ? next() : data[pos++] * 10
      starts[i + 1] = starts[i] + size
    }
    for (let i = 0; i <= n; i++) starts[i] += pos
  }
  assert.equal(starts[n], data.length)
  return starts
}

// Each response carries its own sibling hashes, allowing one root per year in Pages.
function proofs(blocks) {
  let level = blocks.map(sha)
  const paths = blocks.map(() => [])
  for (let step = 1; level.length > 1; step *= 2) {
    paths.forEach((proof, b) => proof.push(level[Math.floor(b / step) ^ 1]))
    const parents = []
    for (let i = 0; i < level.length; i += 2) parents.push(sha(Buffer.concat([level[i], level[i + 1]])))
    level = parents
  }
  return { paths, root: level[0].toString('hex') }
}

const sizes = []
let records = 0, cells = 0, exceptions = 0, signals = 0
function buildYear({ year, count: n }) {
  const dir = resolve(tree, 'atlas/globfire-lookup', String(year))
  mkdirSync(dir, { recursive: true })
  const { grid, events } = JSON.parse(read('global-atlas/' + year + '.json'))
  const outlines = new Map(events.map(e => [Number(e.id), e.rings]))
  const file = kind => read(kind + '/' + year + '.bin')
  const points = file('points'), countries = file('countries'), qa = file('event-quality')
  assert.equal(points.length, n * 16)
  assert.equal(countries.length, n)
  assert.equal(qa.toString('ascii', 0, 4), 'FEQ1')
  assert.equal(qa.readUInt32LE(4), n)
  assert.equal(qa.length, 8 + 7 * n)
  const streams = [file('shapes'), file('days'), file('signals')]
  const starts = streams.map((data, j) => offsets(data, ['FLA1', 'FLC1', 'FLH1'][j], n))
  const buckets = Array.from({ length: groups }, () => [])
  const metadata = Buffer.alloc(28 * n)
  let min = Infinity, max = -Infinity
  let k = 0
  for (const [x, y, count] of grid) {
    for (let j = 0; j < count; j++, k++) {
      const id = points.readUInt32LE(k * 16)
      if (!id || id >= used.length || used[id]) throw Error('Bad ID ' + year + '/' + id)
      used[id] = 1
      min = Math.min(min, id)
      max = Math.max(max, id)
      buckets[id % groups].push(k)
      const m = k * 28
      points.copy(metadata, m, k * 16, k * 16 + 12)
      // Match the Float32 arrays in the spatial register, including rounding.
      metadata.writeFloatLE(x - 0.5 + points.readUInt16LE(k * 16 + 12) / 65535, m + 12)
      metadata.writeFloatLE(y - 0.5 + points.readUInt16LE(k * 16 + 14) / 65535, m + 16)
      metadata[m + 20] = countries[k]
      for (let c = 0; c < 3; c++) metadata[m + 21 + c] = qa[8 + n * c + k]
      for (const c of [3, 5]) metadata.writeUInt16LE(qa.readUInt16LE(8 + c * n + 2 * k), m + 21 + c)
    }
  }
  assert.equal(k, n)
  pin.ranges[year] = [min, max]
  const blocks = buckets.map(bucket => {
    const seams = {}
    let size = 12 + 40 * bucket.length
    for (const i of bucket) {
      for (const at of starts) size += at[i + 1] - at[i]
      if (streams[0][starts[0][i]] === 0) {
        const id = points.readUInt32LE(16 * i)
        assert.ok(outlines.get(id)?.length, 'Missing seam outline ' + id)
        seams[id] = outlines.get(id)
        exceptions++
      }
    }
    const tail = Buffer.from(JSON.stringify(seams))
    const block = Buffer.alloc(size + tail.length)
    block.write('FGL1')
    block.writeUInt32LE(bucket.length, 4)
    let cursor = 12 + 40 * bucket.length
    for (let j = 0; j < bucket.length; j++) {
      const i = bucket[j], m = 8 + 40 * j
      metadata.copy(block, m, 28 * i, 28 * (i + 1))
      for (let t = 0; t < 3; t++) {
        block.writeUInt32LE(cursor, m + 28 + 4 * t)
        cursor += streams[t].copy(block, cursor, starts[t][i], starts[t][i + 1])
      }
    }
    assert.equal(cursor, size)
    block.writeUInt32LE(cursor, 8 + 40 * bucket.length)
    tail.copy(block, cursor)
    return block
  })
  const proof = proofs(blocks)
  pin.roots[year] = proof.root
  const seen = new Uint8Array(n)
  for (const [b, block] of blocks.entries()) {
    const path = resolve(dir, b + '.bin')
    const encoded = gzipSync(Buffer.concat([block, ...proof.paths[b]]), { level: 5 })
    const persist = !keep || keep.has(year + '/' + b)
    if (persist) writeFileSync(path, encoded)
    sizes.push(encoded.length)
    // Read the actual published layout back, checking every stream, including empty days.
    const decoded = gunzipSync(persist ? readFileSync(path) : encoded)
    const end = decoded.length - 32 * proof.paths[b].length
    assert.ok(decoded.subarray(0, end).equals(block))
    const count = decoded.readUInt32LE(4)
    for (let j = 0; j < count; j++) {
      const i = buckets[b][j], m = 8 + j * 40
      if (seen[i]++ || decoded.readUInt32LE(m) % groups !== b ||
          decoded.compare(metadata, i * 28, i * 28 + 28, m, m + 28)) throw Error('Bad point or QA')
      for (let t = 0; t < 3; t++) {
        const start = decoded.readUInt32LE(m + 28 + 4 * t)
        const stop = decoded.readUInt32LE(t < 2 ? m + 32 + 4 * t : j + 1 < count ? m + 68 : m + 40)
        if (decoded.compare(streams[t], starts[t][i], starts[t][i + 1], start, stop)) throw Error('Stream differs')
        if (t === 1) cells += stop - start
        if (t === 2) signals += (stop - start) / 10
      }
      records++
    }
  }
  assert.ok(seen.every(v => v === 1))
  if (!check) assert.equal(readdirSync(dir).length, groups)
  console.log(year, n, 'records checked')
}

for (const year of world.years) buildYear(year)
const ranges = Object.values(pin.ranges)
for (const [id] of ranges) assert.ok(ranges.filter(([lo, hi]) => lo <= id && id <= hi).length <= 2)
assert.deepEqual([records, cells, exceptions], [12567011, 424565217, 13])
sizes.sort((a, b) => a - b)
console.log({ records, cells, exceptions, signals, blocks: sizes.length,
  median: sizes[sizes.length / 2], p95: sizes[Math.floor(sizes.length * 0.95)], max: sizes.at(-1) })
if (check) {
  const { edition, ...client } = json('frontend/src/atlas/globfireLookup.json')
  assert.match(edition, /^[0-9a-f]{64}$/)
  assert.deepEqual(pin, client)
} else {
  const files = readdirSync(tree, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
  assert.equal(files.length, sizes.length)
  const packed = execFileSync('python3', ['distribution/edition.py', 'pack', tree], { cwd: root, encoding: 'utf8' })
  console.log(packed)
  pin.edition = packed.split(' ')[0]
  writeFileSync(resolve(cache, 'globfireLookup.json'), JSON.stringify(pin, null, 2) + '\n')
}
