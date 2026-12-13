// Automated end-to-end verification of the expanded Fireline Atlas registers:
//   - Zero initial network/RAM footprint
//   - Direct canonical ID resolution across all 9 sources (layer OFF), real simplified rings, getStudy() compatibility
//   - No invented positions (3,366 NaN preserved) or outlines (ICS-209 & empty geom = 0 rings)
//   - Exact temporal granularity preservation (timestamp / date / year / unknown)
//   - Name, place, official alias, UUID, and canonical ID search across all 9 sources (layer OFF)
//   - On-demand single-source and full 684,865-point FLX1 binary decode + Supercluster RAM/latency benchmark
//   - Transient HTTP 503 error recovery (expanded store + data.ts lab()/gofer()/benchmark()) and 404 caching
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const HERE = dirname(fileURLToPath(import.meta.url))
const FRONTEND = resolve(HERE, '..')
const REPO = resolve(FRONTEND, '..')
const EXPANDED_DIR = resolve(REPO, process.env.EXPANDED_DIR || 'data/cache/v2/expanded')
const CACHE_DIR = resolve(FRONTEND, 'node_modules/.cache/expanded-test')

assert.ok(existsSync(join(EXPANDED_DIR, 'index.json')), `Missing ${EXPANDED_DIR}/index.json — run python -m pipeline.expanded.build first`)
mkdirSync(CACHE_DIR, { recursive: true })

// Bundle our real TypeScript modules with esbuild (already shipped via vite) so we test actual production TS code.
const bundleOut = join(CACHE_DIR, 'expanded-bundle.mjs')
await build({
  stdin: {
    contents: `
      export * from './src/atlas/expanded.ts';
      export { lab, gofer, benchmark, getStudy, setBase, range, when } from './src/atlas/data.ts';
    `,
    resolveDir: FRONTEND,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  define: {
    'import.meta.env': JSON.stringify({ BASE_URL: '/', VITE_DATA_BASE: '' }),
  },
  outfile: bundleOut,
})

const mod = await import(pathToFileURL(bundleOut).href + '?t=' + Date.now())
const { ExpandedStore, CompactClusterIndex, sha256, sha256Sync, recordShardHex, getStudy, setBase, lab, gofer, benchmark, range, when } = mod

// Local HTTP fixture server serving atlas/v2/expanded/* plus mock lab/* endpoints with controllable fault injection.
let faultRule = null // (urlPath) => { status, body?, contentType? } | null
const requestLog = []

const server = createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0]
  requestLog.push(urlPath)

  if (faultRule) {
    const f = faultRule(urlPath)
    if (f) {
      res.writeHead(f.status, { 'content-type': f.contentType || 'application/json' })
      res.end(f.body ?? '')
      return
    }
  }

  if (/^\/corrections\/[0-9a-f]{16}\.json\.gz$/.test(urlPath)) {
    res.end(readFileSync(join(FRONTEND, 'public', urlPath)))
    return
  }

  if (urlPath.startsWith('/atlas/v2/expanded/')) {
    const rel = urlPath.slice('/atlas/v2/expanded/'.length)
    if (rel.includes('..')) {
      res.writeHead(400)
      res.end()
      return
    }
    const full = join(EXPANDED_DIR, rel)
    if (!existsSync(full) || !statSync(full).isFile()) {
      res.writeHead(404)
      res.end('Not found')
      return
    }
    const data = readFileSync(full)
    const ct = rel.endsWith('.json') ? 'application/json' : 'application/octet-stream'
    res.writeHead(200, { 'content-type': ct, 'content-length': data.byteLength })
    res.end(data)
    return
  }

  if (urlPath === '/atlas/lab/index.json') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ 'pt-002': { analysis: true } }))
    return
  }
  if (urlPath === '/atlas/lab/gofer/index.json') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      records: [{
        id: 'gofer-test', name: 'Test', country: 'US', lat: 39, lon: -121,
        bbox: [-122, 38, -120, 40], width: 100, start: '2020-08-17T00:00:00Z',
        end: '2020-08-18T00:00:00Z', ha: 1000, steps: 24, source: 'GOFER-Combined', url: 'https://zenodo.org/records/10442843',
      }],
    }))
    return
  }
  if (urlPath === '/atlas/lab/benchmark.json') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ status: 'ok', summary: [{ horizon: 24 }] }))
    return
  }

  res.writeHead(404)
  res.end('Not found')
})

await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
const { port } = server.address()
const atlasBase = `http://127.0.0.1:${port}/atlas/`

try {
  // 1. Verify pure-JS SHA-256 fallback matches WebCrypto SHA-256 bit-for-bit
  console.log('-- 1. SHA-256 & shard determinism')
  for (const sample of ['pt-icnf-ardida_1975_1989-1', 'au-v4-1', 'nifc-e78d410b-99d1-495e-867e-70d9849988f5', '1999_AK-AIC-B251_MINTO', 'EMSR656_AOI01_DEL_PRODUCT_v1']) {
    const a = await sha256(sample)
    const b = sha256Sync(sample)
    assert.deepEqual(a, b, `sha256Sync mismatch for ${sample}`)
    const hex = await recordShardHex(sample, 512)
    assert.match(hex, /^[0-1][0-9a-f]{2}$/)
  }

  // 2. Zero initial network footprint
  console.log('-- 2. Zero initial load check')
  const store = new ExpandedStore()
  requestLog.length = 0
  store.setBase(atlasBase)
  assert.equal(requestLog.length, 0, 'setBase must issue zero HTTP requests')
  assert.equal(store.hasAnyPoints(), false)

  // 3. Direct canonical ID lookup (layer OFF) across all 9 sources + edge cases + getStudy()
  console.log('-- 3. Direct record(id) lookup across all 9 sources (layer OFF)')
  const idCases = [
    { id: 'pt-icnf-ardida_1975_1989-1', src: 'icnf', geom: true, pos: true, gran: 'year', start: '1975' },
    { id: 'pt-icnf-ardida_2014-65198', src: 'icnf', geom: true, pos: true, gran: 'timestamp', start: '2014-06-07T16:05:00Z' },
    { id: 'ca-NFDB_poly_1972to2020_20250630-7794', src: 'ca', geom: true, pos: true, gran: 'date', start: '2017-09-03' },
    { id: 'au-v4-1', src: 'au', geom: true, pos: true, gran: 'unknown', start: '' },
    { id: 'mtbs-414', src: 'mtbs', geom: true, pos: true, gran: 'date', start: '2012-10-04' },
    { id: 'nifc-e78d410b-99d1-495e-867e-70d9849988f5', src: 'nifc', geom: true, pos: true, gran: 'timestamp' },
    { id: 'nifc-09e60272-f109-4631-8a4d-faa2778fcfbe', src: 'nifc', geom: false, pos: false, gran: 'timestamp' },
    { id: 'feds-BorealNA|10002.0|2026-07-18T00:00:00', src: 'feds', geom: true, pos: true, gran: 'timestamp' },
    { id: 'feds-BorealNA|10396.0|2026-08-09T00:00:00', src: 'feds', geom: false, pos: false, gran: 'timestamp' },
    { id: 'nbac-2025_1-0', src: 'nbac', geom: true, pos: true, gran: 'date', start: '2025-07-08' },
    { id: 'EMSR656_AOI01_DEL_PRODUCT_v1', src: 'cems', geom: true, pos: true, gran: 'timestamp' },
    { id: '1999_AK-AIC-B251_MINTO', src: 'ics209', geom: false, pos: true, gran: 'date', start: '1999-06-14' },
    { id: '1999_AZ-PHD-Y760_SHIRTTAIL', src: 'ics209', geom: false, pos: false, gran: 'date' },
  ]
  for (const tc of idCases) {
    const entry = await store.getRecord(tc.id)
    assert.ok(entry, `Expected record for ${tc.id}`)
    assert.equal(entry.id, tc.id)
    assert.equal(entry.collection, 'expanded')
    assert.equal(entry.sourceId, tc.src)
    assert.equal(entry.temporalGranularity, tc.gran, `Granularity mismatch for ${tc.id}`)
    if (tc.start !== undefined) assert.equal(entry.start, tc.start, `Start mismatch for ${tc.id}`)
    assert.ok(entry.source && entry.url && entry.license, `Missing attribution/licence for ${tc.id}`)

    if (tc.pos) {
      assert.ok(Number.isFinite(entry.lon) && Number.isFinite(entry.lat), `Expected finite pos for ${tc.id}`)
    } else {
      assert.ok(Number.isNaN(entry.lon) && Number.isNaN(entry.lat), `Must not invent pos for ${tc.id}`)
    }
    if (tc.geom) {
      assert.equal(entry.steps, 1)
      assert.ok(Array.isArray(entry.rings) && entry.rings.length > 0, `Expected real rings for ${tc.id}`)
      for (const ring of entry.rings) {
        assert.ok(ring.length >= 4, `Ring too short for ${tc.id}`)
        assert.deepEqual(ring[0], ring[ring.length - 1], `Ring not closed for ${tc.id}`)
      }
    } else {
      assert.equal(entry.steps, 0)
      assert.equal(entry.rings, undefined, `Must not invent rings for ${tc.id}`)
    }

    // Verify full compatibility with data.ts getStudy(), range(), when()
    const study = await getStudy(entry, new AbortController().signal)
    assert.equal(study.steps.length, entry.steps)
    assert.equal(typeof range(entry), 'string')
    if (tc.gran === 'year') assert.equal(when(entry.start), '1975')
    if (tc.gran === 'unknown') assert.equal(when(entry.start), 'Undated')
  }
  assert.equal(await store.getRecord('nonexistent-record-id-xyz'), undefined)
  assert.equal(store.hasAnyPoints(), false, 'Direct record() lookups must NOT download points/*.bin')
  assert.ok(!requestLog.some((u) => u.includes('/points/')), 'Points binaries were unexpectedly fetched')

  const audited = store.getManifest().generatedAt === '2026-12-12T15:32:21Z'
  if (audited) {
    const fresh = new ExpandedStore()
    fresh.setBase(atlasBase)
    requestLog.length = 0
    const corrections = () => requestLog.filter(u => u.startsWith('/corrections/'))
    const control = await fresh.getRecord('au-v4-74454')
    assert.ok(control.rings.length && control.name.includes(control.id))
    assert.equal((await fresh.search('au-v4-74948'))[0].id, 'au-v4-74948')
    assert.equal(corrections().length, 0)
    faultRule = p => p.startsWith('/corrections/') ? { status: 503 } : null
    const unavailable = await fresh.getRecord('au-v4-116393')
    assert.equal(unavailable.rings, undefined)
    assert.match(unavailable.notes, /unavailable in this view/)
    faultRule = null
    const restored = await Promise.all([fresh.getRecord('au-v4-116393'), fresh.getRecord('au-v4-116393')])
    assert.ok(restored.every(e => e.rings?.length))
    assert.equal(corrections().length, 2, 'one failed request and one coalesced retry')
    await fresh.getRecord('au-v4-116393')
    assert.equal(corrections().length, 2, 'cached group')
    for (const id of ['au-v4-74948', 'au-v4-73803', 'ca-NFDB_poly_1972to2020_20250630-41025',
      'EMSR765_AOI14_DEL_PRODUCT_v1', 'ca-NFDB_poly_2021to2024_20250630-5598']) {
      const entry = await fresh.getRecord(id)
      assert.ok(entry.rings?.length, id)
      if (id.startsWith('EMSR')) assert.match(entry.notes, /mapped area/)
    }
    for (const [id, start] of [['au-v4-2307', ''], ['ca-NFDB_poly_1972to2020_20250630-41064', '2012'],
      ['nifc-ca53b756-8f29-48f3-9ec9-ebf51c4b7bcc', '2026-08-05T21:56:00Z']]) {
      const e = await fresh.getRecord(id)
      const [hit] = await fresh.search(id)
      assert.deepEqual([e.start, e.end, hit.start, hit.end], [start, '', start, ''])
      if (!start) assert.equal(e.temporalGranularity, 'unknown')
      if (id.startsWith('nifc')) assert.match(e.notes, /unconfirmed/)
    }
    const long = await fresh.getRecord('au-v4-2540')
    assert.equal(long.end, '1944-12-30')
    assert.match(long.notes, /need review/)
    const ids = process.env.QA_DIR
      ? JSON.parse(readFileSync(join(process.env.QA_DIR, 'search.json'))).map(r => r.id)
      : ['2005_OK-OKS-05.20142_BEAR TRACK', '2000_OR-ORS-953035_TAMARACK  CREEK', '2012_AR-ARS-17 D4_PEANUT HILL RD FIRE']
    for (const id of ids) {
      assert.ok(mod.looksLikeExpandedId(id), id)
      const [hit] = await fresh.search(id)
      assert.equal(hit?.id, id)
      assert.equal(hit.score, 40)
    }
    console.log('   Exact ICS-209 IDs:', ids.length)
  }

  // 4. On-demand search by name, place, official alias, UUID, and canonical ID (layer OFF)
  console.log('-- 4. On-demand search across all 9 sources (layer OFF)')
  const searchProbes = [
    ['Borba', 'icnf'],
    ['AT114103', 'icnf'],
    ['2014070010604', 'icnf'],
    ['Kenow Fire', 'ca'],
    ['BC-2004-C10175', 'ca'],
    ['FB511', 'au'],
    ['Hells Hollow', 'mtbs'],
    ['UT4176411148820121004', 'mtbs'],
    ['Pullen Creek', 'nifc'],
    ['2022-WAPCS-000256', 'nifc'],
    ['EFB046E9-CE8C-4DE6-87A7-E824C33AE187', 'nifc'],
    ['10002', 'feds'],
    ['2025_1', 'nbac'],
    ['Villanueva de Viver', 'cems'],
    ['EMSR656', 'cems'],
    ['Minto', 'ics209'],
    ['AK-AIC-B251', 'ics209'],
    ['au-v4-1', 'au'],
    ['pt-icnf-ardida_1975_1989-1', 'icnf'],
  ]
  const tSearchStart = performance.now()
  for (const [q, expectedSrc] of searchProbes) {
    const hits = await store.search(q, 20)
    assert.ok(hits.some((h) => h.sourceId === expectedSrc), `Search "${q}" missed source ${expectedSrc}; got ${JSON.stringify(hits.slice(0, 3))}`)
  }
  const searchMs = performance.now() - tSearchStart
  console.log(`   19 cross-source queries resolved in ${searchMs.toFixed(1)} ms (${(searchMs / searchProbes.length).toFixed(1)} ms avg)`)
  // Ranking regression guard: place/name matches like "Monchique" must stay strictly below curated replays (15+)
  // and research studies (10+), while exact canonical IDs (40) and official codes (26+) lead.
  const monchiqueHits = await store.search('Monchique', 10)
  assert.ok(monchiqueHits.length > 0, 'Expected expanded hits for Monchique')
  for (const h of monchiqueHits) {
    assert.ok(h.score < 10, `Expanded place match "${h.id}" scored ${h.score}, must stay < 10 so replays lead`)
  }
  const exactIdHits = await store.search('pt-icnf-ardida_2018-65155', 5)
  assert.equal(exactIdHits[0]?.id, 'pt-icnf-ardida_2018-65155')
  assert.ok(exactIdHits[0].score >= 35, `Exact canonical ID must outrank replays, got ${exactIdHits[0].score}`)
  const exactAliasHits = await store.search('AT114103', 5)
  assert.ok(exactAliasHits[0]?.score >= 25, `Exact official code must rank high, got ${exactAliasHits[0]?.score}`)
  assert.equal(store.hasAnyPoints(), false, 'Search must NOT download points/*.bin')

  // 5. Single-source on-demand points load
  console.log('-- 5. Single-source points load (nifc only)')
  requestLog.length = 0
  await store.loadPoints(['nifc'])
  const pointFetches = requestLog.filter((u) => u.includes('/points/'))
  assert.deepEqual(pointFetches, ['/atlas/v2/expanded/points/nifc.bin'])
  const nifcPts = store.getLoadedSource('nifc')
  assert.equal(nifcPts.count, 43665)
  const firstNifc = store.pointEntry('nifc', 0)
  assert.equal(firstNifc.id, 'nifc-e78d410b-99d1-495e-867e-70d9849988f5')
  assert.equal(firstNifc.name, 'PULLEN CREEK')

  // 6. Full 9-source load + CompactClusterIndex RAM & latency benchmark (684,865 rows)
  console.log('-- 6. Full 9-source load + CompactClusterIndex benchmark (684,865 rows)')
  const tLoad0 = performance.now()
  const manifest = await store.loadPoints()
  const loadMs = performance.now() - tLoad0

  let totalLoaded = 0
  let totalPos = 0
  let totalNan = 0
  const allLon = new Float32Array(manifest.total)
  const allLat = new Float32Array(manifest.total)
  const allHa = new Float64Array(manifest.total)
  const keptList = new Uint32Array(manifest.positioned)
  for (const sm of manifest.sources) {
    const src = store.getLoadedSource(sm.id)
    assert.ok(src && src.count === sm.count, `Missing or count-mismatched source ${sm.id}`)
    for (let i = 0; i < src.count; i++) {
      const k = totalLoaded++
      const lon = src.lon[i]
      const lat = src.lat[i]
      allLon[k] = lon
      allLat[k] = lat
      allHa[k] = src.ha[i]
      if (Number.isFinite(lon) && Number.isFinite(lat)) {
        keptList[totalPos++] = k
      } else {
        totalNan++
      }
    }
  }
  assert.equal(totalLoaded, 684865)
  assert.equal(totalPos, 681499)
  assert.equal(totalPos, manifest.positioned)
  assert.equal(totalNan, 3366)

  const memBeforeCluster = process.memoryUsage().arrayBuffers
  const heapBeforeCluster = process.memoryUsage().heapUsed
  const tCluster0 = performance.now()
  const cluster = new CompactClusterIndex(allLon, allLat, allHa, keptList, 60, 3)
  const clusterMs = performance.now() - tCluster0
  const memAfterCluster = process.memoryUsage().arrayBuffers
  const heapAfterCluster = process.memoryUsage().heapUsed

  const tView0 = performance.now()
  const worldClusters = cluster.getClusters([-180, -85, 180, 85], 2)
  const viewGlobalMs = performance.now() - tView0
  const tViewZoom0 = performance.now()
  const portugalClusters = cluster.getClusters([-9.6, 36.8, -6.1, 42.2], 8)
  const viewRegionalMs = performance.now() - tViewZoom0
  const tViewLeaf0 = performance.now()
  const streetPoints = cluster.getClusters([-8.4, 40.4, -8.1, 40.7], 13)
  const viewLeafMs = performance.now() - tViewLeaf0

  assert.ok(worldClusters.length > 0 && worldClusters.length < 500, `Unexpected world cluster count: ${worldClusters.length}`)
  assert.ok(portugalClusters.length > 0, 'Expected clusters over Portugal')
  assert.ok(streetPoints.length > 0, 'Expected individual pins at zoom 13 over Portugal')
  const sampleCluster = worldClusters.find((f) => f.properties.cluster)
  assert.ok(sampleCluster, 'Expected at least one global cluster')
  const expZoom = cluster.getClusterExpansionZoom(sampleCluster.properties.cluster_id)
  assert.ok(expZoom >= 4 && expZoom <= 13, `Unexpected expansion zoom: ${expZoom}`)
  const leaves = cluster.getLeaves(sampleCluster.properties.cluster_id)
  assert.equal(leaves.length, 2)
  assert.ok(clusterMs < 500, `Cluster build too slow for mobile: ${clusterMs} ms`)
  const clusterArrayBufMB = (memAfterCluster - memBeforeCluster) / 1e6
  const clusterHeapMB = (heapAfterCluster - heapBeforeCluster) / 1e6
  assert.ok(clusterArrayBufMB < 20 && clusterHeapMB < 20, `Cluster RAM too high for mobile: AB=${clusterArrayBufMB.toFixed(1)} MB, heap=${clusterHeapMB.toFixed(1)} MB`)

  console.log(
    `   Loaded ${totalLoaded.toLocaleString()} rows in ${loadMs.toFixed(0)} ms | ` +
    `CompactClusterIndex built in ${clusterMs.toFixed(1)} ms (AB +${clusterArrayBufMB.toFixed(2)} MB, heap +${clusterHeapMB.toFixed(2)} MB) | ` +
    `global z=2: ${viewGlobalMs.toFixed(2)} ms (${worldClusters.length} clusters) | ` +
    `regional z=8: ${viewRegionalMs.toFixed(2)} ms (${portugalClusters.length} items) | ` +
    `pins z=13: ${viewLeafMs.toFixed(2)} ms (${streetPoints.length} pins)`
  )

  const views = process.env.QA_DIR ? JSON.parse(readFileSync(join(process.env.QA_DIR, 'clusters.json'))) : [
    { box: [-141.640625, 41.09887283317482, -78.359375, 64.90112716682518], z: 4, exact: 117689 },
    { box: [-70.280625, 23.631635039547206, -6.999375000000001, 54.368364960452794], z: 4, exact: 67664 },
    { box: [148.36, 42, -148.36, 65], z: 4, exact: 1716 },
    { box: [141.83820190429688, -34.916683174348655, 141.96179809570313, -34.85331682565134], z: 13, exact: 2958 },
    { box: [141.75, -35, 142, -34.75], z: 13, exact: 6468 },
  ]
  for (const { box, z, exact } of views) {
    const feats = cluster.getClusters(box, z)
    assert.equal(feats.reduce((n, f) => n + (f.properties.point_count ?? 1), 0), exact, box.join(','))
    assert.ok(feats.length <= 2500)
  }
  console.log('   Exact cluster counts:', views.length)
  if (audited) {
    const au = store.getLoadedSource('au')
    let undated = 0
    for (let i = 0; i < au.count; i++) {
      if (au.year[i]) continue
      const e = store.pointEntry('au', i)
      assert.equal(e.temporalGranularity, 'unknown')
      if (Number(e.id.slice(6)) >= 2307 && Number(e.id.slice(6)) <= 2318) undated++
    }
    assert.equal(undated, 12)
  }

  // 7. Error handling & transient failure recovery (expanded store + data.ts lab/gofer/benchmark)
  console.log('-- 7. Transient error recovery & isolation')
  const errStore = new ExpandedStore()
  errStore.setBase(atlasBase)
  faultRule = (p) => (p.startsWith('/atlas/v2/expanded/') ? { status: 503, body: 'Service Unavailable' } : null)
  // Search degrades gracefully without throwing
  const degradedHits = await errStore.search('Pullen Creek')
  assert.deepEqual(degradedHits, [])
  // loadPoints rejects cleanly and does NOT cache the 503
  await assert.rejects(() => errStore.loadPoints(['cems']), /HTTP 503/)
  // Restore service -> immediate recovery works!
  faultRule = null
  const recoveredHits = await errStore.search('Pullen Creek')
  assert.ok(recoveredHits.some((h) => h.sourceId === 'nifc'), 'Expanded search failed to recover after 503')
  await errStore.loadPoints(['cems'])
  assert.equal(errStore.getLoadedSource('cems').count, 480)

  // data.ts: lab(), gofer(), benchmark() MUST NOT cache transient 503 failures
  setBase(atlasBase)
  faultRule = (p) => (p.startsWith('/atlas/lab/') ? { status: 503, body: 'Temporary outage' } : null)
  assert.deepEqual(await lab(), {})
  await assert.rejects(gofer, /HTTP 503/)
  assert.equal(await benchmark(), undefined)

  // Restore -> next calls MUST succeed and fetch real data!
  faultRule = null
  const labData = await lab()
  assert.equal(labData['pt-002']?.analysis, true, 'lab() wrongly cached transient 503')
  const goferData = await gofer()
  assert.equal(goferData.length, 1, 'gofer() wrongly cached transient 503')
  const benchData = await benchmark()
  assert.equal(benchData?.summary?.[0]?.horizon, 24, 'benchmark() wrongly cached transient 503')

  console.log('ALL EXPANDED TESTS PASSED')
} finally {
  server.close()
}
