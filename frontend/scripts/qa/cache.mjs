// Run the packaged worker with an observable CacheStorage / network boundary.
// Requests and Responses are real fetch API objects, including the restriction on storing 206.
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import assert from 'node:assert/strict'
import { dist, pin, site } from './mirror.mjs'
const files = new Map(),
  buckets = new Map(),
  calls = [],
  listeners = {}
let offline = false,
  quota = false
const caches = {
  keys: async () => [...buckets.keys()],
  delete: async (k) => buckets.delete(k),
  async open(k) {
    if (!buckets.has(k)) buckets.set(k, new Map())
    const cache = buckets.get(k)
    return {
      async put(req, res) {
        if (quota) throw Error('quota')
        assert.notEqual(res.status, 206)
        cache.set(req.url || req, res)
      },
      async match(req, { ignoreSearch } = {}) {
        const u = req.url || req
        return cache.get(ignoreSearch ? [...cache.keys()].find((x) => x.split('?')[0] === u.split('?')[0]) : u)?.clone()
      },
    }
  },
}
const scope = {
  location: new URL(site + 'sw.js?v=release&data=' + encodeURIComponent(pin.base)),
  clients: { claim() {} },
  addEventListener: (name, f) => (listeners[name] = f),
}
const fetch = async (req) => {
  const u = req.url || req,
    r = req.headers?.get('range')
  calls.push([u, r])
  if (offline) throw Error('offline')
  return files.get(u)?.(r) ?? new Response('ok')
}
runInNewContext(readFileSync(dist + '/sw.js', 'utf8'), { self: scope, caches, URL, Response, Request, Headers, fetch, console })
async function event(name, arg) {
  const tasks = []
  let response
  listeners[name]({ ...arg, waitUntil: (job) => tasks.push(job), respondWith: (job) => (response = job) })
  const result = await response
  await Promise.all(tasks)
  return result
}
const get = (url, start) =>
  event('fetch', { request: new Request(url, start != null ? { headers: { range: 'bytes=' + start + '-' + (start + 2) } } : {}) })
const links = [
  'atlas/v2/dossier/records.bin',
  'atlas/v2/dossier/2025.bin',
  'atlas/v2/relief/tiles.bin',
  'atlas/open/cases.pmtiles',
  'atlas/open/cases.parquet',
  'atlas/open/larouco.tif',
  'models/model.onnx',
  'media/movie.mp4',
].map((p) => pin.base + p)
const index = pin.base + 'atlas/euro-atlas/index.json'
await caches.open('fireline-atlas-app-old')
await caches.open('unrelated')
await event('activate', {})
assert.deepEqual(await caches.keys(), ['unrelated'])
await event('message', {
  data: { type: 'warm', urls: [...links, index, index, site + 'assets/build.js', 'https://other.invalid/private'] },
})
console.log(
  'Warm-up',
  calls.map(([u]) => new URL(u).pathname.split('/').slice(-2).join('/')),
)
assert.deepEqual(calls.map((c) => c[0]).sort(), [index, site + 'assets/build.js'].sort())
assert.equal(await get(links[7], 0), undefined)
for (const u of links.slice(0, 3)) {
  files.set(
    u,
    (r) => new Response(r === 'bytes=0-2' ? 'abc' : 'xyz', { status: 206, headers: { 'content-range': r.replace('=', ' ') + '/100' } }),
  )
  assert.equal(await (await get(u, 0)).text(), 'abc')
  assert.equal(await (await get(u, 3)).text(), 'xyz')
  offline = true
  const replay = await get(u, 0)
  assert.equal(replay.status, 206)
  assert.equal(replay.headers.get('content-range'), 'bytes 0-2/100')
  assert.equal(await replay.text(), 'abc')
  await assert.rejects(get(u, 10))
  offline = false
}
quota = true
assert.equal(await (await get(index + '?v=2')).text(), 'ok')
assert.equal(await (await get(links[1], 9)).text(), 'xyz')
offline = true
assert.equal(await (await get(index)).text(), 'ok')
console.log('Edition cache, partial reads, version changes and quota recovery OK')
