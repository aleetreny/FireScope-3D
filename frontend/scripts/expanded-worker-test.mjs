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

// A completed request for a previously evicted year must not stand in for the active register.
// Delay the older download separately to exercise both reply and map state under rapid changes.
const originalFetch = globalThis.fetch
let pauseYear
let pause
const years = [2012, 2013, 2014]
globalThis.fetch = async url => {
  const path = url.slice(base.length)
  if (path === 'global-atlas/index.json') return Response.json({ years: years.map(year => ({year, count: 1})) })
  if (path === 'geography/countries.json') return Response.json(['ES'])
  if (path === 'spain-atlas/index.json') return Response.json([{ id: 'es-effis-42', name: 'Test', file: '' }])
  if (path === 'effis/index.json') return Response.json([])
  const year = Number(/(\d{4})\./.exec(path)?.[1])
  if (path.startsWith('global-atlas/')) return Response.json({ grid: [[year - 2010, 40, 1]], events: [] })
  if (path.startsWith('countries/')) return new Response(new Uint8Array(1))
  if (path.startsWith('points/')) {
    if (year === pauseYear) await pause
    return new Response(new Uint32Array([year * 10, 500, 1, 0]))
  }
  return originalFetch(url)
}
const annual = year => call('record', {key: String(year * 10), year})
assert.equal((await annual(2013))?.year, 2013)
assert.equal((await annual(2012))?.year, 2012)
assert.equal((await annual(2013))?.year, 2013, 'revisit an evicted year')
let release
pauseYear = 2012
pause = new Promise(resolve => { release = resolve })
const pending = annual(2012)
assert.equal((await annual(2014))?.year, 2014)
release()
assert.equal((await pending)?.year, 2012)
assert.equal((await call('record', {key: '20140'}))?.year, 2014, 'late result must not replace the selected year')
assert.equal((await call('record', {key: 'es-effis-42'}))?.name, 'Test')
await call('load', {name: 'effis'})
assert.equal((await call('record', {key: 'es-effis-42'}))?.name, 'Test', 'Spanish aliases survive EFFIS loading')
console.log('Annual revisit, late delivery and Spanish alias checks passed')
