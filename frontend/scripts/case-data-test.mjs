// Chrome integration test for the data channel only (no map, service worker or external requests).
// ATLAS_DIR=/path/to/atlas node scripts/case-data-test.mjs
// To compare with the old loader, run this same file in the previous checkout too.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { build } from 'vite'

const root = resolve(import.meta.dirname, '..')
const source = process.env.CASE_DATA_SOURCE || resolve(root, 'src/atlas')
const atlas = resolve(process.env.ATLAS_DIR || resolve(root, 'public/atlas'))
await readFile(resolve(atlas, 'global-atlas/index.json'))
const delay = Number(process.env.DELAY_MS ?? 80)
const requests = []
const faults = new Map()
let assets = new Map()
async function listen(handler) {
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { server, origin: 'http://127.0.0.1:' + server.address().port }
}

// A second origin exercises the worker's pinned base. No request interception:
// real HTTP cache hits must disappear from the server log on a warm navigation.
const data = await listen(serve)
const site = await listen(serve)
async function serve(req, res) {
  const path = new URL(req.url, site.origin).pathname
  if (path === '/app/') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<!doctype html><link rel="icon" href="data:,">')
    return
  }
  const file = path.slice('/app/'.length)
  if (path.startsWith('/app/') && assets.has(file)) {
    res.writeHead(200, { 'Content-Type': 'text/javascript' })
    res.end(assets.get(file))
    return
  }
  const remote = req.socket.localPort === data.server.address().port
  const prefix = remote ? '/pin/atlas/' : '/app/corrections/'
  if (!path.startsWith(prefix)) return res.writeHead(404).end()
  const rel = path.slice(prefix.length)
  if (!rel || rel.startsWith('/') || rel.includes('..')) return res.writeHead(400).end()
  const item = { path: remote ? rel : 'corrections/' + rel, bytes: 0 }
  requests.push(item)
  const error = faults.get(item.path)
  if (error !== 'cors') res.setHeader('Access-Control-Allow-Origin', site.origin)
  await new Promise(resolve => setTimeout(resolve, delay))
  if (error) return res.writeHead(error === 'cors' ? 200 : error).end()
  try {
    const bytes = await readFile(resolve(remote ? atlas : root + '/public/corrections', rel))
    item.bytes = bytes.length
    res.writeHead(200, {
      'Cache-Control': 'public, max-age=3600, immutable',
      'Content-Type': rel.endsWith('.json') ? 'application/json' : 'application/octet-stream',
      'Content-Length': bytes.length,
    })
    res.end(bytes)
  } catch {
    res.writeHead(404).end()
  }
}

const cases = ['effis-14935', '21391187', 'pt-081', 'ca-NFDB_poly_1972to2020_20250630-41025', 'es-effis-871758', 'gofer-2020-zogg', 'effis-281119', 'ourense']
const browser = await chromium.launch({ channel: 'chrome' })
async function start(page) {
  await page.goto(site.origin + '/app/')
  await page.evaluate(async () => {
    window.corpus = (await import('./corpus.js')).corpus
    window.data = await import('./data.js')
  })
}
async function open(id) {
  const { corpus, data } = window
  const signal = new AbortController().signal
  const t = performance.now()
  if (!data.caseExtras) await corpus.init()
  const row = await corpus.record(id, id === '21391187' ? 2025 : undefined)
  const entryMs = Math.round(performance.now() - t)
  if (row?.id !== id) throw Error('Missing ' + id)
  let steps, extras
  if (row.collection === 'gofer') {
    const rec = row.gofer ?? (await data.gofer()).find(r => r.id === id)
    steps = (await data.goferStudy(rec, signal)).steps
  } else {
    const pending = data.caseExtras?.(row, signal)
    steps = (await data.getStudy(row, signal)).steps
    if (pending) extras = await pending
    else {
      await data.lab()
      const [analysis, spectral] = await Promise.all([data.analysis(id, signal), data.spectral(id, signal)])
      const [profile, scene] = row.collection === 'effis'
        ? await Promise.all([data.effisProfile(row, signal), data.effisScene(row.effisId, signal)]) : []
      extras = { analysis, spectral, profile, scene }
    }
  }
  return {
    id, name: row.name, steps: steps.length, profile: extras?.profile?.id, scene: extras?.scene?.id,
    analysis: !!extras?.analysis, chronicle: row.chronicle?.d.length,
    detections: row.signals?.reduce((n, day) => n + day[4], 0), qa: row.dateQA?.median,
    entryMs, readyMs: Math.round(performance.now() - t),
  }
}
try {
  const bundle = await build({
    root, configFile: false, base: './', logLevel: 'error',
    define: { 'import.meta.env.VITE_DATA_BASE': JSON.stringify(data.origin + '/pin/') },
    build: {
      write: false, copyPublicDir: false,
      rollupOptions: {
        input: { data: resolve(source, 'data.ts'), corpus: resolve(source, 'corpus.ts') },
        preserveEntrySignatures: 'strict', output: { entryFileNames: '[name].js' },
      },
    },
  })
  assets = new Map(bundle.output.map(f => [f.fileName, f.code ?? f.source]))
  console.log('Chrome', browser.version(), 'local delay (ms)', delay)
  const globe = await browser.newPage()
  await start(globe)
  const fast = await globe.evaluate(() => !!window.data.caseExtras)
  for (const mode of ['cold', 'cached']) {
    if (mode === 'cached') await start(globe)
    requests.length = 0
    const result = await globe.evaluate(async () => {
      const { corpus, data } = window
      const t = performance.now()
      await corpus.init()
      const initMs = Math.round(performance.now() - t)
      await Promise.all([
        corpus.load('effis').then(() => corpus.load('spain')),
        corpus.load('world', 2025),
        corpus.filter({ country: '', year: null, minHa: 0 }),
      ])
      const { counts } = await corpus.view([-180, -90, 180, 90], 2, ['replay', 'scar', 'event'])
      const globeMs = Math.round(performance.now() - t)
      const { hist } = await corpus.filter({ country: 'FR', year: 2018, minHa: 100 })
      const picked = await corpus.view([-0.05, 44.03, 0.04, 44.09], 14, ['scar'])
      const pin = picked.list.find(r => r.id === 'effis-14935')
      const row = await corpus.entry(pin.ref)
      const pick = await corpus.record(row.id, 2025)
      await data.getStudy(pick, new AbortController().signal)
      const hits = await corpus.search('Losse')
      return { initMs, globeMs, counts, france: hist.scar[2018], hit: hits.some(r => r.id === pin.id) }
    })
    assert.ok(result.france > 0 && result.hit)
    assert.ok(result.counts.event > 100000 && result.counts.scar >= 109675)
    requests.length = 0
    const selected = await globe.evaluate(open, 'effis-14935')
    console.log(JSON.stringify({ mode, ...result, pickToCaseMs: selected.readyMs, paths: requests.map(r => r.path) }))
  }
  await globe.close()
  for (const id of cases) {
    const page = await browser.newPage()
    for (const mode of ['cold', 'repeat', 'cached']) {
      if (mode !== 'repeat') await start(page)
      requests.length = 0
      const result = await page.evaluate(open, id)
      const paths = requests.map(r => r.path)
      console.log(JSON.stringify({ mode, ...result, bytes: requests.reduce((n, r) => n + r.bytes, 0), paths }))
      assert.ok(result.steps > 0)
      if (id === 'effis-14935') {
        assert.equal(result.name, 'Losse')
        assert.equal(String(result.profile), '14935')
        assert.equal(result.scene, undefined)
      }
      if (id === 'effis-281119') assert.equal(String(result.scene), '281119')
      if (id === '21391187') {
        assert.equal(result.detections, 4228)
        assert.equal(result.qa, 3)
        assert.ok(result.chronicle >= 1767)
      }
      if (id === 'pt-081') assert.ok(result.analysis && result.steps >= 5)
      if (id === 'gofer-2020-zogg') assert.equal(result.steps, 71)
      if (fast && mode === 'cold') {
        if (id !== 'gofer-2020-zogg') assert.ok(!paths.includes('lab/gofer/index.json'))
        if (id !== 'ourense' && id !== 'pt-081') assert.ok(!paths.includes('lab/index.json'))
        if (id.startsWith('ca-')) assert.ok(paths.every(p => /^(v2\/expanded\/(index.json|records\/)|corrections\/)/.test(p)))
        if (id === 'effis-14935') assert.equal(paths.length, 5)
      }
      // Chrome may bypass the memory cache for the 6.7 MB Ourense study.
      if (mode === 'cached' && id !== 'ourense') assert.deepEqual(paths, [])
    }
    await page.close()
  }
  if (fast) await failures()
} finally {
  await browser.close()
  site.server.close()
  data.server.close()
}

async function failures() {
  const page = await browser.newPage()
  await start(page)
  faults.set('context/index.json', 'cors')
  faults.set('effis/index.json', 503)
  const failed = await page.evaluate(async () => {
    const c = window.corpus
    window.events = []
    c.on(p => window.events.push(p.name + ':' + p.state))
    return (await Promise.allSettled([c.init(), c.record('effis-14935')])).map(r => r.status)
  })
  assert.deepEqual(failed, ['rejected', 'rejected'])
  faults.clear()
  faults.set('effis-profiles/350.json', 503)
  faults.set('effis-scenes/index.json', 503)
  requests.length = 0
  const recovered = await page.evaluate(async () => {
    const { corpus, data } = window
    const init = corpus.init()
    const pick = corpus.record('effis-14935', 2025)
    const same = pick === corpus.record('effis-14935')
    const row = await pick
    const controller = new AbortController()
    const first = data.getStudy(row, controller.signal).catch(e => e.name)
    controller.abort()
    const signal = new AbortController().signal
    const [outline, extras] = await Promise.all([data.getStudy(row, signal), data.caseExtras(row, signal)])
    const again = await data.getStudy(row, signal)
    await init
    return [same, await first, outline === again, outline.steps.length, !extras.profile, window.events]
  })
  assert.deepEqual(recovered.slice(0, 5), [true, 'AbortError', true, 1, true])
  for (const name of ['research', 'effis']) {
    assert.deepEqual(recovered[5].filter(e => e.startsWith(name + ':')).map(e => e.split(':')[1]), ['loading', 'error', 'loading', 'ready'])
  }
  assert.equal(requests.filter(r => r.path === 'effis/350.json').length, 1)
  faults.clear()
  assert.equal(String((await page.evaluate(open, 'effis-14935')).profile), '14935')
  assert.equal(String((await page.evaluate(open, 'effis-281119')).scene), '281119')
  const corrected = 'ca-NFDB_poly_1972to2020_20250630-41025'
  faults.set('corrections/c2dd535e53166c8d.json.gz', 503)
  assert.equal(await page.evaluate(async id => !!(await window.corpus.record(id)).rings, corrected), false)
  faults.clear()
  assert.equal(await page.evaluate(async id => !!(await window.corpus.record(id)).rings, corrected), true)
  faults.set('signals/2025.bin', 503)
  assert.equal((await page.evaluate(open, '21391187')).detections, undefined)
  faults.clear()
  assert.equal((await page.evaluate(open, '21391187')).detections, 4228)
  // A late record resolves against its own year without replacing the map selection.
  const years = await page.evaluate(async () => {
    const c = window.corpus
    const old = c.record('15712314', 2018)
    await c.load('world', 2025)
    const earlier = await old
    const active = await c.record('21391187')
    const { totals } = await c.filter({ year: 2018, minHa: 0, country: '' })
    return [earlier.year, !!earlier.rings, active.year, totals.worldYear]
  })
  assert.deepEqual(years, [2018, true, 2025, 2025])
  await page.close()
  console.log('Passed CORS, retry, selection handover, progress, corrections and partial annual data')
}
