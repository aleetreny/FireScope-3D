// Exercise the actual worker protocol with distinct data and application origins.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'

const root = resolve(import.meta.dirname, '..')
const dir = resolve(root, '..', process.env.EXPANDED_DIR || 'data/cache/v2/expanded')
const base = 'https://data.example/immutable/atlas/'
const site = 'https://site.example/app/'
const bundle = await build({
  entryPoints: [resolve(root, 'src/atlas/corpus.worker.ts')],
  define: { 'import.meta.env': JSON.stringify({ BASE_URL: './', VITE_DATA_BASE: base }) },
  bundle: true, format: 'esm', write: false,
})
let reply
const requests = []
globalThis.self = {
  location: { href: site + 'assets/corpus.worker.js' },
  postMessage(m) { if (m.type === 'reply') reply = m },
}
globalThis.fetch = async url => {
  requests.push(url)
  if (url.startsWith(base + 'v2/expanded/')) return new Response(readFileSync(resolve(dir, url.slice((base + 'v2/expanded/').length))))
  if (url.startsWith(site + 'corrections/')) return new Response(readFileSync(resolve(root, 'public', url.slice(site.length))))
  if (url === base + 'euro-atlas/index.json') return Response.json([])
  if (url.startsWith(base + 'context/')) return Response.json({})
  return new Response(null, { status: 404 })
}
await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
async function call(type, params) {
  reply = undefined
  await self.onmessage({ data: { type, id: 1, ...params } })
  assert.ok(reply, type)
  assert.ifError(reply.error)
  return reply.value
}
await call('init', { base })
await call('load', { name: 'expanded' })
const { hist } = await call('filter', { filter: { year: null, country: '', minHa: 0 } })
assert.equal(hist.expanded[1899], undefined)
const views = process.env.QA_DIR ? JSON.parse(readFileSync(resolve(process.env.QA_DIR, 'clusters.json'))) : [
  { box: [148.36, 42, -148.36, 65], z: 4, exact: 1716 },
  { box: [141.75, -35, 142, -34.75], z: 13, exact: 6468 },
]
for (const { box, z, exact } of views) {
  const { counts, clusters } = await call('view', { bbox: box, zoom: z, layers: ['expanded'], limit: 20 })
  assert.equal(counts.expanded, exact)
  assert.equal(clusters.expanded.reduce((sum, point) => sum + point[2], 0), exact)
}
const q = '2005_OK-OKS-05.20142_BEAR TRACK'
assert.equal((await call('search', { q }))[0].id, q)
assert.ok(!requests.some(url => url.includes('corrections/')))
const row = await call('record', { key: 'ca-NFDB_poly_1972to2020_20250630-41025' })
assert.ok(row.rings?.length)
assert.ok(requests.at(-1).startsWith(site + 'corrections/'))
console.log('Worker passed:', views.length, 'views, histogram, exact ICS-209 ID and cross-origin supplement routing')
