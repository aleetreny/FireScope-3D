// Verifiable test suite for frontend/src/atlas/sceneSearch.ts.
// Runs deterministic offline unit tests (mocked fetch), live global STAC & asset HTTP/CORS
// checks across real wildfire cases, and optional real-browser CORS + <img> checks in Chrome.
//
// Usage (from frontend/):
//   node scripts/scene-search-test.mjs
//   SCENE_SEARCH_OFFLINE=1 node scripts/scene-search-test.mjs   (unit tests only, zero network)
//   SCENE_SEARCH_BROWSER=0 node scripts/scene-search-test.mjs   (skip Playwright Chrome check)
//   (In proxied shells with HTTPS_PROXY set, prefix with NODE_USE_ENV_PROXY=1.)

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CLOUD_PCT_SCOPE,
  SCENE_CLOUD_NOTE,
  clearSceneSearchCache,
  sceneSearchCacheSize,
  searchScenes,
} from '../src/atlas/sceneSearch.ts'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const FRONTEND_DIR = resolve(HERE, '..')
const CACHE_OUT = resolve(FRONTEND_DIR, '../data/cache/scene-search')
const OFFLINE_ONLY = process.env.SCENE_SEARCH_OFFLINE === '1'
const RUN_BROWSER = !OFFLINE_ONLY && process.env.SCENE_SEARCH_BROWSER !== '0'
const TEST_ORIGIN = 'https://fireline-atlas.pages.dev'

const started = Date.now()
const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)}s`
const results = {
  ranAt: new Date().toISOString(),
  node: process.version,
  offlineOnly: OFFLINE_ONLY,
  unit: [],
  live: [],
  assetChecks: [],
  browser: null,
}

function logSection(title) {
  console.log(`\n=== ${title} (${elapsed()}) ===`)
}

function assertValidScene(scene, side, beforeMs, afterMs) {
  assert.equal(typeof scene.id, 'string', 'scene.id must be string')
  assert.ok(scene.id.length > 0, 'scene.id non-empty')
  assert.equal(typeof scene.time, 'string', 'scene.time must be string')
  const t = Date.parse(scene.time)
  assert.ok(Number.isFinite(t), `scene.time must be valid ISO: ${scene.time}`)
  if (side === 'before') assert.ok(t < beforeMs, `before scene ${scene.time} must be < ${new Date(beforeMs).toISOString()}`)
  if (side === 'after') assert.ok(t > afterMs, `after scene ${scene.time} must be > ${new Date(afterMs).toISOString()}`)
  assert.equal(typeof scene.platform, 'string', 'scene.platform must be string')
  assert.ok(scene.platform.length > 0, 'scene.platform non-empty')
  assert.ok(
    scene.cloudPct === null || (typeof scene.cloudPct === 'number' && scene.cloudPct >= 0 && scene.cloudPct <= 100),
    `invalid cloudPct: ${scene.cloudPct}`,
  )
  assert.equal(typeof scene.url, 'string', 'scene.url must be string')
  assert.ok(scene.url.startsWith('https://'), `scene.url must be https: ${scene.url}`)
  if (scene.viewer !== undefined) {
    assert.ok(typeof scene.viewer === 'string' && scene.viewer.startsWith('https://'), `bad viewer: ${scene.viewer}`)
  }
  if (scene.thumbnail !== undefined) {
    assert.ok(typeof scene.thumbnail === 'string' && scene.thumbnail.startsWith('https://'), `bad thumbnail: ${scene.thumbnail}`)
  }
  // Ensure strict fixed contract keys only.
  const allowed = new Set(['id', 'time', 'platform', 'cloudPct', 'url', 'viewer', 'thumbnail'])
  for (const k of Object.keys(scene)) {
    assert.ok(allowed.has(k), `unexpected Scene key: ${k}`)
  }
}

// ============================================================================
// PART A: DETERMINISTIC UNIT TESTS (MOCKED FETCH)
// ============================================================================

async function runUnitTests() {
  logSection('Part A · Deterministic unit & contract tests (offline)')

  const realFetch = globalThis.fetch

  async function withMockFetch(handler, fn) {
    clearSceneSearchCache()
    globalThis.fetch = handler
    try {
      return await fn()
    } finally {
      globalThis.fetch = realFetch
      clearSceneSearchCache()
    }
  }

  async function unit(name, fn) {
    const t0 = Date.now()
    await fn()
    const ms = Date.now() - t0
    results.unit.push({ name, ok: true, ms })
    console.log(`  PASS  ${name} (${ms}ms)`)
  }

  function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/geo+json', 'access-control-allow-origin': '*' },
    })
  }

  function makeFeature({
    id,
    collection = 'sentinel-2-l2a',
    datetime,
    platform = 'Sentinel-2B',
    cloud = 12.34,
    nodata = 0,
    category = 'T1',
    sunElevation = 50,
    lon = -3.618921,
    lat = 38.280544,
    provider = 'pc',
  }) {
    const base =
      provider === 'pc'
        ? 'https://planetarycomputer.microsoft.com/api/stac/v1'
        : 'https://earth-search.aws.element84.com/v1'
    const selfHref = `${base}/collections/${collection}/items/${id}`
    const poly = [
      [
        [lon - 0.5, lat - 0.5],
        [lon + 0.5, lat - 0.5],
        [lon + 0.5, lat + 0.5],
        [lon - 0.5, lat + 0.5],
        [lon - 0.5, lat - 0.5],
      ],
    ]
    return {
      id,
      collection,
      bbox: [lon - 0.5, lat - 0.5, lon + 0.5, lat + 0.5],
      geometry: { type: 'Polygon', coordinates: poly },
      properties: {
        datetime,
        platform,
        'eo:cloud_cover': cloud,
        ...(collection.startsWith('sentinel') ? { 's2:nodata_pixel_percentage': nodata } : {}),
        ...(collection === 'landsat-c2-l2' ? { 'landsat:collection_category': category } : {}),
        'view:sun_elevation': sunElevation,
      },
      links: [
        { rel: 'self', href: selfHref },
        ...(provider === 'es' ? [{ rel: 'thumbnail', href: `${selfHref}/thumbnail` }] : []),
      ],
      assets:
        provider === 'pc'
          ? {
              rendered_preview: {
                href: `https://planetarycomputer.microsoft.com/api/data/v1/item/preview.png?collection=${collection}&item=${id}&assets=visual`,
              },
            }
          : undefined,
    }
  }

  await unit('Contract & tile-cloud metadata constants', async () => {
    assert.equal(typeof searchScenes, 'function')
    assert.equal(CLOUD_PCT_SCOPE, 'tile')
    assert.match(SCENE_CLOUD_NOTE, /whole-tile|eo:cloud_cover/i)
    assert.match(SCENE_CLOUD_NOTE, /not local/i)
  })

  await unit('Offline / network failure rejects honestly and never caches errors', async () => {
    let calls = 0
    await withMockFetch(
      async () => {
        calls++
        throw new TypeError('Failed to fetch')
      },
      async () => {
        await assert.rejects(
          () => searchScenes({ lon: -3.618921, lat: 38.280544, start: '2025-09-10', end: '2025-09-10' }),
          /Failed to fetch/,
        )
        assert.ok(calls >= 2 && calls <= 4, `expected 2..4 calls (PC+ES failover), got ${calls}`)
        assert.equal(sceneSearchCacheSize(), 0, 'errors must never populate cache')
      },
    )
  })

  await unit('Pre-aborted AbortSignal rejects with AbortError and makes 0 requests', async () => {
    let calls = 0
    await withMockFetch(
      async () => {
        calls++
        return jsonResponse({ features: [] })
      },
      async () => {
        const ac = new AbortController()
        ac.abort()
        await assert.rejects(
          () => searchScenes({ lon: -3.618921, lat: 38.280544, start: '2025-09-10', end: '2025-09-10' }, ac.signal),
          (err) => err?.name === 'AbortError',
        )
        assert.equal(calls, 0)
      },
    )
  })

  await unit('Mid-flight AbortSignal cancels underlying fetch and does not cache', async () => {
    let abortedUpstream = 0
    await withMockFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            abortedUpstream++
            reject(new DOMException('Aborted', 'AbortError'))
          })
        }),
      async () => {
        const ac = new AbortController()
        const p = searchScenes({ lon: -3.618921, lat: 38.280544, start: '2025-09-10', end: '2025-09-10' }, ac.signal)
        setTimeout(() => ac.abort(), 20)
        await assert.rejects(() => p, (err) => err?.name === 'AbortError')
        assert.ok(abortedUpstream >= 1, 'underlying fetch signal should be aborted')
        assert.equal(sceneSearchCacheSize(), 0)
      },
    )
  })

  await unit('In-flight deduplication preserves independent caller AbortSignals', async () => {
    let fetchCount = 0
    await withMockFetch(
      async (url, init) => {
        fetchCount++
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, 40)
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(t)
            reject(new DOMException('Aborted', 'AbortError'))
          })
        })
        const isBefore = String(url).includes('2025-09-09')
        return jsonResponse({
          features: [
            makeFeature({
              id: isBefore ? 'S2B_BEFORE' : 'S2C_AFTER',
              datetime: isBefore ? '2025-09-06T10:56:00Z' : '2025-09-14T10:57:00Z',
            }),
          ],
        })
      },
      async () => {
        const q = { lon: -3.618921, lat: 38.280544, start: '2025-09-10', end: '2025-09-10' }
        const acA = new AbortController()
        const acB = new AbortController()
        const pA = searchScenes(q, acA.signal)
        const pB = searchScenes(q, acB.signal)
        setTimeout(() => acA.abort(), 10)
        await assert.rejects(() => pA, (err) => err?.name === 'AbortError')
        const resB = await pB
        assert.equal(fetchCount, 2, 'deduped concurrent calls should only issue 2 fetches (before+after)')
        assert.equal(resB.before[0].id, 'S2B_BEFORE')
        assert.equal(resB.after[0].id, 'S2C_AFTER')
      },
    )
  })

  await unit('In-memory cache hit makes 0 requests and clones returned scenes defensively', async () => {
    let calls = 0
    await withMockFetch(
      async (url) => {
        calls++
        const isBefore = String(url).includes('2025-09-09')
        return jsonResponse({
          features: [
            makeFeature({
              id: isBefore ? 'S2_PRE' : 'S2_POST',
              datetime: isBefore ? '2025-09-08T10:56:00Z' : '2025-09-14T10:57:00Z',
            }),
          ],
        })
      },
      async () => {
        const q = { lon: -3.618921, lat: 38.280544, start: '2025-09-10', end: '2025-09-10' }
        const r1 = await searchScenes(q)
        assert.equal(calls, 2)
        assert.equal(sceneSearchCacheSize(), 1)
        r1.before[0].platform = 'MUTATED'
        const r2 = await searchScenes(q)
        assert.equal(calls, 2, 'second call must hit cache with 0 network requests')
        assert.equal(r2.before[0].platform, 'Sentinel-2B', 'cache must return defensive clones')
      },
    )
  })

  await unit('Provider failover (PC HTTP 503 -> Earth Search succeeds)', async () => {
    const hosts = []
    await withMockFetch(
      async (url) => {
        const u = String(url)
        hosts.push(new URL(u).hostname)
        if (u.includes('planetarycomputer.microsoft.com')) {
          return new Response('Service Unavailable', { status: 503 })
        }
        const isBefore = u.includes('2025-09-09')
        return jsonResponse({
          features: [
            makeFeature({
              id: isBefore ? 'S2B_ES_PRE' : 'S2C_ES_POST',
              collection: 'sentinel-2-c1-l2a',
              datetime: isBefore ? '2025-09-08T11:00:00Z' : '2025-09-14T11:00:00Z',
              platform: 'sentinel-2c',
              provider: 'es',
            }),
          ],
        })
      },
      async () => {
        const res = await searchScenes({ lon: -3.618921, lat: 38.280544, start: '2025-09-10', end: '2025-09-10' })
        assert.equal(res.before[0].id, 'S2B_ES_PRE')
        assert.equal(res.after[0].id, 'S2C_ES_POST')
        assert.equal(res.before[0].platform, 'Sentinel-2C')
        assert.ok(hosts.includes('planetarycomputer.microsoft.com'))
        assert.ok(hosts.includes('earth-search.aws.element84.com'))
      },
    )
  })

  await unit('ISO timestamps with hours/offsets, day-only bounds, pre-1972 & invalid inputs', async () => {
    let calls = 0
    await withMockFetch(
      async (url) => {
        calls++
        const u = String(url)
        // Return a morning overpass at 10:56Z on 2025-09-10 plus day before & day after.
        return jsonResponse({
          features: [
            makeFeature({ id: 'DAY_BEFORE', datetime: '2025-09-09T10:56:00Z', cloud: 5 }),
            makeFeature({ id: 'SAME_DAY_MORNING', datetime: '2025-09-10T10:56:00Z', cloud: 1 }),
            makeFeature({ id: 'SAME_DAY_EVENING', datetime: '2025-09-10T17:30:00Z', cloud: 2 }),
            makeFeature({ id: 'DAY_AFTER', datetime: '2025-09-11T10:56:00Z', cloud: 4 }),
          ],
        })
      },
      async () => {
        // Pre-1972 -> 0 requests!
        const rOld = await searchScenes({ lon: -3.61, lat: 38.28, start: '1968-08-01', end: '1968-08-02' })
        assert.deepEqual(rOld, { before: [], after: [] })
        assert.equal(calls, 0)

        // Invalid inputs -> 0 requests!
        const rBad = await searchScenes({ lon: Number.NaN, lat: 95, start: 'bad', end: '2025-09-10' })
        assert.deepEqual(rBad, { before: [], after: [] })
        assert.equal(calls, 0)

        // Calendar date only: excludes same-day acquisitions.
        const rDay = await searchScenes({ lon: -3.618921, lat: 38.280544, start: '2025-09-10', end: '2025-09-10' })
        assert.deepEqual(rDay.before.map((s) => s.id), ['DAY_BEFORE'])
        assert.deepEqual(rDay.after.map((s) => s.id), ['DAY_AFTER'])

        // ISO with explicit hour + timezone offset (+02:00 => 12:30Z..16:00Z): includes 10:56Z before & 17:30Z after!
        const rTime = await searchScenes({
          lon: -3.618921,
          lat: 38.280544,
          start: '2025-09-10T14:30:00+02:00',
          end: '2025-09-10T18:00:00+02:00',
        })
        assert.ok(rTime.before.some((s) => s.id === 'SAME_DAY_MORNING'), 'same-day morning pass before ignition should match')
        assert.ok(rTime.after.some((s) => s.id === 'SAME_DAY_EVENING'), 'same-day evening pass after containment should match')
      },
    )
  })

  await unit('STAC sortby direction prevents after-window truncation (-datetime before, +datetime after)', async () => {
    const seenSortby = []
    await withMockFetch(
      async (url) => {
        const u = new URL(String(url))
        seenSortby.push({ dt: u.searchParams.get('datetime'), sortby: u.searchParams.get('sortby') })
        const isBefore = (u.searchParams.get('datetime') || '').endsWith('2025-09-09T23:59:59Z')
        return jsonResponse({
          features: [
            makeFeature({
              id: isBefore ? 'B1' : 'A1',
              datetime: isBefore ? '2025-09-06T10:56:00Z' : '2025-09-14T10:57:00Z',
            }),
          ],
        })
      },
      async () => {
        await searchScenes({ lon: -3.618921, lat: 38.280544, start: '2025-09-10', end: '2025-09-10' })
        assert.equal(seenSortby.length, 2)
        assert.ok(seenSortby.some((x) => x.sortby === '-properties.datetime'), 'before side must sort descending')
        assert.ok(seenSortby.some((x) => x.sortby === '+properties.datetime'), 'after side must sort ascending')
      },
    )
  })

  await unit('Ranking, max 3/side, same-day dedup, SLC-off penalty, nodata/footprint/negative-cloud filters', async () => {
    await withMockFetch(
      async () =>
        jsonResponse({
          features: [
            // Invalid cloud (-1) -> cloudPct: null
            makeFeature({ id: 'LC08_NEG_CLOUD', collection: 'landsat-c2-l2', datetime: '2025-09-01T10:50:00Z', platform: 'landsat-8', cloud: -1 }),
            // Same-day overlapping tiles -> keep lower cloud / T1
            makeFeature({ id: 'LC09_OVERLAP_T2', collection: 'landsat-c2-l2', datetime: '2025-09-05T10:49:00Z', platform: 'landsat-9', cloud: 2, category: 'T2' }),
            makeFeature({ id: 'LC09_OVERLAP_T1', collection: 'landsat-c2-l2', datetime: '2025-09-05T10:50:00Z', platform: 'landsat-9', cloud: 5, category: 'T1' }),
            // SLC-off Landsat 7 should rank behind clean Sentinel-2 & Landsat 9
            makeFeature({ id: 'LE07_SLC_OFF', collection: 'landsat-c2-l2', datetime: '2025-09-07T10:50:00Z', platform: 'landsat-7', cloud: 2 }),
            // Empty nodata tile -> rejected
            makeFeature({ id: 'S2_NODATA_99', datetime: '2025-09-09T10:56:00Z', cloud: 0, nodata: 99 }),
            // Footprint away from point -> rejected
            makeFeature({ id: 'S2_WRONG_FOOTPRINT', datetime: '2025-09-09T10:55:00Z', cloud: 0, lon: 10, lat: 10 }),
            // Nighttime scene -> rejected
            makeFeature({ id: 'L8_NIGHT', collection: 'landsat-c2-l2', datetime: '2025-09-08T23:00:00Z', platform: 'landsat-8', cloud: 0, sunElevation: -15 }),
            // Clean Sentinel-2 scenes (should win top slots)
            makeFeature({ id: 'S2A_CLEAN_1', datetime: '2025-09-06T10:56:00Z', platform: 'Sentinel-2A', cloud: 3.16 }),
            makeFeature({ id: 'S2B_CLEAN_2', datetime: '2025-08-30T10:56:00Z', platform: 'Sentinel-2B', cloud: 1.04 }),
            makeFeature({ id: 'S2C_CLEAN_3', datetime: '2025-09-03T10:56:00Z', platform: 'Sentinel-2C', cloud: 4.5 }),
            makeFeature({ id: 'S2A_AFTER_1', datetime: '2025-09-14T10:57:00Z', platform: 'Sentinel-2A', cloud: 0.04 }),
          ],
        }),
      async () => {
        const res = await searchScenes({ lon: -3.618921, lat: 38.280544, start: '2025-09-10', end: '2025-09-10' })
        assert.equal(res.before.length, 3, 'capped at 3 results per side')
        assert.ok(!res.before.some((s) => s.id === 'S2_NODATA_99'))
        assert.ok(!res.before.some((s) => s.id === 'S2_WRONG_FOOTPRINT'))
        assert.ok(!res.before.some((s) => s.id === 'L8_NIGHT'))
        assert.ok(!res.before.some((s) => s.id === 'LC09_OVERLAP_T2'))
        assert.equal(res.before[0].id, 'S2A_CLEAN_1')
        assert.equal(res.before[0].cloudPct, 3.2, 'rounded to 0.1')
        assert.equal(res.after.length, 1)
        assert.equal(res.after[0].cloudPct, 0)
      },
    )
  })

  await unit('Request budget cap (<= 6 requests/call) and concurrency limit (<= 4 active)', async () => {
    let maxInFlight = 0
    let curInFlight = 0
    let totalCalls = 0
    await withMockFetch(
      async () => {
        totalCalls++
        curInFlight++
        if (curInFlight > maxInFlight) maxInFlight = curInFlight
        await new Promise((r) => setTimeout(r, 25))
        curInFlight--
        return jsonResponse({ features: [] })
      },
      async () => {
        // Single empty call must stay <= 6 requests (3 per side).
        const r = await searchScenes({ lon: -140, lat: -30, start: '2024-06-15', end: '2024-06-16' })
        assert.deepEqual(r, { before: [], after: [] })
        assert.ok(totalCalls <= 6, `expected <= 6 requests, got ${totalCalls}`)

        // Launch 6 parallel queries at once -> maxInFlight must stay <= 4.
        maxInFlight = 0
        await Promise.all(
          [1, 2, 3, 4, 5, 6].map((i) =>
            searchScenes({ lon: i * 10, lat: 20, start: '2024-06-15', end: '2024-06-16' }),
          ),
        )
        assert.ok(maxInFlight <= 4, `expected <= 4 concurrent requests, got ${maxInFlight}`)
      },
    )
  })
}

// ============================================================================
// PART B: LIVE REAL-WORLD GLOBAL CASES & HTTP/CORS VERIFICATION
// ============================================================================

async function verifyAssetUrl(kind, url, expectCors = true) {
  const t0 = Date.now()
  const res = await fetch(url, {
    method: 'GET',
    headers: { Origin: TEST_ORIGIN },
    redirect: 'follow',
    signal: AbortSignal.timeout(15_000),
  })
  const ct = res.headers.get('content-type') || ''
  const acao = res.headers.get('access-control-allow-origin')
  const buf = await res.arrayBuffer()
  const ms = Date.now() - t0
  assert.equal(res.status, 200, `${kind} HTTP ${res.status} for ${url}`)
  if (expectCors) {
    assert.ok(acao === '*' || acao === TEST_ORIGIN, `${kind} missing CORS ACAO (got ${acao}) for ${url}`)
  }
  if (kind === 'item') {
    const j = JSON.parse(new TextDecoder().decode(buf))
    assert.ok(j.id && j.assets && Object.keys(j.assets).length > 0, `STAC item missing products/assets: ${url}`)
  } else if (kind === 'thumbnail' || kind === 'crop-viewer') {
    assert.match(ct, /^image\/(jpeg|jpg|png)/i, `${kind} unexpected Content-Type ${ct} for ${url}`)
    assert.ok(buf.byteLength > 1000, `${kind} too small (${buf.byteLength} bytes) for ${url}`)
  } else if (kind === 'viewer') {
    assert.match(ct, /text\/html/i, `viewer unexpected Content-Type ${ct} for ${url}`)
  }
  const entry = { kind, url, status: res.status, ct, acao, bytes: buf.byteLength, ms }
  results.assetChecks.push(entry)
  return entry
}

async function runLiveTests() {
  logSection('Part B · Live real-world wildfire cases & HTTP/CORS checks')
  clearSceneSearchCache()

  if (process.env.HTTPS_PROXY && process.env.NODE_USE_ENV_PROXY !== '1') {
    console.log('  NOTE: HTTPS_PROXY is set without NODE_USE_ENV_PROXY=1; Node fetch may ignore proxy.')
  }

  // Wrap fetch temporarily to count HTTP requests per live case.
  const realFetch = globalThis.fetch
  let caseRequests = 0
  globalThis.fetch = (input, init) => {
    caseRequests++
    return realFetch(input, init)
  }

  const cases = [
    {
      name: 'La Carolina (ES · 2 ha tiny · 2025-09-10)',
      query: { lon: -3.618921, lat: 38.280544, start: '2025-09-10', end: '2025-09-10' },
      expectBeforeMin: 2,
      expectAfterMin: 2,
      maxRequests: 2,
      verifyAssets: true,
      checkCacheHit: true,
    },
    {
      name: 'Oleiros · Álvaro (PT · ISO hours · early Sentinel-2A 2015)',
      query: { lon: -7.947734, lat: 39.946647, start: '2015-08-04T02:00Z', end: '2015-08-04T11:30Z' },
      expectBeforeMin: 1,
      expectAfterMin: 1,
      maxRequests: 4,
      verifyAssets: true,
    },
    {
      name: 'Northern Territory megafire (AU · 12.1M ha · 96 days · 2023)',
      query: { lon: 132.866353, lat: -19.45625, start: '2023-08-15', end: '2023-11-19' },
      expectBeforeMin: 2,
      expectAfterMin: 2,
      maxRequests: 2,
      verifyAssets: true,
    },
    {
      name: 'Chiquitania / Pantanal (BO · 2.3M ha · South America · 2024)',
      query: { lon: -60.696885, lat: -15.202083, start: '2024-07-19', end: '2024-10-23' },
      expectBeforeMin: 1,
      expectAfterMin: 1,
      maxRequests: 4,
    },
    {
      name: 'Kalahari / Botswana (BW · 1.8M ha · Africa · 2023)',
      query: { lon: 24.579548, lat: -22.091667, start: '2023-08-21', end: '2023-09-18' },
      expectBeforeMin: 2,
      expectAfterMin: 2,
      maxRequests: 2,
    },
    {
      name: 'Camp Fire, Paradise CA (US · ISO timezone offset -08:00 · 2018)',
      query: { lon: -121.437, lat: 39.81, start: '2018-11-08T06:33:00-08:00', end: '2018-11-25T18:00:00-08:00' },
      expectBeforeMin: 1,
      expectAfterMin: 1,
      maxRequests: 4,
    },
    {
      name: 'Arctic Siberia (RU · 68.2°N high latitude · 2021)',
      query: { lon: 135.5, lat: 68.2, start: '2021-07-10', end: '2021-07-25' },
      expectBeforeMin: 1,
      expectAfterMin: 1,
      maxRequests: 4,
    },
    {
      name: 'Gualba (ES · pre-Sentinel Landsat 5 C2 L2 · 1994)',
      query: { lon: 2.503, lat: 41.732, start: '1994-08-10', end: '1994-08-12' },
      expectBeforeMin: 1,
      expectAfterMin: 1,
      maxRequests: 4,
      expectPlatformRe: /^Landsat [45]/,
      verifyAssets: true,
    },
    {
      name: 'Northern Australia (AU · 2012 Landsat 7 SLC-off gap)',
      query: { lon: 134.94278, lat: -16.59375, start: '2012-09-21', end: '2012-10-30' },
      expectBeforeMin: 1,
      expectAfterMin: 1,
      maxRequests: 4,
      expectPlatformRe: /Landsat 7 \(SLC-off\)/,
    },
    {
      name: 'Southern Spain (ES · 1979 Landsat 2/3 MSS C2 L1)',
      query: { lon: -3.618921, lat: 38.280544, start: '1979-08-15', end: '1979-08-18' },
      expectBeforeMin: 1,
      expectAfterMin: 1,
      maxRequests: 4,
      expectPlatformRe: /^Landsat [123] MSS$/,
      verifyAssets: true,
    },
    {
      name: 'Pratdip (ES · year-only 1981 record from spain-atlas · MSS)',
      query: { lon: 0.918968, lat: 41.054004, start: '1981', end: '1981' },
      expectBeforeMin: 1,
      expectAfterMin: 1,
      maxRequests: 4,
    },
    {
      name: 'La Carolina 2026 (ES · 6 ha recent fire · 2026-07-02)',
      query: { lon: -3.63246, lat: 38.275067, start: '2026-07-02', end: '2026-07-02' },
      expectBeforeMin: 2,
      expectAfterMin: 2,
      maxRequests: 2,
    },
    {
      name: 'Pre-satellite era (ES · 1968 · honest empty, 0 requests)',
      query: { lon: 2.999564, lat: 41.831143, start: '1968-08-01', end: '1968-08-03' },
      expectBeforeMin: 0,
      expectBeforeMax: 0,
      expectAfterMin: 0,
      expectAfterMax: 0,
      maxRequests: 0,
    },
    {
      name: 'Antimeridian East · Chukotka 2021 (RU · 179.9622°E · dateline.json 18050012)',
      query: { lon: 179.962249, lat: 66.074998, start: '2021-07-31', end: '2021-08-07' },
      expectBeforeMin: 1,
      expectAfterMin: 1,
      maxRequests: 4,
      verifyAssets: true,
    },
    {
      name: 'Antimeridian West · Fiji 2023 (FJ · -179.99°W · Southern Hemisphere)',
      query: { lon: -179.99, lat: -16.85, start: '2023-08-18', end: '2023-08-20' },
      expectBeforeMin: 1,
      expectAfterMin: 1,
      maxRequests: 4,
    },
    {
      name: 'Antimeridian unwrapped coordinate (180.008° -> -179.992° · Chukotka 2014 pre-Sentinel)',
      query: { lon: 180.008, lat: 66.279, start: '2014-08-01', end: '2014-08-06' },
      expectBeforeMin: 1,
      expectAfterMin: 1,
      maxRequests: 4,
    },
    {
      name: 'South Pacific Ocean (no land · honest empty, no invented coverage)',
      query: { lon: -140.0, lat: -30.0, start: '2024-06-15', end: '2024-06-16' },
      expectBeforeMin: 0,
      expectBeforeMax: 0,
      expectAfterMin: 0,
      expectAfterMax: 0,
      maxRequests: 6,
    },
  ]

  try {
    for (const tc of cases) {
      caseRequests = 0
      const t0 = Date.now()
      const res = await searchScenes(tc.query)
      const ms = Date.now() - t0
      const reqs = caseRequests

      assert.ok(Array.isArray(res.before) && Array.isArray(res.after), `${tc.name}: bad shape`)
      assert.ok(res.before.length <= 3 && res.after.length <= 3, `${tc.name}: > 3 per side`)
      assert.ok(res.before.length >= tc.expectBeforeMin, `${tc.name}: expected >= ${tc.expectBeforeMin} before, got ${res.before.length}`)
      assert.ok(res.after.length >= tc.expectAfterMin, `${tc.name}: expected >= ${tc.expectAfterMin} after, got ${res.after.length}`)
      if (tc.expectBeforeMax !== undefined) assert.ok(res.before.length <= tc.expectBeforeMax)
      if (tc.expectAfterMax !== undefined) assert.ok(res.after.length <= tc.expectAfterMax)
      assert.ok(reqs <= tc.maxRequests, `${tc.name}: expected <= ${tc.maxRequests} requests, made ${reqs}`)

      // Compute strict bounds matching year-only, date-only, or datetime inputs.
      const beforeBound = /^\d{4}$/.test(tc.query.start)
        ? Date.parse(`${tc.query.start}-01-01T00:00:00Z`)
        : tc.query.start.includes('T')
          ? Date.parse(tc.query.start)
          : Date.parse(`${tc.query.start}T00:00:00Z`)
      const afterBound = /^\d{4}$/.test(tc.query.end)
        ? Date.parse(`${tc.query.end}-12-31T23:59:59.999Z`)
        : tc.query.end.includes('T')
          ? Date.parse(tc.query.end)
          : Date.parse(`${tc.query.end}T23:59:59.999Z`)

      for (const s of res.before) assertValidScene(s, 'before', beforeBound, afterBound)
      for (const s of res.after) assertValidScene(s, 'after', beforeBound, afterBound)

      if (tc.expectPlatformRe) {
        const all = [...res.before, ...res.after]
        assert.ok(
          all.some((s) => tc.expectPlatformRe.test(s.platform)),
          `${tc.name}: expected platform matching ${tc.expectPlatformRe}, got ${all.map((s) => s.platform).join(', ')}`,
        )
      }

      // Check cache hit on La Carolina.
      let cacheReqs = null
      if (tc.checkCacheHit) {
        caseRequests = 0
        const cached = await searchScenes(tc.query)
        cacheReqs = caseRequests
        assert.equal(cacheReqs, 0, `${tc.name}: cache hit made ${cacheReqs} requests`)
        assert.deepEqual(cached, res)
      }

      // Temporarily restore realFetch while verifying returned asset URLs.
      globalThis.fetch = realFetch
      const verified = []
      if (tc.verifyAssets) {
        const sample = res.before[0] ?? res.after[0]
        if (sample) {
          verified.push(await verifyAssetUrl('item', sample.url, true))
          if (sample.thumbnail) {
            // Note: Earth Search Landsat thumbnail redirects to presigned S3 (no ACAO header, still loads in <img>).
            const isEsLandsatThumb = sample.thumbnail.includes('earth-search.aws.element84.com') && sample.url.includes('landsat-c2-l2')
            verified.push(await verifyAssetUrl('thumbnail', sample.thumbnail, !isEsLandsatThumb))
          }
          if (sample.viewer) {
            const isCropViewer = sample.viewer.includes('/api/data/v1/item/crop/')
            verified.push(await verifyAssetUrl(isCropViewer ? 'crop-viewer' : 'viewer', sample.viewer, isCropViewer))
          }
        }
      }
      globalThis.fetch = (input, init) => {
        caseRequests++
        return realFetch(input, init)
      }

      const summary = {
        name: tc.name,
        query: tc.query,
        ms,
        requests: reqs,
        cacheReqs,
        before: res.before,
        after: res.after,
        assetsVerified: verified.length,
      }
      results.live.push(summary)
      console.log(
        `  PASS  ${tc.name} — ${reqs} req, ${ms}ms | before=${res.before.length} [${res.before.map((s) => `${s.time.slice(0, 10)} ${s.platform} ${s.cloudPct ?? '?'}%`).join('; ')}] | after=${res.after.length} [${res.after.map((s) => `${s.time.slice(0, 10)} ${s.platform} ${s.cloudPct ?? '?'}%`).join('; ')}]`,
      )
    }
  } finally {
    globalThis.fetch = realFetch
  }
}

// ============================================================================
// PART C: REAL BROWSER CORS + <img> + OFFLINE CHECK (PLAYWRIGHT CHROME)
// ============================================================================

async function runBrowserCheck() {
  logSection('Part C · Real Chrome cross-origin CORS, <img>, and offline check')
  let chromium
  try {
    ;({ chromium } = await import('playwright'))
  } catch {
    console.log('  SKIP  Playwright not installed')
    return
  }

  // Strip TypeScript types cleanly with Node's own TypeScript transform or Vite's esbuild!
  const { transformWithEsbuild } = await import('vite')
  const { readFileSync } = await import('node:fs')
  const tsSrc = readFileSync(resolve(FRONTEND_DIR, 'src/atlas/sceneSearch.ts'), 'utf8')
  const { code: jsCode } = await transformWithEsbuild(tsSrc, 'sceneSearch.ts', {
    loader: 'ts',
    format: 'esm',
    target: 'es2020',
  })

  const server = http.createServer((req, res) => {
    if (req.url === '/sceneSearch.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
      res.end(jsCode)
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><html><body><h1>sceneSearch browser check</h1></body></html>')
  })

  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  const pageUrl = `http://127.0.0.1:${port}/`

  const browser = await chromium.launch({ headless: true, channel: 'chrome' })
  try {
    const context = await browser.newContext()
    const page = await context.newPage()
    const corsErrors = []
    page.on('console', (msg) => {
      if (msg.type() === 'error' && /cors|access-control/i.test(msg.text())) {
        corsErrors.push(msg.text())
      }
    })
    await page.goto(pageUrl, { waitUntil: 'domcontentloaded' })

    const out = await page.evaluate(async () => {
      const mod = await import('/sceneSearch.js')
      const laCarolina = await mod.searchScenes({
        lon: -3.618921,
        lat: 38.280544,
        start: '2025-09-10',
        end: '2025-09-10',
      })
      const gualba1994 = await mod.searchScenes({
        lon: 2.503,
        lat: 41.732,
        start: '1994-08-10',
        end: '1994-08-12',
      })
      const chukotka = await mod.searchScenes({
        lon: 179.962249,
        lat: 66.074998,
        start: '2021-07-31',
        end: '2021-08-07',
      })

      // Load real <img> thumbnails in the DOM to verify browser image decoding + CORS-free display.
      const thumbs = [
        laCarolina.before[0]?.thumbnail,
        laCarolina.after[0]?.thumbnail,
        gualba1994.before[0]?.thumbnail,
        chukotka.before[0]?.thumbnail,
      ].filter(Boolean)

      const imgChecks = await Promise.all(
        thumbs.map(
          (src) =>
            new Promise((resolveImg) => {
              const img = new Image()
              img.onload = () => resolveImg({ src, ok: true, w: img.naturalWidth, h: img.naturalHeight })
              img.onerror = () => resolveImg({ src, ok: false, w: 0, h: 0 })
              img.src = src
            }),
        ),
      )

      return { laCarolina, gualba1994, chukotka, imgChecks }
    })

    assert.equal(corsErrors.length, 0, `CORS console errors in Chrome: ${corsErrors.join('; ')}`)
    assert.ok(out.laCarolina.before.length >= 2 && out.laCarolina.after.length >= 2)
    assert.ok(out.gualba1994.before.length >= 1 && out.gualba1994.after.length >= 1)
    assert.ok(out.chukotka.before.length >= 1 && out.chukotka.after.length >= 1)
    for (const ic of out.imgChecks) {
      assert.ok(ic.ok && ic.w > 0 && ic.h > 0, `browser <img> failed to load: ${ic.src}`)
    }

    // Real Chrome offline mode test.
    await context.setOffline(true)
    const offlineRejected = await page.evaluate(async () => {
      const mod = await import('/sceneSearch.js')
      mod.clearSceneSearchCache()
      try {
        await mod.searchScenes({ lon: -3.618921, lat: 38.280544, start: '2025-09-10', end: '2025-09-10' })
        return { rejected: false }
      } catch (err) {
        return { rejected: true, message: String(err?.message || err) }
      }
    })
    assert.ok(offlineRejected.rejected, 'Chrome offline mode must reject searchScenes')

    results.browser = {
      origin: pageUrl,
      corsErrors: 0,
      laCarolinaCounts: [out.laCarolina.before.length, out.laCarolina.after.length],
      gualba1994Counts: [out.gualba1994.before.length, out.gualba1994.after.length],
      chukotkaCounts: [out.chukotka.before.length, out.chukotka.after.length],
      imgChecks: out.imgChecks,
      offlineRejected,
    }
    console.log(
      `  PASS  Chrome cross-origin (${pageUrl}): 0 CORS errors, ${out.imgChecks.length}/${out.imgChecks.length} <img> decoded, offline rejected (${offlineRejected.message})`,
    )
  } finally {
    await browser.close()
    server.close()
  }
}

// ============================================================================
// RUN ALL & WRITE CACHE REPORT
// ============================================================================

try {
  await runUnitTests()
  if (!OFFLINE_ONLY) {
    await runLiveTests()
    if (RUN_BROWSER) await runBrowserCheck()
  }

  mkdirSync(CACHE_OUT, { recursive: true })
  writeFileSync(resolve(CACHE_OUT, 'report.json'), JSON.stringify(results, null, 2) + '\n')

  const md = [
    '# Scene search verification report',
    '',
    `- Executed: \`${results.ranAt}\``,
    `- Node: \`${results.node}\``,
    `- Offline-only mode: \`${results.offlineOnly}\``,
    `- Unit tests passed: **${results.unit.length}**`,
    `- Live wildfire cases passed: **${results.live.length}**`,
    `- Direct HTTP/CORS asset checks passed: **${results.assetChecks.length}**`,
    `- Real Chrome cross-origin check: **${results.browser ? `PASS (0 CORS errors, ${results.browser.imgChecks.length}/${results.browser.imgChecks.length} <img> decoded, offline rejected)` : 'skipped'}**`,
    '',
    ...(results.live.length
      ? [
          '## Live cases',
          '',
          '| Case | Reqs | Time | Before (top 3) | After (top 3) |',
          '|---|---:|---:|---|---|',
          ...results.live.map((c) => {
            const fmt = (arr) =>
              arr.length
                ? arr.map((s) => `${s.time.slice(0, 10)} · ${s.platform} (${s.cloudPct ?? '?'}% tile)`).join('<br>')
                : '—'
            return `| ${c.name} | ${c.requests} | ${c.ms} ms | ${fmt(c.before)} | ${fmt(c.after)} |`
          }),
          '',
        ]
      : []),
    ...(results.assetChecks.length
      ? [
          '## Verified asset & viewer HTTP/CORS checks',
          '',
          '| Kind | Status | Latency | Bytes | ACAO | Content-Type | URL |',
          '|---|---:|---:|---:|---|---|---|',
          ...results.assetChecks.map(
            (a) =>
              `| ${a.kind} | ${a.status} | ${a.ms} ms | ${a.bytes} | \`${a.acao ?? 'none'}\` | \`${a.ct.split(';')[0]}\` | \`${a.url.slice(0, 90)}…\` |`,
          ),
          '',
        ]
      : []),
  ].join('\n')
  writeFileSync(resolve(CACHE_OUT, 'REPORT.md'), md)

  console.log(`\nALL CHECKS PASSED in ${elapsed()} (unit=${results.unit.length}, live=${results.live.length}, assets=${results.assetChecks.length}, browser=${results.browser ? 'ok' : 'skipped'}).`)
  console.log(`Saved report: ${resolve(CACHE_OUT, 'report.json')} and ${resolve(CACHE_OUT, 'REPORT.md')}`)
  process.exit(0)
} catch (err) {
  console.error('\nTEST FAILED:', err)
  process.exit(1)
}
