// Compare the actual site and the immutable resources a browser reads with the
// signed-off local build. This performs only small GETs plus HEAD and OPTIONS.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { closeSync, openSync, readFileSync, readdirSync, readSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'

const [, , dir, url] = process.argv
assert(dir && url, 'node infra/verify-pages.mjs <pages-directory> <origin>')
const site = new URL(url).origin
const root = resolve(import.meta.dirname, '..')
const stage = resolve(process.env.ATLAS_DATA || root + '/data/cache/staged')
const read = (p) => readFileSync(resolve(dir, p))
const json = (b) => JSON.parse(b.toString())
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const pin = json(read('data-base.json'))
assert.deepEqual(pin, json(readFileSync(resolve(root, 'infra/data-base.json'))))
const files = readdirSync(dir, { recursive: true }).filter((name) => statSync(resolve(dir, name)).isFile())
let size = 0,
  largest = 0
for (const name of files) {
  assert(!name.includes('..') && !name.startsWith('.'), name)
  const n = statSync(resolve(dir, name)).size
  size += n
  largest = Math.max(largest, n)
}
assert(size < 50000000 && largest <= 25 * 1024 * 1024)
console.log(JSON.stringify({ site, files: files.length, size, largest, client: sha(read('index.html')), edition: pin.base }))

async function request(u, { method = 'GET', headers = {}, status = 200 } = {}) {
  const data = u.origin !== site
  const r = await fetch(u, {
    method,
    headers: { ...(data ? { Origin: site } : {}), ...headers },
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  assert.equal(r.status, status, u.pathname)
  if (data) {
    assert(['*', site].includes(r.headers.get('access-control-allow-origin')), u.pathname + ' CORS')
    if (method !== 'OPTIONS') {
      assert(r.headers.has('etag'), u.pathname + ' ETag')
      assert(!r.headers.has('content-encoding'), u.pathname + ' binary identity')
    }
  }
  return r
}

// Older releases remain verifiable for rollback. If a social card is
// advertised, the crawlers must get the actual image on both entry pages.
const card = 'assets/fireline-atlas.jpg'
const entryPages = ['index.html', 'methods.html'].map(path => read(path).toString())
const hasCard = files.includes(card) || entryPages.some(html => html.includes('og:image'))
if (hasCard) {
  assert(files.includes(card))
  for (const html of entryPages) {
    for (const meta of ['property="og:image"', 'name="twitter:image"']) {
      assert(html.includes(meta + ' content="https://fireline-atlas.pages.dev/' + card + '"'), meta)
    }
    assert(html.includes('name="twitter:card" content="summary_large_image"'))
  }
}
const resources = [
  'index.html',
  'data-base.json',
  'methods.html',
  'sw.js',
  ...(hasCard ? [card] : []),
  ...Array.from(
    read('index.html')
      .toString()
      .matchAll(/"\.\/(assets\/[^"]+)"/g),
    (m) => m[1],
  ),
  files.find((n) => n.startsWith('corrections/') && n.endsWith('.json.gz')),
  files.find((n) => /^evidence\/2025-.*\.bin$/.test(n)),
]
for (const name of resources) {
  assert(name, 'Unresolved resource')
  const u = new URL(name === 'index.html' ? '/' : name === 'methods.html' ? '/methods' : name, site)
  const r = await request(u)
  if (name === card) assert.match(r.headers.get('content-type') ?? '', /^image\/jpeg\b/i)
  const bytes = Buffer.from(await r.arrayBuffer())
  assert.equal(sha(bytes), sha(read(name)), name)
  console.log(name, bytes.length, r.headers.get('cache-control'), r.headers.get('etag'))
}
const manifest = Buffer.from(await (await request(new URL('atlas/open/manifest.json.gz', pin.base))).arrayBuffer())
assert.equal(sha(manifest), pin.manifestSha256)
console.log('Manifest', sha(manifest))
const probe = new URL('atlas/v2/dossier/records.bin', pin.base)
const pre = await request(probe, {
  method: 'OPTIONS',
  headers: { 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'range, if-match' },
  status: 204,
})
assert.match(pre.headers.get('access-control-allow-methods'), /GET/i)
for (const token of ['range', 'if-match']) assert(pre.headers.get('access-control-allow-headers').toLowerCase().includes(token))
const head = await request(probe, { method: 'HEAD' })
assert.equal(+head.headers.get('content-length'), statSync(resolve(stage, probe.pathname.split('/').slice(2).join('/'))).size)
assert.equal(head.headers.get('accept-ranges'), 'bytes')

async function fragment(path, start = 128, length = 128) {
  const file = resolve(stage, path)
  const end = start + length - 1
  const r = await request(new URL(path, pin.base), {
    headers: { Range: 'bytes=' + start + '-' + end, ...(path.endsWith('records.bin') ? { 'If-Match': head.headers.get('etag') } : {}) },
    status: 206,
  })
  assert.equal(r.headers.get('content-range'), 'bytes ' + start + '-' + end + '/' + statSync(file).size)
  for (const h of ['content-range', 'accept-ranges', 'content-length', 'etag'])
    assert(r.headers.get('access-control-expose-headers').toLowerCase().includes(h), h)
  const part = Buffer.from(await r.arrayBuffer())
  const bytes = Buffer.alloc(length)
  const fd = openSync(file, 'r')
  try {
    assert.equal(readSync(fd, bytes, 0, length, start), length)
  } finally {
    closeSync(fd)
  }
  assert.equal(sha(part), sha(bytes), path)
  console.log(path, r.status, r.headers.get('content-range'), sha(part))
  return part
}
for (const [group, id, slot] of [
  ['records', 'effis-14935', sha('effis-14935').slice(0, 3)],
  ['2025', '21391187', Math.floor(21391187 / 256)],
]) {
  const file = 'atlas/v2/dossier/' + group
  const idx = Buffer.from(await (await request(new URL(file + '.json.gz', pin.base))).arrayBuffer())
  assert.equal(sha(idx), sha(readFileSync(resolve(stage, file + '.json.gz'))))
  const [start, length, hash] = json(gunzipSync(idx))[slot]
  const block = await fragment(file + '.bin', start, length)
  assert.equal(sha(block), hash)
  assert.equal(Object.keys(json(gunzipSync(block))[id].sections).length, 14)
}
for (const path of [
  'atlas/v2/relief/tiles.bin',
  'atlas/open/cases.parquet',
  'atlas/open/cases.pmtiles',
  'atlas/open/larouco.tif',
  'incidents/pinhao-2019-03-01/media/drone_replay_01.mp4',
  'models/burned-lraspp-mnv3.onnx',
])
  await fragment(path)
const atlas = (name) => readFileSync(resolve(root, 'frontend/src/atlas', name))
const derived = async (edition, name) => {
  const data = Buffer.from(await (await request(new URL('../' + edition + '/atlas/' + name, pin.base))).arrayBuffer())
  console.log(name, data.length, sha(data))
  return data
}
const effis = json(atlas('effisLookup.json')),
  glob = json(atlas('globfireLookup.json'))
for (const spec of [effis, glob]) assert(pin.base.endsWith('/' + spec.parent + '/'))
const slot = 14935 % effis.hashes.length
const lookup = gunzipSync(await derived(effis.edition, 'effis-lookup/' + slot + '.json.gz'))
assert.equal(sha(lookup), effis.hashes[slot])
assert(json(lookup).some(([e]) => e[0] === '14935'))
const name = 'globfire-lookup/2025/' + (21391187 % glob.groups) + '.bin'
assert.equal(
  sha(await derived(glob.edition, name)),
  sha(readFileSync(resolve(process.env.GLOBFIRE_MIRROR || root + '/data/cache/globfire-fast/test', 'atlas', name))),
)
const pass = /PASS_EDITION = '(\w+)'/.exec(atlas('passes.ts').toString())[1]
const obs = json(gunzipSync(await derived(pass, 'passes/' + (14935 % 128) + '.json.gz')))['14935']
assert.equal(obs.length, 4)
assert.equal(obs.filter((row) => row[5] & 1).length, 3)
console.log(site, 'PASS')
