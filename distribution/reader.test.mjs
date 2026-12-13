import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import reader, { byteRange } from './reader.mjs'

test('The public reader accepts the atlas, thermal observations, direct lookups and climate series', () => {
  const source = path => readFileSync(new URL(path, import.meta.url), 'utf8')
  const editions = JSON.parse(source('./wrangler.jsonc')).vars.EDITIONS.split(',')
  const atlas = new URL(JSON.parse(source('../infra/data-base.json')).base).pathname.split('/').filter(Boolean).at(-1)
  const passes = source('../frontend/src/atlas/passes.ts').match(/export const PASS_EDITION\s*=\s*['"]([a-f0-9]{64})['"]/u)?.[1]
  const lookup = JSON.parse(source('../frontend/src/atlas/effisLookup.json'))
  assert.equal(lookup.parent, atlas)
  assert.equal(lookup.hashes.length, 128)
  for (const hash of lookup.hashes) assert.match(hash, /^[a-f0-9]{64}$/)
  const globfire = JSON.parse(source('../frontend/src/atlas/globfireLookup.json'))
  assert.equal(globfire.parent, atlas)
  assert.equal(globfire.groups, 512)
  assert.deepEqual(Object.keys(globfire.roots).map(Number), Array.from({length:24}, (_, i) => i + 2002))
  for (const hash of Object.values(globfire.roots)) assert.match(hash, /^[a-f0-9]{64}$/)
  const seasonal = JSON.parse(source('../frontend/src/modules/dossier/seasonal.json'))
  assert.equal(seasonal.parent, atlas)
  assert.match(seasonal.root, /^[a-f0-9]{64}$/)
  for (const version of [atlas, passes, lookup.edition, globfire.edition, seasonal.edition]) {
    assert.match(version, /^[a-f0-9]{64}$/u)
    assert.ok(editions.includes(version), `Missing public data edition ${version} in wrangler.jsonc`)
  }
})

test('Ranges do not expose adjacent assets', () => {
  assert.deepEqual(byteRange('bytes=2-', 4), [2,3])
  assert.deepEqual(byteRange('bytes=0-4', 4), [0,3])
  assert.deepEqual(byteRange('bytes=-20', 4), [0,3])
  for (const v of ['bytes=4-', 'bytes=-0', 'bytes=-', 'bytes=2-0', 'bytes=1-1,3-3', 'bytes=none']) {
    assert.equal(byteRange(v, 4), null)
  }
})

test('Conditional and partial reads of a video within a larger pack', async () => {
  const version = 'a'.repeat(64)
  const env = { EDITIONS: version, DATA: {
    async get(path, opts) {
      if (path.startsWith('editions/')) return Response.json({ 'incidents/a.mp4': ['p', 3, 5, 's'] })
      assert.equal(path, 'packs/p')
      const {offset, length} = opts.range
      return { body: 'xxxabcdeyyy'.slice(offset,offset+length), range: opts.range }
    },
  }}
  const call = (headers, method = 'GET', path = 'incidents/a.mp4') =>
    reader.fetch(new Request('https://test.invalid/' + version + '/' + path, {headers, method}), env, {})
  const answer = await call({Range: 'bytes=1-2'})
  assert.equal(await answer.text(), 'bc')
  assert.equal(answer.status, 206)
  assert.equal(answer.headers.get('Content-Range'), 'bytes 1-2/5')
  assert.equal((await call({}, 'HEAD')).headers.get('Content-Length'), '5')
  assert.equal((await call({}, 'OPTIONS')).status, 204)
  assert.equal((await call({}, 'POST')).status, 405)
  assert.equal((await call({'If-Match':'"old"'})).status, 412)
  assert.equal((await call({'If-None-Match':'"s"'})).status, 304)
  assert.equal((await call({Range: 'bytes=5-'})).status, 416)
  assert.equal(await (await call({Range: 'bytes=-2'})).text(), 'de')
  assert.equal(await (await call({Range: 'bytes=1-2','If-Range':'"old"'})).text(), 'abcde')
  assert.equal((await call({}, 'GET', 'packs/p')).status, 404)
})
