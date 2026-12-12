// Node 24+. Check the actual map's parity reconstruction against EVERY explicit polygon.
// With --emit, stream its GeoJSON to the GEOS/equal-area audit in pipeline.expanded.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { correctionGroups } from '../src/atlas/expanded/correctionIndex.ts'
import { decodeRings } from '../src/atlas/expanded/decode.ts'
import { inside, polygons } from '../src/atlas/map/geo.ts'

// A perimeter can touch the wall of a concavity without being a hole.
// Conversely a genuine hole can start on the outer boundary. Check both
// the short-ring and indexed ray tests, including an island inside a hole.
const shell = [[0,0],[9,0],[9,9],[4,9],[4,4],[0,4],[0,0]]
const separate = [[4,4],[2,5],[3,7],[4,4]]
const hole = [[9,4],[5,2],[5,6],[9,4]]
const island = [[5,4],[6,3],[6,5],[5,4]]
const dense = shell.slice(1).flatMap(([x,y],i) => {
  const [a,b] = shell[i]
  return Array.from({length:8}, (_,j) => [a+(x-a)*j/8,b+(y-b)*j/8])
})
for (const ring of [shell, [...dense, shell[0]]]) {
  assert.deepEqual(polygons([ring, separate, hole, island]), [[ring, hole], [separate], [island]])
  assert.deepEqual(polygons([hole, separate, ring]), [[separate], [ring, hole]])
}

const dir = resolve(import.meta.dirname, '../public/corrections')
const seen = new Set()
// These pins are inside the source geometry but the Float32 map index rounds
// them across the boundary. Test the six-decimal coordinates used in the case.
const boundaryPins = new Map([
  ['au-v4-25061', [152.528067, -29.736414]],
  ['EMSR929_AOI01_DEL_MONIT02_v1', [20.77546, 40.037247]],
])
const emit = process.argv.includes('--emit')
let bytes = 0
assert.deepEqual(readdirSync(dir).sort(), correctionGroups.map(([key]) => key + '.json.gz').sort())
for (const [key, prefix, suffixes] of correctionGroups) {
  const data = readFileSync(resolve(dir, key + '.json.gz'))
  bytes += data.length
  assert.equal(createHash('sha256').update(data).digest('hex').slice(0, 16), key)
  const group = JSON.parse(gunzipSync(data))
  const ids = suffixes.split(' ').map(s => prefix + s)
  assert.deepEqual(ids, Object.keys(group))
  for (const id of ids) {
    assert.ok(!seen.has(id), id)
    seen.add(id)
    const [scale, raw] = group[id]
    const rings = decodeRings(raw.flat(), scale)
    if (boundaryPins.has(id)) {
      assert.ok(inside(boundaryPins.get(id), rings), id)
      boundaryPins.delete(id)
    }
    const drawn = polygons(rings)
    assert.equal(drawn.length, raw.length, id)
    let offset = 0
    raw.forEach((rs, i) => {
      assert.equal(drawn[i].length, rs.length, id)
      rs.forEach((_, j) => assert.equal(drawn[i][j], rings[offset++], id))
    })
    if (emit) process.stdout.write(JSON.stringify([id, { type: 'MultiPolygon', coordinates: drawn }]) + '\n')
  }
}
assert.equal(boundaryPins.size, 0)
const indexBytes = statSync(resolve(import.meta.dirname, '../src/atlas/expanded/correctionIndex.ts')).size
assert.ok(bytes + indexBytes < 14_000_000)
console.error({ records: seen.size, groups: correctionGroups.length, bytes, indexBytes })
