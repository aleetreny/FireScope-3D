// Reproducible verification for regional orthophoto coverage (Madeira DROTe 2023,
// DGT Continental Portugal, IGN France, USGS NAIP) and HTTP 200 empty/partial/fault controls.
//
// Usage (from frontend/, with isolated build + read-only staged data):
//   ATLAS_DIST=../data/cache/ortho-qa/<build>/client \
//   ATLAS_DATA=/path/to/data/cache/staged \
//   QA_OUT=../data/cache/ortho-qa/sim \
//   node scripts/qa/chrome-run.mjs scripts/qa/ortho-verify.mjs
//
// Add LIVE=1 to verify real upstream providers (desktop + mobile) and save comparison captures.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'

const root = resolve(import.meta.dirname, '../../..')
const defaultDataCache = existsSync(resolve(root, 'data/cache/staged'))
  ? resolve(root, 'data/cache')
  : resolve('/Users/alejandrotreny/Proyectos/fireline-atlas/data/cache')
const dist = resolve(process.env.ATLAS_DIST || root + '/frontend/dist')
const staged = resolve(process.env.ATLAS_DATA || defaultDataCache + '/staged')
const out = resolve(process.env.QA_OUT || root + '/data/cache/ortho-qa/run')
const live = process.env.LIVE === '1'
mkdirSync(out, { recursive: true })

const site = 'https://atlas.invalid/'
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))
const pin = readJson(dist + '/data-base.json')
assert.deepEqual(pin, readJson(root + '/infra/data-base.json'))
assert.equal(
  createHash('sha256')
    .update(readFileSync(staged + '/atlas/open/manifest.json.gz'))
    .digest('hex'),
  pin.manifestSha256,
)

const mirrors = [
  [site, dist],
  [pin.base, staged],
]
for (const [name, dir] of [
  ['effis', 'effis-lookup'],
  ['globfire', 'globfire-fast'],
]) {
  const spec = readJson(root + '/frontend/src/atlas/' + name + 'Lookup.json')
  const mirror =
    name === 'effis'
      ? process.env.EFFIS_MIRROR || defaultDataCache + '/' + dir + '/' + spec.parent
      : process.env.GLOBFIRE_MIRROR || defaultDataCache + '/' + dir + '/test'
  if (existsSync(mirror)) mirrors.push([new URL('../' + spec.edition + '/', pin.base).href, resolve(mirror)])
}
const passEdition = /PASS_EDITION = '(\w+)'/.exec(readFileSync(root + '/frontend/src/atlas/passes.ts', 'utf8'))[1]
const passMirror = resolve(process.env.PASS_MIRROR || defaultDataCache + '/losse/passes')
if (existsSync(passMirror)) mirrors.push([new URL('../' + passEdition + '/', pin.base).href, passMirror])

function bytes(file, range) {
  const size = statSync(file).size
  if (!range) return { path: file, size }
  const parts = range.match(/^bytes=(\d+)-(\d*)$/)
  if (!parts) return { status: 416, size: 0 }
  const start = +parts[1]
  const end = Math.min(size - 1, parts[2] ? +parts[2] : size - 1)
  if (start > end) return { status: 416, size: 0 }
  const fd = openSync(file, 'r')
  const body = Buffer.alloc(end - start + 1)
  try {
    assert.equal(readSync(fd, body, 0, body.length, start), body.length)
  } finally {
    closeSync(fd)
  }
  return { status: 206, body, size: body.length, contentRange: `bytes ${start}-${end}/${size}` }
}

const ORTHO_HOSTS = new Set([
  'irig-sig.madeira.gov.pt',
  'cartografia.dgterritorio.gov.pt',
  'www.ign.es',
  'data.geopf.fr',
  'basemap.nationalmap.gov',
])
const BASE_HOSTS = new Set(['tiles.maps.eox.at', 'tiles.mapterhorn.com', 's3.amazonaws.com'])

const link = (id, lang = 'es', extra = '') => `?case=${encodeURIComponent(id)}&lang=${lang}${extra}`

const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  args: [
    '--ignore-gpu-blocklist',
    '--disable-features=BackForwardCache',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
  ],
})

async function buildFixtures(page) {
  const raw = await page.evaluate(() => {
    const mk = (w, h, draw, type = 'image/png') => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const g = c.getContext('2d')
      draw(g, w, h)
      return c.toDataURL(type, 0.85).split(',')[1]
    }
    const textured = (seed, r0, g0, b0) =>
      mk(256, 256, (g, w, h) => {
        g.fillStyle = `rgb(${r0},${g0},${b0})`
        g.fillRect(0, 0, w, h)
        for (let y = 0; y < h; y += 8) {
          for (let x = 0; x < w; x += 8) {
            const v = ((x * 13 + y * 29 + seed * 17) % 48) - 24
            g.fillStyle = `rgb(${Math.max(0, Math.min(255, r0 + v))},${Math.max(0, Math.min(255, g0 + v))},${Math.max(0, Math.min(255, b0 + v))})`
            g.fillRect(x, y, 8, 8)
          }
        }
      })
    return {
      eox: textured(1, 78, 108, 66),
      orthoPng: textured(2, 92, 124, 74),
      orthoJpg: mk(
        256,
        256,
        (g, w, h) => {
          g.fillStyle = '#5c7c4a'
          g.fillRect(0, 0, w, h)
          for (let i = 0; i < 60; i++) {
            g.fillStyle = i % 2 ? '#8ca86c' : '#3d5432'
            g.fillRect((i * 37) % w, (i * 53) % h, 24, 18)
          }
        },
        'image/jpeg',
      ),
      dem: mk(256, 256, (g, w, h) => {
        // Terrarium ~600m: (600 + 32768) = 33368 -> R=130, G=88, B=0
        g.fillStyle = 'rgb(130,88,0)'
        g.fillRect(0, 0, w, h)
      }),
      transparentPng: mk(256, 256, () => {}),
      whiteJpg: mk(
        256,
        256,
        (g, w, h) => {
          g.fillStyle = '#ffffff'
          g.fillRect(0, 0, w, h)
        },
        'image/jpeg',
      ),
      blackPng: mk(256, 256, (g, w, h) => {
        g.fillStyle = '#000000'
        g.fillRect(0, 0, w, h)
      }),
    }
  })
  const outBuf = {}
  for (const [k, b64] of Object.entries(raw)) outBuf[k] = Buffer.from(b64, 'base64')
  outBuf.truncatedPng = outBuf.orthoPng.subarray(0, 20)
  return outBuf
}

async function createSession({ width = 1440, height = width < 600 ? 844 : 900, handler } = {}) {
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: width < 600,
    isMobile: width < 600,
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(15000)
  const env = { page, errors: [], hostCounts: new Map(), requests: [], handler: handler ?? (() => null) }
  page.on('pageerror', (e) => env.errors.push(e.message))
  if (live) {
    const started = new WeakMap()
    page.on('request', (req) => started.set(req, Date.now()))
    page.on('response', (res) => {
      try {
        const url = res.url()
        const { hostname } = new URL(url)
        if (!ORTHO_HOSTS.has(hostname) && !BASE_HOSTS.has(hostname)) return
        const ct = res.headers()['content-type'] ?? ''
        const ms = started.has(res.request()) ? Date.now() - started.get(res.request()) : 0
        if (res.status() === 200 && ct.startsWith('image/')) {
          env.hostCounts.set(hostname, (env.hostCounts.get(hostname) || 0) + 1)
        }
        env.requests.push({ hostname, url, status: res.status(), ms, ct, acao: res.headers()['access-control-allow-origin'] ?? null })
      } catch {
        /* ignore non-http URLs */
      }
    })
  }
  const fixtures = live ? null : await buildFixtures(page)
  env.fixtures = fixtures

  await page.context().route('**/*', async (route) => {
    const req = route.request()
    const url = req.url()
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'Content-Range,Accept-Ranges,Content-Length',
      'accept-ranges': 'bytes',
    }
    const mount = mirrors.find(([origin]) => url.startsWith(origin))
    const parsed = new URL(url)
    const { hostname } = parsed
    if (mount) {
      const path = decodeURIComponent(url.slice(mount[0].length).split('?')[0]) || 'index.html'
      const file = resolve(mount[1], path)
      if (!file.startsWith(mount[1] + sep) || !existsSync(file)) {
        return route.fulfill({ status: 404, headers })
      }
      const { size, contentRange, ...opts } = bytes(file, req.headers().range)
      if (contentRange) headers['content-range'] = contentRange
      return route.fulfill({ ...opts, headers })
    }
    const custom = await env.handler(url, parsed, fixtures, req)
    if (custom === 'continue') {
      const t0 = Date.now()
      try {
        const res = await route.fetch()
        const body = await res.body()
        const dt = Date.now() - t0
        env.hostCounts.set(hostname, (env.hostCounts.get(hostname) || 0) + (res.status() === 200 ? 1 : 0))
        env.requests.push({ hostname, url, status: res.status(), bytes: body.length, ms: dt, ct: res.headers()['content-type'] })
        return route.fulfill({ response: res, body })
      } catch {
        return route.abort()
      }
    }
    if (custom) {
      if (custom.ms) await wait(custom.ms)
      if (custom.abort) return route.abort()
      env.hostCounts.set(hostname, (env.hostCounts.get(hostname) || 0) + ((custom.status ?? 200) === 200 ? 1 : 0))
      env.requests.push({ hostname, url, status: custom.status ?? 200, bytes: custom.body?.length ?? 0, tag: custom.tag })
      return route.fulfill({
        status: custom.status ?? 200,
        body: custom.body ?? Buffer.alloc(0),
        contentType: custom.contentType ?? 'image/png',
        headers: { ...headers, ...(custom.headers || {}) },
      })
    }
    if (live) {
      if (hostname === 'tiles.openfreemap.org' || ORTHO_HOSTS.has(hostname) || BASE_HOSTS.has(hostname)) {
        return route.continue()
      }
      return route.abort()
    }
    // Deterministic local tile fixtures
    if (hostname === 'tiles.maps.eox.at') {
      env.hostCounts.set(hostname, (env.hostCounts.get(hostname) || 0) + 1)
      return route.fulfill({ status: 200, body: fixtures.eox, contentType: 'image/png', headers })
    }
    if (hostname === 'tiles.mapterhorn.com' || hostname === 's3.amazonaws.com') {
      env.hostCounts.set(hostname, (env.hostCounts.get(hostname) || 0) + 1)
      return route.fulfill({ status: 200, body: fixtures.dem, contentType: 'image/png', headers })
    }
    if (ORTHO_HOSTS.has(hostname)) {
      env.hostCounts.set(hostname, (env.hostCounts.get(hostname) || 0) + 1)
      env.requests.push({ hostname, url, status: 200, tag: 'default-ok' })
      const jpg = hostname === 'data.geopf.fr' || hostname === 'basemap.nationalmap.gov'
      return route.fulfill({
        status: 200,
        body: jpg ? fixtures.orthoJpg : fixtures.orthoPng,
        contentType: jpg ? 'image/jpeg' : 'image/png',
        headers,
      })
    }
    return route.abort()
  })
  return env
}

async function layerState(page) {
  return page.evaluate(() => {
    const map = window.__atlas?.map
    if (!map) return null
    const shown = (id) => {
      if (!map.getLayer(id)) return false
      if (map.getLayoutProperty(id, 'visibility') === 'none') return false
      const op = map.getPaintProperty(id, 'raster-opacity')
      if (typeof op === 'number') return op > 0
      return Array.isArray(op) && op[0] === 'interpolate'
    }
    return {
      zoom: map.getZoom(),
      satShown: shown('sat') || shown('sat-overview'),
      orthoOverviewShown: shown('regional-ortho-overview'),
      orthoDetailShown: shown('regional-ortho'),
      credit: document.querySelector('.fa-rortho-credit')?.textContent?.trim() ?? null,
      statusEl: document.querySelector('.fa-rortho-status')?.dataset?.status ?? null,
      statusText: document.querySelector('.fa-rortho-status')?.textContent?.trim() ?? null,
      controlText: document.querySelector('.fa-rortho')?.textContent?.trim() ?? null,
      tenMeterHint: document.body.innerText.includes('píxeles de 10 m') || document.body.innerText.includes('10 m pixels'),
    }
  })
}

async function openCase(page, id, lang = 'es', extra = '') {
  await page.goto(site + link(id, lang, extra), { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => !!document.querySelector('.fa-case-title') && !document.querySelector('.fa-opening'))
}

const report = { mode: live ? 'live' : 'simulated', timestamp: new Date().toISOString(), checks: [] }

async function record(name, fn) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  const t0 = Date.now()
  try {
    const detail = await fn()
    const item = { name, ok: true, ms: Date.now() - t0, detail }
    report.checks.push(item)
    console.log('PASS', name, JSON.stringify(detail))
  } catch (error) {
    const item = { name, ok: false, ms: Date.now() - t0, error: String(error?.message || error) }
    report.checks.push(item)
    console.error('FAIL', name, item.error)
  }
}

try {
  if (!live) {
    // 1. Camacha desktop + mobile + locales (ES, EN, PT)
    for (const [label, width, lang, expectPeriod] of [
      ['camacha-desktop-es', 1440, 'es', 'jun–oct 2023'],
      ['camacha-mobile-pt', 390, 'pt', 'jun–out 2023'],
      ['camacha-desktop-en', 1440, 'en', 'Jun–Oct 2023'],
    ]) {
      await record(label, async () => {
        const env = await createSession({ width })
        try {
          await openCase(env.page, 'effis-216098', lang)
          await env.page.locator('.fa-rortho-credit').waitFor({ state: 'visible' })
          const st = await layerState(env.page)
          assert.ok(env.hostCounts.get('irig-sig.madeira.gov.pt') > 0, 'Must request Madeira WMS')
          assert.equal(env.hostCounts.get('cartografia.dgterritorio.gov.pt') ?? 0, 0, 'Must not hit DGT continental')
          assert.match(st.credit, /DROTe/)
          assert.ok(st.orthoDetailShown || st.orthoOverviewShown)
          assert.equal(st.tenMeterHint, false, 'Must not show 10m-only hint when Madeira ortho covers record')
          if (width >= 1024) {
            await env.page.getByRole('tab', { name: /Capas|Layers|Camadas/i }).click().catch(() => {})
            const ctrl = await env.page.locator('.fa-rortho').innerText()
            assert.ok(ctrl.includes('10 cm'), `Expected 10 cm in control: ${ctrl}`)
            assert.ok(ctrl.includes(expectPeriod), `Expected ${expectPeriod} in control: ${ctrl}`)
          }
          // Toggle satellite -> map -> satellite via real UI controls (or basemap switch if visible)
          const mapBtn = env.page.getByRole('button', { name: /^(Mapa|Map)$/i }).first()
          if (await mapBtn.isVisible().catch(() => false)) {
            await mapBtn.click()
            await env.page.waitForFunction(() => !document.querySelector('.fa-rortho-credit'))
            await env.page.getByRole('button', { name: /^(Satélite|Satellite)$/i }).first().click()
            await env.page.locator('.fa-rortho-credit').waitFor({ state: 'visible' })
          }
          assert.deepEqual(env.errors, [])
          return { tiles: env.hostCounts.get('irig-sig.madeira.gov.pt'), zoom: +st.zoom.toFixed(2), credit: st.credit }
        } finally {
          await env.page.close()
        }
      })
    }

    // 2. HTTP 200 empty/blank/corrupt faults on Camacha + Retry recovery
    for (const faultKind of ['transparent-200', 'white-jpeg-200', 'black-png-200', 'xml-200', 'truncated-png-200', 'http-503']) {
      await record(`camacha-fault-${faultKind}`, async () => {
        let activeFault = faultKind
        const env = await createSession({
          handler: (url, parsed, fx) => {
            if (parsed.hostname !== 'irig-sig.madeira.gov.pt' || !activeFault) return null
            if (activeFault === 'transparent-200') return { status: 200, body: fx.transparentPng, contentType: 'image/png', tag: activeFault }
            if (activeFault === 'white-jpeg-200') return { status: 200, body: fx.whiteJpg, contentType: 'image/jpeg', tag: activeFault }
            if (activeFault === 'black-png-200') return { status: 200, body: fx.blackPng, contentType: 'image/png', tag: activeFault }
            if (activeFault === 'xml-200') return { status: 200, body: Buffer.from('<ServiceExceptionReport/>'), contentType: 'text/xml', tag: activeFault }
            if (activeFault === 'truncated-png-200') return { status: 200, body: fx.truncatedPng, contentType: 'image/png', tag: activeFault }
            if (activeFault === 'http-503') return { status: 503, body: Buffer.alloc(0), contentType: 'text/plain', tag: activeFault }
            return null
          },
        })
        try {
          await openCase(env.page, 'effis-216098', 'es')
          await env.page.locator('.fa-rortho-status[data-status="failed"]').waitFor({ state: 'visible' })
          const bad = await layerState(env.page)
          assert.equal(bad.orthoOverviewShown, false, 'Failed overview must not be shown')
          assert.equal(bad.orthoDetailShown, false, 'Failed detail must not be shown')
          assert.equal(bad.credit, null, 'Credit must not appear when ortho failed')
          assert.equal(bad.satShown, true, 'EOX satellite fallback must remain visible')

          // Recover via Retry button
          activeFault = null
          await env.page.locator('.fa-rortho-status button').click()
          await env.page.locator('.fa-rortho-credit').waitFor({ state: 'visible' })
          const good = await layerState(env.page)
          assert.ok(good.orthoDetailShown || good.orthoOverviewShown)
          assert.match(good.credit, /DROTe/)
          assert.deepEqual(env.errors, [])
          return { failedStatus: bad.statusText, recoveredCredit: good.credit }
        } finally {
          await env.page.close()
        }
      })
    }

    // 3. Partial mosaic suppression (overview OK + detail partial => uniform overview only; both partial => both hidden)
    await record('camacha-no-partial-mosaic', async () => {
      let mode = 'detail-partial'
      const failByBbox = (parsed) => {
        const parts = parsed.searchParams.get('BBOX')?.split(',').map(Number)
        if (!parts || parts.length !== 4) return false
        const span = parts[2] - parts[0]
        const x = Math.round((parts[0] + 20037508.342789244) / span)
        const y = Math.round((20037508.342789244 - parts[3]) / span)
        return ((x + y) & 1) === 0
      }
      const env = await createSession({
        handler: (url, parsed, fx) => {
          if (parsed.hostname !== 'irig-sig.madeira.gov.pt') return null
          const isOverview = url.includes('WIDTH=384')
          if (mode === 'detail-partial') {
            if (isOverview) return { status: 200, body: fx.orthoPng, contentType: 'image/png', tag: 'ov-ok' }
            return failByBbox(parsed)
              ? { status: 200, body: fx.transparentPng, contentType: 'image/png', tag: 'dt-empty200' }
              : { status: 200, body: fx.orthoPng, contentType: 'image/png', tag: 'dt-ok' }
          }
          if (mode === 'both-partial') {
            // Spatial half-outage across all zoom levels: tiles overlapping east of Camacha fail
            // while strictly western tiles succeed, guaranteeing a genuine partial mosaic with no
            // valid parent coverage. Neither overview nor detail may appear on screen.
            const parts = parsed.searchParams.get('BBOX')?.split(',').map(Number)
            const splitX = -1875340 // ~ -16.8465° lon in EPSG:3857
            if (!parts || parts[2] > splitX) {
              return { status: 503, body: Buffer.alloc(0), contentType: 'text/plain', tag: 'half-503' }
            }
            return { status: 200, body: fx.orthoPng, contentType: 'image/png', tag: 'half-ok' }
          }
          return null
        },
      })
      try {
        await openCase(env.page, 'effis-216098', 'es')
        await env.page.locator('.fa-rortho-status[data-status="limited"]').waitFor({ state: 'visible' })
        const limited = await layerState(env.page)
        assert.equal(limited.orthoOverviewShown, true, 'Continuous overview stays visible when detail is partial')
        assert.equal(limited.orthoDetailShown, false, 'Partial detail must NEVER be shown on screen')
        assert.match(limited.credit, /DROTe/)

        // Now test overview failure + partial detail on a fresh page
        await env.page.close()
        mode = 'both-partial'
        const env2 = await createSession({
          handler: env.handler,
        })
        try {
          await openCase(env2.page, 'effis-216098', 'es')
          await env2.page.locator('.fa-rortho-status[data-status="failed"]').waitFor({ state: 'visible' })
          const bothBad = await layerState(env2.page)
          assert.equal(bothBad.orthoOverviewShown, false, 'Partial overview must stay hidden')
          assert.equal(bothBad.orthoDetailShown, false, 'Partial detail must stay hidden')
          assert.equal(bothBad.credit, null)
          assert.equal(bothBad.satShown, true, 'EOX fallback stays visible')
          assert.deepEqual(env2.errors, [])
          return { limitedStatus: limited.statusText, bothPartialStatus: bothBad.statusText }
        } finally {
          await env2.page.close()
        }
      } catch (e) {
        await env.page.close().catch(() => {})
        throw e
      }
    })

    // 4. Coastal Madeira + pan to open Atlantic (inView real footprint -> 'away')
    await record('madeira-coastal-and-ocean-pan', async () => {
      const env = await createSession({
        handler: (url, parsed, fx) => {
          if (parsed.hostname !== 'irig-sig.madeira.gov.pt') return null
          // Simulate transparent sea on tiles strictly north of Madeira coast (lat > 32.89)
          const bbox = parsed.searchParams.get('BBOX')?.split(',').map(Number)
          if (bbox && bbox[1] > 3880000) {
            return { status: 200, body: fx.transparentPng, contentType: 'image/png', tag: 'ocean-edge' }
          }
          return { status: 200, body: fx.orthoPng, contentType: 'image/png', tag: 'land-ok' }
        },
      })
      try {
        await openCase(env.page, 'effis-223661', 'es')
        await env.page.locator('.fa-rortho-credit').waitFor({ state: 'visible' })
        const onCoast = await layerState(env.page)
        assert.match(onCoast.credit, /DROTe/)

        // Pan into open ocean channel between Madeira and Porto Santo (inside bbox, outside real footprint!)
        await env.page.evaluate(() => {
          window.__atlas.map.jumpTo({ center: [-16.55, 32.9], zoom: 14, pitch: 0 })
        })
        await env.page.waitForFunction(() => !document.querySelector('.fa-rortho-credit'))
        const inSea = await layerState(env.page)
        assert.equal(inSea.orthoDetailShown, false)
        assert.equal(inSea.orthoOverviewShown, false)
        assert.equal(inSea.credit, null)
        assert.deepEqual(env.errors, [])
        return { coastalCredit: onCoast.credit, openOceanHidden: true }
      } finally {
        await env.page.close()
      }
    })

    // 5. Delayed Madeira load cancelled by rapid switch to Cabreiro (DGT Continental)
    await record('delay-and-cancel-to-cabreiro', async () => {
      const env = await createSession({
        handler: (url, parsed, fx) => {
          if (parsed.hostname === 'irig-sig.madeira.gov.pt') {
            return { status: 200, body: fx.orthoPng, contentType: 'image/png', ms: 6000, tag: 'slow-madeira' }
          }
          return null
        },
      })
      try {
        await openCase(env.page, 'effis-216098', 'es')
        await wait(450)
        // Rapidly switch to Cabreiro (Continental Portugal) before slow Madeira tiles arrive
        await env.page.evaluate((path) => {
          history.pushState(null, '', path)
          window.dispatchEvent(new PopStateEvent('popstate'))
        }, link('effis-288054', 'es'))
        await env.page.waitForFunction(() => document.querySelector('.fa-rortho-credit')?.textContent?.includes('Direção-Geral do Território'))
        const st = await layerState(env.page)
        assert.match(st.credit, /Direção-Geral do Território/)
        assert.ok(env.hostCounts.get('cartografia.dgterritorio.gov.pt') > 0)
        assert.deepEqual(env.errors, [])
        return { dgtCredit: st.credit, dgtTiles: env.hostCounts.get('cartografia.dgterritorio.gov.pt') }
      } finally {
        await env.page.close()
      }
    })

    // 6. Regional contrasts: DGT Continental, Losse (FR), Antelope (US), Azores (PT uncovered), Italy (uncovered)
    for (const [name, id, expectedHost, expectedCredit, extraQuery] of [
      ['contrast-dgt-cabreiro', 'effis-288054', 'cartografia.dgterritorio.gov.pt', /Direção-Geral do Território/, ''],
      ['contrast-fr-losse', 'effis-14935', 'data.geopf.fr', /IGN/, ''],
      ['contrast-us-antelope', 'gofer-2021-antelope', 'basemap.nationalmap.gov', /USGS/, '&at=-121.770454,41.605025,13.5'],
      ['contrast-pt-azores-uncovered', 'effis-272215', null, null, ''],
      ['contrast-it-uncovered', 'effis-286236', null, null, ''],
    ]) {
      await record(name, async () => {
        const env = await createSession({ width: name === 'contrast-fr-losse' ? 390 : 1440 })
        try {
          await openCase(env.page, id, 'es', extraQuery)
          if (expectedHost === 'basemap.nationalmap.gov') {
            // Antelope's large footprint frames below ORTHO_MINZOOM (11); wait for fit, then zoom in like a user.
            await wait(400)
            for (let i = 0; i < 6; i++) {
              const z = await env.page.evaluate(() => window.__atlas.map.getZoom())
              if (z >= 12.5) break
              await env.page.getByRole('button', { name: /Acercar|Zoom in|Aproximar/i }).click()
              await wait(450)
            }
          }
          if (expectedHost) {
            await env.page.locator('.fa-rortho-credit').waitFor({ state: 'visible' })
            const st = await layerState(env.page)
            assert.match(st.credit, expectedCredit)
            assert.ok(env.hostCounts.get(expectedHost) > 0, `Expected requests to ${expectedHost}`)
            assert.equal(env.hostCounts.get('irig-sig.madeira.gov.pt') ?? 0, 0)
            assert.deepEqual(env.errors, [])
            return { tiles: env.hostCounts.get(expectedHost), credit: st.credit }
          } else {
            await wait(700)
            const st = await layerState(env.page)
            assert.equal(st.credit, null)
            assert.equal(st.controlText, null, 'Uncovered region must not show ortho control')
            assert.equal(env.hostCounts.get('irig-sig.madeira.gov.pt') ?? 0, 0)
            assert.equal(env.hostCounts.get('cartografia.dgterritorio.gov.pt') ?? 0, 0)
            assert.deepEqual(env.errors, [])
            return { uncovered: true, satShown: st.satShown }
          }
        } finally {
          await env.page.close()
        }
      })
    }
  } else {
    // Live upstream verification across desktop & mobile
    const liveCases = [
      ['live-camacha-desktop', 'effis-216098', 1440, 'irig-sig.madeira.gov.pt', /DROTe/, false],
      ['live-camacha-mobile', 'effis-216098', 390, 'irig-sig.madeira.gov.pt', /DROTe/, false],
      ['live-ponta-pargo-desktop', 'effis-222534', 1440, 'irig-sig.madeira.gov.pt', /DROTe/, true],
      ['live-cabreiro-dgt', 'effis-288054', 1440, 'cartografia.dgterritorio.gov.pt', /Direção-Geral do Território/, false],
      ['live-losse-fr', 'effis-14935', 1440, 'data.geopf.fr', /IGN/, false],
      ['live-antelope-us', 'gofer-2021-antelope', 1440, 'basemap.nationalmap.gov', /USGS/, true],
      ['live-azores-uncovered', 'effis-272215', 1440, null, null, false],
    ]
    for (const [name, id, width, host, creditRe, zoomIn] of liveCases) {
      await record(name, async () => {
        const env = await createSession({ width })
        try {
          await openCase(env.page, id, 'es')
          if (zoomIn) {
            await wait(400)
            for (let i = 0; i < 6; i++) {
              const z = await env.page.evaluate(() => window.__atlas.map.getZoom())
              if (z >= 12.5) break
              await env.page.getByRole('button', { name: /Acercar|Zoom in|Aproximar/i }).click()
              await wait(450)
            }
          }
          if (host) {
            await env.page.locator('.fa-rortho-credit').waitFor({ state: 'visible', timeout: 22000 })
            await wait(1200)
            const st = await layerState(env.page)
            assert.match(st.credit, creditRe)
            assert.ok(env.hostCounts.get(host) > 0, `No HTTP 200 image tiles from ${host}`)
            const hostReqs = env.requests.filter((r) => r.hostname === host && r.status === 200)
            const avgMs = hostReqs.length ? Math.round(hostReqs.reduce((a, r) => a + r.ms, 0) / hostReqs.length) : 0
            await env.page.screenshot({ path: resolve(out, `${name}.jpg`), quality: 85 })
            assert.deepEqual(env.errors, [])
            return {
              tiles200: hostReqs.length,
              avgMs,
              zoom: +st.zoom.toFixed(2),
              detailShown: st.orthoDetailShown,
              credit: st.credit,
            }
          } else {
            await wait(1200)
            const st = await layerState(env.page)
            assert.equal(st.credit, null)
            assert.equal(st.controlText, null)
            await env.page.screenshot({ path: resolve(out, `${name}.jpg`), quality: 85 })
            assert.deepEqual(env.errors, [])
            return { uncovered: true, satShown: st.satShown }
          }
        } finally {
          await env.page.close()
        }
      })
    }
  }
} finally {
  await browser.close()
}

writeFileSync(resolve(out, `ortho-verify-${live ? 'live' : 'sim'}.json`), JSON.stringify(report, null, 2))
const failed = report.checks.filter((c) => !c.ok)
console.log(`\nSummary (${report.mode}): ${report.checks.length - failed.length}/${report.checks.length} passed`)
assert.equal(failed.length, 0, `${failed.length} check(s) failed`)
