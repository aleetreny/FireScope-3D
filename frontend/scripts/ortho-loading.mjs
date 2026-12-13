// Chrome regression check from frontend. Symlink atlas, incidents and models
// from the matching fixed QA mirror into ../data/cache/ortho (read only).
// BUILD=1 REGION=FR,ES,PT,US,IT node scripts/ortho-loading.mjs
// PHONE=1 MODE=slow,stall,partial,both,down,move,dem,recover,adjacent node scripts/ortho-loading.mjs
// To measure an older build set BASELINE=1 ORTHO_DIST=... RUN=before.
import assert from 'node:assert/strict'
import { closeSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { gunzipSync } from 'node:zlib'
import { chromium } from 'playwright'
import { build } from 'vite'

const root = resolve('../data/cache/ortho')
const dist = resolve(process.env.ORTHO_DIST || root + '/after')
const pin = JSON.parse(readFileSync('../infra/data-base.json')).base
const url = 'https://offline.invalid/'
const cases = {
  FR: ['effis-14935', 'data.geopf.fr'],
  ES: ['effis-281119', 'www.ign.es'],
  PT: ['effis-288054', 'cartografia.dgterritorio.gov.pt'],
  US: ['gofer-2021-antelope', 'basemap.nationalmap.gov'],
  IT: ['effis-286236', 'tiles.maps.eox.at'],
}
const hosts = new Set([...Object.values(cases).map(([, host]) => host), 'tiles.openfreemap.org', 'tiles.mapterhorn.com', 's3.amazonaws.com'])
const mobile = process.env.PHONE === '1'
const reduce = process.env.MOTION !== '1'
const before = process.env.BASELINE === '1'
const dir = process.env.ORTHO_OUT || root + '/' + (process.env.RUN || 'results')
mkdirSync(dir, { recursive: true })
if (process.env.BUILD) {
  process.env.VITE_DATA_BASE = pin
  await build({ logLevel: 'error', build: { copyPublicDir: false, outDir: root + '/after', emptyOutDir: true } })
}

function mirror(route, u) {
  const data = u.startsWith(pin)
  const path = decodeURIComponent(u.slice((data ? pin : url).length).split('?')[0]) || 'index.html'
  const base = data ? resolve(process.env.ATLAS_DATA || root) : dist
  const file = resolve(base, path)
  if (!file.startsWith(base + sep)) return route.abort()
  const headers = { 'access-control-allow-origin': '*' }
  try {
    const range = /^bytes=(\d+)-(\d+)$/.exec(route.request().headers().range ?? '')
    if (range) {
      const size = statSync(file).size, start = +range[1], end = +range[2]
      if (end >= size || end < start) return route.fulfill({ status: 416, headers })
      const body = Buffer.alloc(end - start + 1), fd = openSync(file, 'r')
      try { assert.equal(readSync(fd, body, 0, body.length, start), body.length) } finally { closeSync(fd) }
      return route.fulfill({ status: 206, body, headers: { ...headers, 'content-range': 'bytes ' + start + '-' + end + '/' + size,
        'access-control-expose-headers': 'Content-Range' } })
    }
    const body = readFileSync(file)
    if (body[0] === 31 && body[1] === 139) {
      return route.fulfill({ body: gunzipSync(body), headers, contentType: path.endsWith('.json') ? 'application/json' : 'application/octet-stream' })
    }
    return route.fulfill({ path: file, headers })
  } catch {
    return route.fulfill({ status: 404, headers })
  }
}

// Colour-coded in-memory fixtures make isolated rectangles measurable. Live
// runs below always use the provider, including the original terrain data.
function fixtures() {
  const canvas = document.createElement('canvas')
  const c = canvas.getContext('2d')
  return ['#11a540', '#d42ccc', '#388ada', '#809400', '#80c800'].map((color, i) => {
    canvas.width = canvas.height = i === 3 ? 512 : 256
    c.fillStyle = color
    c.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL().split(',')[1]
  })
}

function observe({ id, pixels }) {
  window.framesSeen = []
  const find = () => {
    const m = window.__atlas?.map
    if (!m) return requestAnimationFrame(find)
    const probe = document.createElement('canvas')
    probe.width = 60
    probe.height = 36
    const c = probe.getContext('2d', { willReadFrequently: true })
    const mixed = () => {
      c.drawImage(m.getCanvas(), 0, 0, 60, 36)
      const p = c.getImageData(0, 0, 60, 36).data
      let base = 0, photo = 0
      for (let i = 0; i < p.length; i += 4) {
        if (p[i + 1] > p[i] * 3 && p[i + 1] > p[i + 2] * 1.5) base++
        if (p[i + 2] > 145 && p[i + 2] > p[i + 1] * 1.25) photo++
      }
      return base > 3 && photo > 3
    }
    // During a zoom, an old tile can still cover each of the four children
    // being fetched. Check the actual render list, not the source's disk cache.
    const unbacked = () => {
      const manager = m.style.tileManagers[id + '-overview']
      const drawn = new Set(manager.getRenderableIds())
      return manager.getIds().filter(k => {
        if (drawn.has(k)) return false
        const tile = manager.getTileByID(k).tileID
        for (let z = tile.overscaledZ - 1; z >= 0; z--)
          if (drawn.has(tile.scaledTo(z).key)) return false
        return true
      }).length
    }
    const sample = (key) => {
      const l = m.style.getLayer(key)
      if (!l) return [0, 0, 0, false]
      const manager = m.style.tileManagers[key]
      return [manager.getIds().length, manager.getRenderableIds().length, +l.paint.get('raster-opacity').toFixed(2), m.isSourceLoaded(key)]
    }
    m.on('render', () => {
      if (!m.getLayer(id)) return
      const [total, loaded, opacity, complete] = sample(id)
      const [overview, ready, alpha] = sample(id + '-overview')
      const state = {
        t: Math.round(performance.now()), z: +m.getZoom().toFixed(2), moving: m.isMoving(),
        total, loaded, opacity, complete, overview, ready, alpha,
        status: document.querySelector('.fa-rortho-status')?.dataset.status,
        unbacked: alpha && ready < overview ? unbacked() : 0,
        mixed: pixels && mixed(),
      }
      const prev = window.framesSeen.at(-1)
      if (!prev || Object.keys(state).some(k => k !== 't' && state[k] !== prev[k])) window.framesSeen.push(state)
    })
  }
  requestAnimationFrame(find)
}

async function run(browser, cc, mode) {
  const [id, host] = cases[cc]
  const name = dir + '/' + cc + '-' + (mobile ? 'mobile' : 'desktop') + '-' + mode + (reduce ? '' : '-motion')
  const ctx = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1550, height: 914 },
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 2, serviceWorkers: 'block',
    reducedMotion: reduce ? 'reduce' : 'no-preference',
  })
  const page = await ctx.newPage()
  const issues = [], requests = []
  const live = mode === 'live'
  const tiles = live ? [] : (await page.evaluate(fixtures)).map(s => Buffer.from(s, 'base64'))
  let stalled = false, online = false
  let missing = mode === 'recover'
  const started = Date.now()
  page.on('pageerror', err => issues.push(err.message))
  page.on('request', r => {
    if (hosts.has(new URL(r.url()).hostname)) requests.push({ r, url: r.url(), at: Date.now() - started })
  })
  page.on('response', res => {
    const record = requests.find(t => t.r === res.request())
    if (record) Object.assign(record, { status: res.status(), end: Date.now() - started })
  })
  await ctx.route('**/*', async route => {
    const u = route.request().url()
    // Never serialize the entire 212 MiB terrain archive for one byte range.
    // Synthetic scenarios exercise live-provider failover in isolation.
    if (!live && u.includes('/atlas/v2/relief/')) return route.abort()
    if (u.startsWith(url) || u.startsWith(pin)) return mirror(route, u)
    const { hostname, searchParams: p } = new URL(u)
    if (!hosts.has(hostname)) return route.abort() // Includes any other release.
    if (live) return route.continue()
    const headers = { 'access-control-allow-origin': '*' }
    const reply = i => route.fulfill({ body: tiles[i], headers, contentType: 'image/png' })
    if (missing && (hostname === host || hostname === 'tiles.mapterhorn.com' || hostname === 's3.amazonaws.com'))
      return route.fulfill({ status:503, headers })
    if (hostname === 'tiles.mapterhorn.com') {
      if (mode === 'dem') return // hold the native tile until the viewer cancels
      return reply(3)
    }
    if (mode === 'dem' && hostname === 's3.amazonaws.com') return reply(4)
    if (hostname === 'tiles.maps.eox.at') return reply(0)
    if (hostname === host && cc === 'US' && mode === 'handover') {
      // Hold the next parent and the detail while zooming past the USGS threshold.
      const zoom = Number(new URL(u).pathname.split('/').at(-3))
      await delay(zoom >= 10 ? 510 : 60)
      return reply(1)
    }
    if (hostname !== host || cc !== 'FR') return route.abort()
    const z = +p.get('TILEMATRIX'), x = +p.get('TILECOL'), y = +p.get('TILEROW')
    // Target the same ground point even when the pitched, high-DPI camera
    // selects a different tile level for the centre of Losse.
    const center = z >= 14 && x === Math.floor(32766.27 * 2 ** (z - 16)) && y === Math.floor(23815.37 * 2 ** (z - 16))
    const both = mode === 'both' && ((z <= 13 && x === 2 ** (z - 1) && y === (2976 >> (13 - z))) || center)
    if (both || (mode === 'down' && !online) || (mode === 'partial' && center)) return route.fulfill({ status: both ? 403 : 503, headers })
    if (mode === 'stall' && center && !stalled) {
      stalled = true
      return // Held until aborted. The retry gets a normal response.
    }
    const slow = mode === 'slow' && (x + y) % 3 === 0
    await delay(slow ? 540 : 40)
    return reply(z <= 13 ? 1 : 2)
  })
  const layer = cc === 'IT' ? 'sat' : cc === 'ES' ? 'pnoa' : 'regional-ortho'
  await page.addInitScript(observe, { id: layer, pixels: !live })
  const snap = tag => page.screenshot({ path: name + '-' + tag + '.jpg', quality: 88, scale: 'css' })
  const report = { id, cc, mode, mobile, issues }
  try {
    await page.goto(url + '?case=' + id, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.querySelector('.fa-banner .pill') && !document.querySelector('.fa-opening'))
    report.open = await page.evaluate(() => Math.round(performance.now()))
    await page.waitForFunction(() => !window.__atlas.map.isMoving() && window.__atlas.map.getPitch() > 20)
    report.view = await page.evaluate(() => {
      const m = window.__atlas.map
      return { at: Math.round(performance.now()), z: m.getZoom(), pitch: m.getPitch(), center: m.getCenter().toArray() }
    })
    if (mobile && cc === 'FR' && !before)
      assert.ok(report.view.z > 12.5, 'Losse fitted to the stale loading-panel height')
    if (cc === 'US' && report.view.z < 11.5) {
      await page.waitForTimeout(550)
      // A large fire is framed below the aerial hand-over on first open.
      for (let step = 0; step < 4; step++) {
        if (await page.evaluate(() => window.__atlas.map.getZoom() > 11.5)) break
        await page.evaluate(() => { window.__atlas.zoomBy(1) })
        await page.waitForTimeout(380)
        if (mode === 'handover' && await page.evaluate(() => {
          const z = window.__atlas.map.getZoom()
          return z > 10.5 && z < 11.5
        })) await page.waitForFunction(() => window.framesSeen.at(-1)?.alpha > 0)
      }
    }
    if (mode === 'recover' || mode === 'adjacent') {
      const recover = mode === 'recover'
      const waitForDEM = () => page.waitForFunction(() => {
        const e = window.__atlas
        return e.status.terrain === 'ok' && !e.status.terrainDetail && e.map.queryTerrainElevation(e.map.getCenter()) > 100
      })
      if (recover) {
        await page.waitForFunction(() => window.__atlas.status.terrain === 'off')
        await page.locator('.fa-rortho-status[data-status="failed"]').waitFor()
        await snap('failed')
        missing = false
        await page.locator('.fa-offline button').click()
        await page.locator('.fa-rortho-status button').click()
        await waitForDEM()
        await page.locator('.fa-rortho-credit').waitFor()
      } else {
        await waitForDEM()
        await page.locator('.fa-rortho-credit').waitFor()
        // Lose both DEM sources on the next case, in the SAME map instance.
        missing = true
        const visit = async (id) => page.evaluate(id => {
          window.originalMap ??= window.__atlas.map
          history.pushState(null,'','?case='+id)
          window.dispatchEvent(new PopStateEvent('popstate'))
        },id)
        await visit('effis-288821')
        await page.waitForFunction(() => window.__atlas.status.terrainDetail || window.__atlas.status.terrain === 'off')
        await snap('gap')
        missing = false
        await visit('effis-19922')
        await page.waitForFunction(() => location.search.includes('effis-19922') &&
          document.querySelector('.fa-case-title')?.textContent.includes('Larrau') && !document.querySelector('.fa-opening'))
        await waitForDEM()
        await page.waitForFunction(() => {
          const m=window.__atlas.map, tm=m.style.tileManagers.dem
          return !m.isMoving() && m.isSourceLoaded('dem') && tm.getIds().length && tm.getIds().every(k => tm.getTileByID(k).hasData())
        })
        await page.locator('.fa-rortho-credit').waitFor()
        assert.ok(await page.evaluate(() => window.originalMap === window.__atlas.map))
      }
      await snap('recovered')
      assert.deepEqual(issues, [])
      console.log(cc,mode,'recovered imagery and DEM')
      return
    }
    if (mode === 'down') {
      await page.waitForFunction(() => document.querySelector('.fa-rortho-status')?.dataset.status === 'failed')
    } else {
      await page.waitForFunction(() => window.framesSeen.some(s => !s.moving && s.z > 9 && s.loaded > 0))
      await page.waitForTimeout(mode === 'slow' ? 150 : 280)
      await snap('loading')
      if (!before) {
        await page.waitForFunction(() => window.framesSeen.at(-1)?.alpha > 0 || window.framesSeen.at(-1)?.opacity > 0)
        await snap('coherent')
      }
      await page.waitForFunction(() => {
        const s = window.framesSeen.at(-1)
        return s?.complete && s.loaded > 0 && !s.moving
      }, null, { timeout: before ? 10000 : 35000 }).catch(error => {
        if (!before) throw error
        report.timeout = true
      })
    }
    if (mode === 'dem') await page.waitForFunction(() => {
      const m = window.__atlas.map
      return m.terrain?.getDrawnElevationForLngLat(m.getCenter(), true) > 300
    })
    await page.waitForTimeout(400)
    await snap('final')
    const result = await page.evaluate(() => {
      const m = window.__atlas.map
      return {
        terrain: m.queryTerrainElevation(m.getCenter()), status: window.__atlas.status,
        credit: document.querySelector('.fa-rortho-credit,.fa-pnoa-credit,.fa-pnoa-phone')?.textContent,
        message: document.querySelector('.fa-rortho-status')?.textContent,
        z: m.getZoom(),
      }
    })
    const frames = await page.evaluate(() => window.framesSeen)
    const seen = frames.filter(f => !f.moving && f.z > 9 && f.t >= report.view.at - 60)
    const partial = seen.filter(f => (f.alpha > 0 && f.ready < f.overview) || (f.opacity > 0 && f.loaded < f.total && !f.alpha))
    const counts = Object.fromEntries([...hosts].map(h => [h, requests.filter(r => new URL(r.url).hostname === h).length]))
    Object.assign(report, {
      unbacked: partial.filter(f => f.unbacked > 0 && !f.opacity).length,
      counts, result, partial: partial.length, mixed: seen.filter(f => f.mixed).length,
      coherent: seen.find(f => (f.alpha && f.ready === f.overview) || (f.opacity && f.loaded === f.total && f.total))?.t,
      detail: seen.find(f => f.opacity && f.complete && f.loaded === f.total && f.total)?.t,
      last: seen.at(-1),
    })
    console.log(JSON.stringify(report))
    assert.deepEqual(issues, [])
    assert.ok(result.terrain > 0, 'No DEM')
    if (live && !before) assert.equal(report.unbacked, 0, 'A visible overview tile has no coverage')
    if (before) return
    const heights = requests.filter(r => new URL(r.url).hostname === 'tiles.mapterhorn.com')
    assert.ok(heights.length && heights.every(r => Number(new URL(r.url).pathname.split('/')[1]) > 2), 'Unexpected globe DEM')
    assert.ok(!requests.some(r => /s2cloudless_3857\/default\/g\/[0-2]\//.test(r.url)), 'Unexpected globe mosaic')
    if (!live) {
      if (mode === 'dem') {
        const backup = requests.find(r => new URL(r.url).hostname === 's3.amazonaws.com')
        const lag = backup?.at - heights[0].at
        assert.ok(lag >= 1500 && lag < 4000, 'Slow DEM backup launched after ' + lag + ' ms')
        assert.ok(Math.abs(result.terrain - 320) < 0.01, 'Expected 200 m with 1.6× exaggeration')
      } else assert.equal(counts['s3.amazonaws.com'], 0)
      if (mode === 'handover') {
        assert.ok(partial.length > 0, 'No parent to child transition exercised')
        for (const f of partial) {
          assert.ok(f.alpha > 0 && f.overview > f.ready, 'Expected a retained parent')
          assert.equal(f.unbacked, 0, 'A visible child lacks its parent tile')
        }
        assert.equal(report.last.loaded, report.last.total)
      } else if (mode !== 'both') assert.equal(partial.length, 0, 'An incomplete frame was exposed')
      assert.equal(report.mixed, 0, 'A checkerboard was visible in WebGL pixels')
    }
    if (mode === 'down') {
      assert.ok(counts[host] < 60, 'Provider flooded after outage')
      assert.equal(result.credit, undefined)
      assert.match(result.message, /unavailable/)
      assert.equal(result.status.imagery, 'ok')
      online = true
      await page.evaluate(() => { window.dispatchEvent(new Event('online')) })
      await page.waitForFunction(() => window.framesSeen.at(-1)?.opacity === 1 && window.framesSeen.at(-1)?.complete)
      await page.locator('.fa-rortho-credit').waitFor()
      await snap('recovered')
    } else {
      if (cc !== 'IT') assert.ok(result.credit, 'Missing credit')
      if (mode === 'partial' || mode === 'both') assert.match(result.message, /limited detail/)
      else assert.ok(report.detail, 'Full detail never appeared')
      if (mode === 'stall') assert.ok(stalled)
      if (mode === 'move') await interaction(page, snap)
    }
    if (cc === 'PT') assert.equal(counts['www.ign.es'], 0, 'Unneeded Spanish tiles')
  } finally {
    const frames = await page.evaluate(() => window.framesSeen)
    writeFileSync(name + '.json', JSON.stringify({ ...report, frames, requests: requests.map(({ url, at, end, status }) => ({ url, at, end, status })) }, null, 2))
    await ctx.close()
  }
}

async function interaction(page, snap) {
  const initial = await page.evaluate(() => {
    const m = window.__atlas.map
    const z = m.getZoom()
    m.easeTo({ zoom: z + 1, bearing: 24, duration: 300, essential: true })
    return z
  })
  await page.waitForFunction(z => !window.__atlas.map.isMoving() && window.__atlas.map.getZoom() > z + 0.8, initial)
  await page.evaluate(() => { window.__atlas.map.panBy([80, -65], { duration: 200, essential: true }) })
  await page.waitForFunction(() => !window.__atlas.map.isMoving() && window.framesSeen.at(-1)?.opacity === 1 && window.framesSeen.at(-1)?.complete)
  await snap('zoom')
  assert.equal(await page.evaluate(() => window.framesSeen.filter(f => f.mixed).length), 0, 'Basemap exposed during pan or zoom')
  await page.evaluate(() => {
    const { map } = window.__atlas
    const center = map.getCenter()
    map.jumpTo({ center: [center.lng + 0.3, center.lat] })
  })
  await page.waitForFunction(() => window.framesSeen.at(-1)?.opacity === 1 && window.framesSeen.at(-1)?.complete)
  assert.equal(await page.evaluate(() => window.framesSeen.filter(f => f.mixed).length), 0, 'Stale image after large jump')
  await page.evaluate(() => {
    window.__atlas.setExaggeration(0)
    window.__atlas.map.jumpTo({ pitch: 0 })
  })
  await page.waitForFunction(() => !window.__atlas.map.getTerrain() && window.__atlas.map.getPitch() < 1)
  await page.evaluate(() => {
    window.__atlas.setExaggeration(1.6)
    window.__atlas.map.jumpTo({ pitch: 52 })
  })
  await page.waitForFunction(() => window.__atlas.map.getTerrain()?.exaggeration === 1.6 && window.__atlas.map.getPitch() > 50)
  if (mobile) return
  const row = page.locator('.fa-rortho')
  await row.getByRole('slider').fill('0.4')
  await page.waitForFunction(() => window.framesSeen.at(-1)?.opacity === 0.4)
  await row.getByRole('checkbox').uncheck()
  await page.locator('.fa-rortho-credit').waitFor({ state: 'hidden' })
  await row.getByRole('checkbox').check()
  await page.locator('.fa-rortho-credit').waitFor()
  const group = page.getByRole('group', { name: 'Basemap' })
  await group.getByText('Map', { exact: true }).click()
  await page.locator('.fa-rortho-credit').waitFor({ state: 'hidden' })
  await group.getByText('Satellite', { exact: true }).click()
  await page.locator('.fa-rortho-credit').waitFor()
}

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--ignore-gpu-blocklist', '--disable-features=BackForwardCache', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
})
try {
  for (const cc of (process.env.REGION || 'FR').split(',')) {
    for (const mode of (process.env.MODE || 'live').split(',')) await run(browser, cc, mode)
  }
} finally {
  await browser.close()
}
