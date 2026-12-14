// End-to-end Playwright verification of the 9 expanded regional archives and unlocated records:
//   - Zero initial network footprint (layer OFF)
//   - Desktop & mobile activation, 9-source filter pills, lazy single-source load, country/area/year filters, layers
//   - Cluster expansion, point hover tooltips, pick card, 3D case view, layers & Illustrated fire, and Back navigation
//   - Search by official aliases, canonical IDs, and unlocated records (all 3 unlocated sources) with layer OFF
//   - Years & incomplete dates (year-only, undated, mixed, date-only, timestamp) without inventing dates
//   - Dossier cross-links to related records across registers (including GlobFire with year)
//
// Accepts absolute or relative ATLAS_DIST (default: dist) and reads expectations dynamically from the
// published manifest (never hardcoding positioned/unlocated totals and never requiring unpublished data).
// Uses in-memory Playwright route interception like atlas-test.mjs (no HTTP server).
import { chromium } from 'playwright'
import { mkdirSync, readFileSync, statSync, openSync, closeSync, readSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { resolve, sep } from 'node:path'
import assert from 'node:assert/strict'

const url = process.argv[2] || 'https://offline.invalid/fireline-atlas/'
const local = !process.argv[2]
const env = process.env
const dist = resolve(env.ATLAS_DIST || 'dist')
const dataRoot = env.VITE_DATA_BASE?.replace(/\/?$/, '/')
const owns = (u) => u.startsWith(url) || (!!dataRoot && u.startsWith(dataRoot))
const offlineRun = env.ATLAS_OFFLINE ? env.ATLAS_OFFLINE === '1' : local
const timeout = Number(env.ATLAS_TIMEOUT) || (env.CI ? 90000 : 45000)
const budget = Number(env.ATLAS_BUDGET) || 15 * 60000
const out = env.SCREENS || ''
if (out) mkdirSync(out, { recursive: true })

const started = Date.now()
const elapsed = () => ((Date.now() - started) / 1000).toFixed(1) + ' s'
let stage = 'reading published manifest'
const section = (name) => {
  stage = name
  console.log('--', name, '·', elapsed())
}
const watchdog = setTimeout(() => {
  console.error('Archive flow checks exceeded ' + budget / 1000 + ' s during "' + stage + '"')
  process.exit(1)
}, budget)
watchdog.unref()

function within(ms, work, what) {
  let timer
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(what + ' did not finish within ' + ms / 1000 + ' s')), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

const bytes = (p) => {
  const b = readFileSync(resolve(dist, 'atlas', p))
  return b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b
}
const read = (p) => JSON.parse(bytes(p))
const formatCount = (v) => v.toLocaleString('en-US')

// Derive all count expectations dynamically from the published expanded manifest.
const manifest = read('v2/expanded/index.json')
assert.equal(manifest.sources.length, 9, 'expected 9 regional archive sources in published manifest')
assert.ok(manifest.total > manifest.positioned, 'expected unlocated records in published manifest')
const bySource = Object.fromEntries(manifest.sources.map((s) => [s.id, s]))
const EXPECTED_PILL_LABELS = ['All 9', 'ICNF', 'NFDB', 'AU', 'MTBS', 'NIFC', 'FEDS', 'NBAC', 'CEMS', 'ICS-209']

section('launching Chrome' + (offlineRun ? ' · external services blocked' : ''))
const browser = await chromium.launch({
  channel: env.CHANNEL || 'chrome',
  args: [
    '--ignore-gpu-blocklist',
    '--disable-features=BackForwardCache',
    ...(process.platform === 'darwin'
      ? ['--use-angle=metal']
      : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage']),
  ],
})

const errors = []
const optional = /\/atlas\/(lab\/[^/]+\/spectral\.json|lab\/gofer\/[^/]+\/thermal\.json\.gz|days\/\d+\.bin|signals\/\d+\.bin)$/
const desktop = { width: 1440, height: 900 }
const mobile = { width: 390, height: 844 }

async function open(viewport, { offline = offlineRun } = {}) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', deviceScaleFactor: 1, acceptDownloads: true })
  const page = await context.newPage()
  page.setDefaultTimeout(timeout)
  const reqs = []
  await page.route('**/*', async (route) => {
    const u = route.request().url()
    const remote = dataRoot && u.startsWith(dataRoot)
    // Count requests on both hosted and intercepted runs, including worker
    // requests to a real data origin when ATLAS_LIVE_DATA is enabled.
    const prefix = remote ? dataRoot : url
    const rel = owns(u) ? new URL(u).pathname.slice(new URL(prefix).pathname.length) || 'index.html' : null
    if (rel !== null) reqs.push(rel)
    if (local && (u.startsWith(url) || (remote && !env.ATLAS_LIVE_DATA))) {
      const path = resolve(dist, rel)
      if (!path.startsWith(dist + sep)) return route.abort()
      const headers = remote ? { 'access-control-allow-origin': '*' } : undefined
      const r = route.request().headers().range?.match(/^bytes=(\d+)-(\d+)$/)
      if (r) {
        const size = statSync(path).size,
          start = Number(r[1]),
          end = Number(r[2])
        if (start > end || end >= size) return route.fulfill({ status: 416, headers })
        const body = Buffer.alloc(end - start + 1)
        const fd = openSync(path, 'r')
        try {
          assert.equal(readSync(fd, body, 0, body.length, start), body.length)
        } finally {
          closeSync(fd)
        }
        return route
          .fulfill({
            status: 206,
            body,
            headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'access-control-expose-headers': 'Content-Range' },
          })
          .catch(() => route.abort())
      }
      return route.fulfill({ path, headers }).catch(() => route.abort())
    }
    if (offline && /^https?:/.test(u) && !owns(u)) return route.abort()
    return route.continue()
  })
  page.on('pageerror', (e) => errors.push('pageerror (' + stage + '): ' + e.message))
  page.on('response', (r) => {
    if (r.status() >= 400 && owns(r.url()) && !optional.test(r.url())) errors.push(r.status() + ' ' + r.url() + ' (' + stage + ')')
  })
  return { page, reqs }
}

async function done(page) {
  await within(15000, page.context().close(), 'Closing page of "' + stage + '"').catch((e) => console.warn(e.message))
}

async function checkNoOverflow(page, label) {
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    label + ': no horizontal overflow',
  )
  if (out) await page.screenshot({ path: resolve(out, label + '.jpg'), quality: 82 })
}

const params = (page) => new URL(page.url()).searchParams
const mapReady = (page) => page.waitForFunction(() => window.__atlas?.map?.getLayer('replay-point') && !document.querySelector('.fa-boot'))
const caseReady = (page) => page.waitForFunction(() => document.querySelector('.fa-banner .pill') && !document.querySelector('.fa-opening'))

/** Search helper that clears first so stale results from a prior query are never read. */
async function runSearch(page, query, expectPattern) {
  const input = page.getByLabel('Search fires, places or IDs')
  await input.fill('')
  await page.waitForFunction(() => document.querySelectorAll('.fa-hit').length === 0)
  await input.fill(query)
  await page.waitForFunction(
    (src) => {
      const re = new RegExp(src, 'i')
      return [...document.querySelectorAll('.fa-hit')].some((el) => re.test(el.textContent ?? ''))
    },
    expectPattern.source,
  )
  return page.locator('.fa-hit').allInnerTexts()
}

let failure
try {
  // ---------------------------------------------------------------- 1. Desktop activation, 9-source pills, filters & layers
  section('desktop activation, 9 sources, filters and layers')
  {
    const { page, reqs } = await open(desktop)
    await page.goto(url)
    await mapReady(page)

    // Zero initial footprint for expanded archive
    assert.deepEqual(
      reqs.filter((r) => r.includes('v2/expanded')),
      [],
      'initial globe load must not fetch any expanded archive files',
    )
    const expChip = page.locator('.fa-chip.expanded')
    assert.equal(await expChip.getAttribute('aria-pressed'), 'false')
    assert.equal(await expChip.locator('b').innerText(), 'Hidden')
    assert.equal(await page.getByRole('group', { name: 'Regional archive sources' }).count(), 0)

    // Activate Regional archives
    await expChip.click()
    await page.waitForURL(/layers=.*expanded/)
    assert.equal(await expChip.getAttribute('aria-pressed'), 'true')
    const sourceGroup = page.getByRole('group', { name: 'Regional archive sources' })
    await sourceGroup.waitFor()
    assert.deepEqual(await sourceGroup.locator('button').allInnerTexts(), EXPECTED_PILL_LABELS)
    assert.equal(await sourceGroup.getByRole('button', { name: 'All 9', exact: true }).getAttribute('aria-pressed'), 'true')
    await page.waitForFunction(
      (want) => document.querySelector('.fa-chip.expanded b')?.textContent === want,
      formatCount(manifest.positioned),
    )
    await page.waitForFunction(
      () => window.__atlas.map.queryRenderedFeatures({ layers: ['expanded-cluster', 'expanded-point'] }).length > 0,
    )
    await checkNoOverflow(page, 'desktop-expanded-all9')

    // Filter to CEMS only -> multi-select CEMS + NBAC -> deselect NBAC -> deselect CEMS back to All 9
    await sourceGroup.getByRole('button', { name: 'CEMS', exact: true }).click()
    await page.waitForURL(/sources=cems(?:&|$)/)
    assert.equal(await sourceGroup.getByRole('button', { name: 'CEMS', exact: true }).getAttribute('aria-pressed'), 'true')
    assert.equal(await sourceGroup.getByRole('button', { name: 'All 9', exact: true }).getAttribute('aria-pressed'), 'false')
    assert.match(await expChip.innerText(), /· 1\/9/)
    await page.waitForFunction(
      (want) => document.querySelector('.fa-chip.expanded b')?.textContent === want,
      formatCount(bySource.cems.positioned),
    )

    await sourceGroup.getByRole('button', { name: 'NBAC', exact: true }).click()
    await page.waitForURL(/sources=cems,nbac(?:&|$)/)
    assert.match(await expChip.innerText(), /· 2\/9/)
    await page.waitForFunction(
      (want) => document.querySelector('.fa-chip.expanded b')?.textContent === want,
      formatCount(bySource.cems.positioned + bySource.nbac.positioned),
    )

    // Country & minimum area filters on CEMS
    await sourceGroup.getByRole('button', { name: 'NBAC', exact: true }).click()
    await page.waitForURL(/sources=cems(?:&|$)/)
    await page.getByRole('combobox', { name: 'Country', exact: true }).selectOption('ES')
    await page.waitForURL(/country=ES/)
    await page.waitForFunction(
      (max) => {
        const n = Number((document.querySelector('.fa-chip.expanded b')?.textContent ?? '').replace(/,/g, ''))
        return Number.isFinite(n) && n > 0 && n < max
      },
      bySource.cems.positioned,
    )
    const cemsEs = Number(await expChip.locator('b').innerText())
    await page.getByRole('combobox', { name: 'Minimum area', exact: true }).selectOption('1000')
    await page.waitForURL(/min=1000/)
    await page.waitForFunction(
      (prev) => {
        const n = Number((document.querySelector('.fa-chip.expanded b')?.textContent ?? '').replace(/,/g, ''))
        return Number.isFinite(n) && n > 0 && n <= prev
      },
      cemsEs,
    )
    await page.getByRole('combobox', { name: 'Minimum area', exact: true }).selectOption('0')
    await page.getByRole('combobox', { name: 'Country', exact: true }).selectOption('')
    await sourceGroup.getByRole('button', { name: 'All 9', exact: true }).click()
    await page.waitForFunction(() => !new URLSearchParams(location.search).has('sources'))
    await page.waitForFunction(
      (want) => document.querySelector('.fa-chip.expanded b')?.textContent === want,
      formatCount(manifest.positioned),
    )

    // Turn Regional archives OFF -> pills disappear & expanded features clear -> turn ON again
    await expChip.click()
    await page.waitForFunction(() => !new URLSearchParams(location.search).get('layers')?.split(',').includes('expanded'))
    assert.equal(await sourceGroup.count(), 0)
    await page.waitForFunction(
      () => window.__atlas.map.queryRenderedFeatures({ layers: ['expanded-cluster', 'expanded-point'] }).length === 0,
    )
    await expChip.click()
    await sourceGroup.waitFor()
    await page.waitForFunction(
      () => window.__atlas.map.queryRenderedFeatures({ layers: ['expanded-cluster', 'expanded-point'] }).length > 0,
    )

    // Historical pre-2000 year filter (ICNF 1975) & clearing All years without polluting gy=1975
    await page.goto(url + '?layers=expanded&sources=icnf&year=1975')
    await mapReady(page)
    await page.waitForFunction(() => {
      const n = Number((document.querySelector('.fa-chip.expanded b')?.textContent ?? '').replace(/,/g, ''))
      return Number.isFinite(n) && n > 0
    })
    assert.match(await page.locator('.fa-years-h').innerText(), /1975/)
    await page.locator('.fa-years-h button', { hasText: 'All years' }).click()
    await page.waitForFunction(() => !new URLSearchParams(location.search).has('year'))
    assert.equal(params(page).get('gy'), null, 'clearing pre-2000 archive year must not set an invalid GlobFire gy')
    await done(page)
  }

  // ---------------------------------------------------------------- 2. Lazy single-source load & worker sync
  section('lazy single-source load and worker sync')
  {
    const { page, reqs } = await open(desktop)
    await page.goto(url + '?layers=expanded&sources=nbac')
    await mapReady(page)
    await page.waitForFunction(
      (want) => document.querySelector('.fa-chip.expanded b')?.textContent === want,
      formatCount(bySource.nbac.positioned),
    )
    const fetchedBins = reqs.filter((r) => r.includes('v2/expanded/points/'))
    assert.deepEqual(fetchedBins, ['atlas/v2/expanded/points/nbac.bin'], 'single-source URL must fetch only that source binary')

    // Concurrently load CEMS + ICNF + GlobFire event layer and verify coordinates stay mapped to right records
    await page.goto(url + '?layers=expanded&sources=cems&at=-0.6115,40.0768,13.5')
    await mapReady(page)
    await page.waitForFunction(() => window.__atlas.map.queryRenderedFeatures({ layers: ['expanded-point'] }).length > 0)
    await page.getByRole('group', { name: 'Regional archive sources' }).getByRole('button', { name: 'ICNF', exact: true }).click()
    await page.locator('.fa-chip.event').click()
    await page.waitForFunction(() => document.querySelector('.fa-chip.event')?.getAttribute('aria-pressed') === 'true')
    await page.waitForTimeout(800)
    const names = await page.evaluate(() =>
      window.__atlas.map.queryRenderedFeatures({ layers: ['expanded-point'] }).map((f) => f.properties.name),
    )
    assert.ok(names.length > 0 && names.every((n) => n === 'Villanueva de Viver'), 'expanded features must stay synchronized with their coordinates')
    await done(page)
  }

  // ---------------------------------------------------------------- 3. Desktop cluster expand, pick, 3D, layers & Back
  section('desktop cluster expand, pick, 3D, layers and back')
  {
    const { page } = await open(desktop)

    // Cluster click expands zoom
    await page.goto(url + '?layers=expanded&sources=icnf&at=-8.0,39.8,6.2')
    await mapReady(page)
    await page.waitForFunction(() => window.__atlas.map.queryRenderedFeatures({ layers: ['expanded-cluster'] }).length > 0)
    const z0 = await page.evaluate(() => window.__atlas.map.getZoom())
    const cl = await page.evaluate(() => {
      const m = window.__atlas.map
      const c = m.getCanvas().getBoundingClientRect()
      const f = m.queryRenderedFeatures({ layers: ['expanded-cluster'] })[0]
      const p = m.project(f.geometry.coordinates)
      return { x: c.left + p.x, y: c.top + p.y }
    })
    await page.mouse.click(cl.x, cl.y)
    await page.waitForFunction((before) => window.__atlas.map.getZoom() > before + 0.8, z0)

    // Pick CEMS point -> hover tooltip -> pick card -> Open in 3D -> Back (gy must NOT be polluted!)
    await page.goto(url + '?layers=replay,scar,event,expanded&sources=cems&at=-0.6115,40.0768,13.5')
    await mapReady(page)
    await page.waitForFunction(() => document.querySelector('.fa-chip.event em')?.textContent?.includes('2025'))
    await page.waitForFunction(() => window.__atlas.map.queryRenderedFeatures({ layers: ['expanded-point'] }).length > 0)
    const cemsPt = await page.evaluate(() => {
      const m = window.__atlas.map
      const c = m.getCanvas().getBoundingClientRect()
      const f = m.queryRenderedFeatures({ layers: ['expanded-point'] })[0]
      const p = m.project(f.geometry.coordinates)
      return { x: c.left + p.x, y: c.top + p.y }
    })
    await page.mouse.move(cemsPt.x, cemsPt.y)
    await page.locator('.fa-tip').waitFor()
    assert.match(await page.locator('.fa-tip').innerText(), /Villanueva de Viver[\s\S]*National and regional archives/)
    await page.mouse.click(cemsPt.x, cemsPt.y)
    await page.waitForURL(/pick=EMSR656_/)
    await page.locator('.fa-selected h2').waitFor()
    assert.equal(params(page).get('gy'), null, 'picking an expanded record must not set gy')
    assert.match(await page.locator('.fa-selected').innerText(), /Mapped perimeter/i)
    await page.locator('.fa-selected').getByRole('button', { name: /Open in 3D/ }).click()
    await page.waitForURL(/case=EMSR656_/)
    await caseReady(page)
    assert.equal(params(page).get('gy'), null, 'opening an expanded record in 3D must not set gy')
    await page.waitForFunction(() => window.__atlas.map.queryRenderedFeatures({ layers: ['case-scar'] }).length > 0)
    await page.getByRole('button', { name: 'Back to the atlas' }).click()
    await page.locator('.fa-panel').waitFor()
    assert.equal(params(page).get('case'), null)
    assert.equal(params(page).get('gy'), null, 'returning from an expanded record must preserve GlobFire year')
    assert.match(await page.locator('.fa-chip.event em').innerText(), /2025/)

    // Pick FEDS record (empty country) -> no leading dot in .fa-meta -> Close record clears pick
    await page.goto(url + '?pick=' + encodeURIComponent('feds-BorealNA|10002.0|2026-07-18T00:00:00'))
    await mapReady(page)
    await page.locator('.fa-selected h2').waitFor()
    const fedsMeta = (await page.locator('.fa-selected .fa-meta').innerText()).trim()
    assert.ok(!fedsMeta.startsWith('·'), 'FEDS pick card metadata must not start with dangling dot: ' + fedsMeta)
    assert.match(fedsMeta, /18 Jul 2026/)
    await page.getByRole('button', { name: 'Close record' }).click()
    await page.waitForFunction(() => !new URLSearchParams(location.search).has('pick'))
    await page.locator('.fa-selected').waitFor({ state: 'detached' })
    assert.equal(await page.locator('.fa-selected').count(), 0)

    // Case layers + Illustrated fire + 2D/3D + basemap toggle on MTBS polygon
    await page.goto(url + '?case=mtbs-414')
    await caseReady(page)
    await page.waitForFunction(() => window.__atlas.map.queryRenderedFeatures({ layers: ['case-scar'] }).length > 0)
    const perimLayer = page.locator('.fa-right label.layer', { hasText: 'Mapped perimeter' })
    await perimLayer.locator('input[type=checkbox]').uncheck()
    assert.equal(await page.evaluate(() => window.__atlas.map.getLayoutProperty('case-scar', 'visibility')), 'none')
    await perimLayer.locator('input[type=checkbox]').check()
    assert.equal(await page.evaluate(() => window.__atlas.map.getLayoutProperty('case-scar', 'visibility')), 'visible')
    await page.getByRole('button', { name: 'Illustrative flames', exact: true }).click()
    await page.waitForFunction(
      () => window.__atlas.fx.enabled && window.__atlas.map.getLayer('case-fx-ground') && window.__atlas.map.getLayer('case-fx-flames'),
    )
    assert.equal(await page.evaluate(() => window.__atlas.fx.broken), false)
    await page.getByRole('button', {name:'Turn off the illustrated fire'}).click()
    await page.waitForFunction(() => !window.__atlas.fx.enabled && !window.__atlas.map.getLayer('case-fx-flames'))
    await page.getByRole('button', { name: '2D' }).click()
    await page.getByRole('button', { name: '3D', exact: true }).click()

    // Located point-only record (ICS-209 MINTO): pick -> Open record -> sel-point -> Back
    await page.goto(url + '?pick=1999_AK-AIC-B251_MINTO')
    await mapReady(page)
    await page.locator('.fa-selected h2').waitFor()
    assert.match(await page.locator('.fa-selected').innerText(), /Location only/i)
    await page.locator('.fa-selected').getByRole('button', { name: /Open record/ }).click()
    await page.waitForURL(/case=1999_AK-AIC-B251_MINTO/)
    await caseReady(page)
    assert.match(await page.locator('.fa-banner .pill').first().innerText(), /Location only · no outline published/)
    await page.waitForFunction(() => window.__atlas.map.queryRenderedFeatures({ layers: ['sel-point'] }).length > 0)
    await page.getByRole('button', { name: 'Back to the atlas' }).click()
    await page.locator('.fa-panel').waitFor()
    await done(page)
  }

  // ---------------------------------------------------------------- 4. Search with aliases & unlocated records (layer OFF)
  section('search with aliases and unlocated records (layer OFF)')
  {
    const { page, reqs } = await open(desktop)
    await page.goto(url)
    await mapReady(page)

    const aliasProbes = [
      ['AT114103', /Borba[\s\S]*Portugal/],
      ['2014070010604', /Borba[\s\S]*Portugal/],
      ['BC-2004-C10175', /BC-2004-C10175[\s\S]*Canada/],
      ['FB511', /FB511[\s\S]*Australia/],
      ['UT4176411148820121004', /HELLS HOLLOW[\s\S]*United States/],
      ['2022-WAPCS-000256', /PULLEN CREEK[\s\S]*United States/],
      ['EFB046E9-CE8C-4DE6-87A7-E824C33AE187', /PULLEN CREEK[\s\S]*United States/],
      ['10002', /BorealNA #10002/],
      ['2025_1', /NBAC 2025_1/],
      ['EMSR656', /Villanueva de Viver[\s\S]*Spain/],
      ['AK-AIC-B251', /MINTO[\s\S]*Location/],
      // All 3 sources with unlocated records
      ['AZ-PHD-y760', /SHIRTTAIL[\s\S]*Record only/],
      ['2021-SDBKF-210730', /Bennett Canyon[\s\S]*Record only/],
      ['feds-BorealNA|10396.0|2026-08-09T00:00:00', /BorealNA #10396[\s\S]*Record only/],
    ]
    for (const [q, rx] of aliasProbes) {
      const hits = await runSearch(page, q, rx)
      assert.ok(hits.some((h) => rx.test(h)), `Search "${q}" missed expected pattern ${rx}`)
    }
    // Ranking guard: Monchique replay leads
    const monchiqueHits = await runSearch(page, 'Monchique', /dated maps/i)
    assert.match(monchiqueHits[0], /dated maps|3D reconstruction/i, 'Monchique replay must outrank regional archive place matches')

    // Zero point binaries fetched during search
    assert.deepEqual(
      reqs.filter((r) => r.includes('v2/expanded/points/')),
      [],
      'search with Regional archives OFF must never download points/*.bin',
    )

    const beforeUnlocated = await page.locator('.fa-map').boundingBox()
    // Choose unlocated record from search -> WithoutLocation + rich dossier -> Back restores map canvas
    await runSearch(page, 'feds-BorealNA|10396.0|2026-08-09T00:00:00', /BorealNA #10396[\s\S]*Record only/)
    await page.locator('.fa-hit').first().click()
    await page.waitForURL(/case=feds-BorealNA/)
    await page.locator('.fd-unlocated .fd[data-rich=true]').waitFor()
    assert.match(await page.locator('.fd-unlocated > p').innerText(), /No valid coordinates/)
    assert.equal(await page.locator('.fd-unlocated [data-section]').count(), 14)
    await checkNoOverflow(page, 'desktop-unlocated-feds')
    await page.getByRole('button', { name: 'Back to the atlas' }).click()
    await page.locator('.fa-panel').waitFor()
    assert.ok(beforeUnlocated.width >= 760 && beforeUnlocated.height >= 500)
    await restored(page, beforeUnlocated)

    // Direct open of all 3 unlocated sources (EN / ES / PT) + ?pick= on unlocated record
    await page.goto(url + '?case=1999_AZ-PHD-Y760_SHIRTTAIL&lang=es')
    await page.locator('.fd-unlocated .fd[data-rich=true]').waitFor()
    assert.match(await page.locator('.fd-unlocated > p').innerText(), /Sin coordenadas válidas/)

    await page.goto(url + '?case=nifc-09e60272-f109-4631-8a4d-faa2778fcfbe&lang=pt')
    await page.locator('.fd-unlocated .fd[data-rich=true]').waitFor()
    assert.match(await page.locator('.fd-unlocated > p').innerText(), /Sem coordenadas válidas/)

    await page.goto(url + '?pick=1999_AZ-PHD-Y760_SHIRTTAIL')
    await mapReady(page)
    await page.locator('.fa-selected h2').waitFor()
    const unlocCard = await page.locator('.fa-selected').innerText()
    assert.match(unlocCard, /Record only/i)
    assert.match(unlocCard, /Position[\s\S]*Unavailable/i)
    await page.locator('.fa-selected').getByRole('button', { name: /Open record/ }).click()
    await page.locator('.fd-unlocated .fd[data-rich=true]').waitFor()
    await done(page)
  }

  // ---------------------------------------------------------------- 5. Years & incomplete dates without inventing dates
  section('years and incomplete dates without inventing dates')
  {
    const { page } = await open(desktop)
    const dateCases = [
      { id: 'pt-icnf-ardida_1975_1989-1', want: /1975/, forbid: /1 Jan 1975|1975-01-01|Invalid Date|NaN/i },
      { id: 'nbac-2025_108-112', want: /2025/, forbid: /1 Jan 2025|2025-01-01|Invalid Date|NaN/i },
      { id: '2000_ID-CWF-18505_FROG LAKE', want: /2000 – 4 Sept? 2000/, forbid: /1 Jan 2000|2000-01-01|Invalid Date|NaN/i },
      { id: 'au-v4-1', want: /Undated/, forbid: /1970|Invalid Date|NaN/i },
      { id: 'ca-NFDB_poly_1972to2020_20250630-34069', want: /Undated/, forbid: /1970|Invalid Date|NaN/i },
      { id: 'mtbs-414', want: /4 Oct 2012/, forbid: /00:00|Invalid Date|NaN/i },
    ]
    for (const tc of dateCases) {
      await page.goto(url + '?case=' + encodeURIComponent(tc.id) + '&tool=dossier')
      await caseReady(page)
      await page.locator('.fd[data-rich=true]').waitFor()
      const topbar = await page.locator('.fa-case-title').innerText()
      const banner = await page.locator('.fa-banner .pill').first().innerText()
      const bottom = await page.locator('.fa-bottom').innerText().catch(() => '')
      await page.locator('.fd [data-section=timeline] summary').click()
      const timeline = await page.locator('.fd [data-section=timeline]').innerText()
      if (tc.id === 'pt-icnf-ardida_1975_1989-1') assert.match(timeline, /\b1975\b/)
      assert.doesNotMatch(topbar, /(?:^|\n)\s*·|·\s*$/)
      for (const txt of [topbar, banner, bottom, timeline]) {
        assert.equal(tc.forbid.test(txt), false, `${tc.id} invented/invalid date in: ${txt}`)
      }
      assert.match(topbar + ' ' + bottom, tc.want, `${tc.id} missing expected date ${tc.want}`)
    }

    // Hover tip over undated CA point shows "Undated" (never a dangling "· ")
    await page.goto(url + '?layers=expanded&sources=ca&at=-132.9220,66.0002,13.5')
    await mapReady(page)
    await page.waitForFunction(() =>
      window.__atlas.map.queryRenderedFeatures({ layers: ['expanded-point'] }).some((f) => f.properties.name.includes('YT-9990-999009012')),
    )
    const caPt = await page.evaluate(() => {
      const m = window.__atlas.map
      const c = m.getCanvas().getBoundingClientRect()
      const f = m.queryRenderedFeatures({ layers: ['expanded-point'] }).find((x) => x.properties.name.includes('YT-9990-999009012'))
      const p = m.project(f.geometry.coordinates)
      return { x: c.left + p.x, y: c.top + p.y }
    })
    await page.mouse.move(caPt.x, caPt.y)
    await page.locator('.fa-tip').waitFor()
    const tip = await page.locator('.fa-tip').innerText()
    assert.match(tip, /YT-9990-999009012[\s\S]*Undated · 50 ha · National and regional archives/)
    await done(page)
  }

  // ---------------------------------------------------------------- 6. Dossier links to related records (incl. GlobFire w/ year)
  section('dossier links to related records including GlobFire with year')
  {
    const { page } = await open(desktop)

    // Expanded ICNF -> GlobFire 2019/16520102 (with gy=2019) -> back to ICNF (gy cleared)
    await page.goto(url + '?case=pt-icnf-ardida_2019-78652&tool=dossier')
    await page.locator('.fd[data-rich=true]').waitFor()
    await page.locator('.fd-links summary').click()
    await page.locator('.fd-links button', { hasText: '2019/16520102' }).click()
    await page.waitForURL((u) => u.searchParams.get('case') === '16520102' && u.searchParams.get('gy') === '2019')
    await page.waitForFunction(() => document.querySelector('.fa-case-title b')?.textContent === 'GlobFire #16520102')
    await caseReady(page)
    await page.locator('.fd[data-rich=true]').waitFor()
    await page.waitForFunction(
      () => window.__atlas.map.queryRenderedFeatures({ layers: ['case-scar'] }).length > 0 || !!window.__atlas.map.getLayer('case-mask'),
    )
    await page.locator('.fd-links summary').click()
    await page.locator('.fd-links button', { hasText: 'pt-icnf-ardida_2019-78652' }).click()
    await page.waitForURL((u) => u.searchParams.get('case') === 'pt-icnf-ardida_2019-78652' && !u.searchParams.has('gy'))
    await page.locator('.fd[data-rich=true]').waitFor()

    // Additional cross-register hops: AU -> GlobFire 2014, MTBS -> GlobFire 2011, EFFIS -> CEMS, ICS-209 -> GOFER, GOFER -> ICS-209
    const hops = [
      { from: 'au-v4-119186', btn: '2014/11642243', caseId: '11642243', gy: '2014', title: /GlobFire #11642243/ },
      { from: 'mtbs-4048', btn: '2011/9413736', caseId: '9413736', gy: '2011', title: /GlobFire #9413736/ },
      { from: 'effis-243884', btn: 'EMSR760_AOI03_DEL_PRODUCT_v1', caseId: 'EMSR760_AOI03_DEL_PRODUCT_v1', gy: null, title: /Regiao Centro/i },
      { from: '2020_11801418_SQF COMPLEX', btn: 'gofer-2020-sqf-complex', caseId: 'gofer-2020-sqf-complex', gy: null, title: /SQF/i },
      { from: 'gofer-2020-bobcat', btn: '2020_11951011_BOBCAT', caseId: '2020_11951011_BOBCAT', gy: null, title: /BOBCAT/i },
    ]
    for (const h of hops) {
      await page.goto(url + '?case=' + encodeURIComponent(h.from) + '&tool=dossier')
      await page.locator('.fd[data-rich=true]').waitFor()
      await page.locator('.fd-links summary').click()
      await page.locator('.fd-links button', { hasText: h.btn }).click()
      await page.waitForURL((u) => u.searchParams.get('case') === h.caseId && u.searchParams.get('gy') === h.gy)
      await page.waitForFunction((src) => new RegExp(src, 'i').test(document.querySelector('.fa-case-title b')?.textContent ?? ''), h.title.source)
      await page.locator('.fd[data-rich=true]').waitFor()
    }
    await done(page)
  }

  // ---------------------------------------------------------------- 7. Mobile end-to-end flows
  section('mobile activation, source filters, pick/3D, unlocated search, dates and dossier links')
  {
    const { page, reqs } = await open(mobile)
    await page.goto(url)
    await mapReady(page)
    assert.deepEqual(
      reqs.filter((r) => r.includes('v2/expanded')),
      [],
      'mobile initial load must not fetch expanded archive files',
    )

    // Open mobile sheet, activate Regional archives, filter sources
    await page.locator('.fa-sheet-h').click()
    await page.locator('.fa-sheet.open').waitFor()
    await page.locator('.fa-chip.expanded').click()
    const sourceGroup = page.getByRole('group', { name: 'Regional archive sources' })
    await sourceGroup.waitFor()
    await page.waitForFunction(
      (want) => document.querySelector('.fa-chip.expanded b')?.textContent === want,
      formatCount(manifest.positioned),
    )
    await checkNoOverflow(page, 'mobile-expanded-all9')

    await sourceGroup.getByRole('button', { name: 'NBAC', exact: true }).click()
    await page.waitForURL(/sources=nbac(?:&|$)/)
    await page.waitForFunction(
      (want) => document.querySelector('.fa-chip.expanded b')?.textContent === want,
      formatCount(bySource.nbac.positioned),
    )

    const beforeMobile = await page.locator('.fa-map').boundingBox()
    // Collapse sheet -> mobile search by alias (2014070010604 -> Borba) -> auto-opens sheet with Selected card -> Open in 3D -> Back
    await page.locator('.fa-sheet-h').click()
    await page.waitForFunction(() => !document.querySelector('.fa-sheet.open'))
    await page.getByRole('button', { name: 'Search fires' }).click()
    await runSearch(page, '2014070010604', /Borba/)
    await page.locator('.fa-hit').first().click()
    await page.waitForURL(/pick=pt-icnf-ardida_2014-65198/)
    await page.locator('.fa-sheet.open .fa-selected h2').waitFor()
    assert.equal(await page.locator('.fa-selected').isVisible(), true, 'mobile pick must reveal Selected card inside sheet')
    await page.locator('.fa-selected').getByRole('button', { name: /Open in 3D/ }).click()
    await page.waitForURL(/case=pt-icnf-ardida_2014-65198/)
    await caseReady(page)
    assert.equal(params(page).get('gy'), null, 'mobile Open in 3D of expanded record must not pollute gy')
    await checkNoOverflow(page, 'mobile-expanded-3d')
    await page.getByRole('button', { name: 'Back to the atlas' }).click()
    await page.locator('.fa-sheet').waitFor()
    assert.equal(params(page).get('case'), null)

    // Mobile search for unlocated record by alias -> WithoutLocation -> Back restores map
    await page.getByRole('button', { name: 'Search fires' }).click()
    await runSearch(page, 'AZ-PHD-y760', /SHIRTTAIL[\s\S]*Record only/)
    await page.locator('.fa-hit').first().click()
    await page.waitForURL(/case=1999_AZ-PHD-Y760_SHIRTTAIL/)
    await page.locator('.fd-unlocated .fd[data-rich=true]').waitFor()
    await checkNoOverflow(page, 'mobile-unlocated')
    await page.getByRole('button', { name: 'Back to the atlas' }).click()
    await page.locator('.fa-sheet').waitFor()
    assert.ok(beforeMobile.width >= 350 && beforeMobile.height >= 250)
    await restored(page, beforeMobile)

    // Mobile dossier link to GlobFire with year + incomplete date checks
    await page.goto(url + '?case=pt-icnf-ardida_2019-78652&tool=dossier')
    await page.locator('.fa-psheet .fd[data-rich=true]').waitFor()
    await page.locator('.fa-psheet .fd-links summary').click()
    await page.locator('.fa-psheet .fd-links button', { hasText: '2019/16520102' }).click()
    await page.waitForURL((u) => u.searchParams.get('case') === '16520102' && u.searchParams.get('gy') === '2019')
    await page.waitForFunction(() => document.querySelector('.fa-case-title b')?.textContent === 'GlobFire #16520102')
    await page.locator('.fa-psheet .fd[data-rich=true]').waitFor()
    await checkNoOverflow(page, 'mobile-dossier-globfire')

    await page.goto(url + '?case=pt-icnf-ardida_1975_1989-1')
    await caseReady(page)
    assert.match(await page.locator('.fa-banner .pill').first().innerText(), /1975/)
    assert.equal(/1 Jan 1975|Invalid Date|NaN/i.test(await page.locator('.fa-banner').innerText()), false)

    await page.goto(url + '?case=au-v4-1')
    await caseReady(page)
    assert.match(await page.locator('.fa-banner .pill').first().innerText(), /Undated/)
    assert.equal(/1970|Invalid Date|NaN/i.test(await page.locator('.fa-banner').innerText()), false)
    await done(page)
  }

  section('responses and page errors')
  assert.deepEqual(errors, [])
} catch (e) {
  failure = e
} finally {
  if (errors.length) console.error(errors)
  await within(20000, browser.close(), 'Closing Chrome').catch((e) => console.warn(e.message))
}
clearTimeout(watchdog)
if (failure) {
  console.error('Archive flow checks failed during "' + stage + '" after ' + elapsed())
  console.error(failure)
} else console.log('Archive flow checks passed · ' + elapsed())
await Promise.all([process.stdout, process.stderr].map((stream) => new Promise((resolveDone) => stream.write('', resolveDone))))
process.exit(failure ? 1 : 0)

// The plate has real side margins and an independent mobile sheet.
// Check the entire map cell and the current WebGL backing viewport.
async function restored(page, before) {
  await page.waitForFunction(({width,height}) => {
    const el = document.querySelector('.fa-map')
    const canvas = el?.querySelector('canvas')
    if (!canvas) return false
    const c = canvas.getBoundingClientRect(), box = el.getBoundingClientRect()
    return box.width >= width - 1 && box.height >= height - 1 &&
      ['x','y','width','height'].every(k=>Math.abs(c[k]-box[k])<=1) &&
      canvas.width >= c.width-1 && canvas.height >= c.height-1
  },before)
}
