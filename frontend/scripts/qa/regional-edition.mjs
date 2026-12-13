import { readFileSync as read } from 'node:fs'
import { gunzipSync as gz } from 'node:zlib'
import assert from 'node:assert/strict'
import { correctionGroups, correctionEdition } from '../../src/atlas/expanded/correctionIndex.ts'
import { recordTupleToEntry } from '../../src/atlas/expanded/decode.ts'
import { polygons, anchor } from '../../src/atlas/map/geo.ts'
import { once } from 'node:events'
import { staged, dist } from './mirror.mjs'
import { createHash } from 'node:crypto'
const root = staged + '/atlas/v2/expanded/'
const hash = (bytes) => createHash('sha256').update(bytes).digest()
const manifest = JSON.parse(read(root + 'index.json'))
assert.equal(manifest.generatedAt, correctionEdition)
const fixes = new Map()
for (const [key, prefix, list] of correctionGroups) {
  const bytes = read(dist + '/corrections/' + key + '.json.gz')
  assert.equal(hash(bytes).toString('hex').slice(0, 16), key)
  const d = JSON.parse(gz(bytes))
  for (const suffix of list.split(' ')) {
    const id = prefix + suffix
    assert(d[id] && !fixes.has(id))
    fixes.set(id, d[id])
  }
}
for (let i = 0; i < manifest.recordShards; i++) {
  const records = JSON.parse(gz(read(root + 'records/' + i.toString(16).padStart(3, '0') + '.json.gz')))
  let text = ''
  for (const [id, v] of Object.entries(records)) {
    assert.equal((hash(id).readUInt16BE() >> 7) % manifest.recordShards, i, id)
    const fix = fixes.get(id)
    const restored = !!fix && !v[14]?.length
    if (fix) {
      v[14] = fix[1].flat()
      v[15] = fix[0]
      fixes.delete(id)
    }
    const e = recordTupleToEntry(id, v, manifest)
    const g = e.rings ? { type: 'MultiPolygon', coordinates: polygons(e.rings) } : null
    assert(!e.end || !e.start || e.end >= e.start, id)
    assert(!e.end || e.end <= manifest.generatedAt, id)
    assert(e.start !== '1899-12-30' && e.end !== '1899-12-30', id)
    const mark = g ? anchor(e.rings, [e.lon, e.lat]) : null
    text += JSON.stringify([id, e.sourceId, e.lon, e.lat, !!fix, restored, mark]) + '\t' + JSON.stringify(g) + '\n'
  }
  if (!process.stdout.write(text)) await once(process.stdout, 'drain')
}
assert.equal(fixes.size, 0)
