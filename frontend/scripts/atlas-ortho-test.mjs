// Optional network test for regional imagery. Use after the offline build checks.
// Run from frontend: node scripts/atlas-ortho-test.mjs [published-atlas-url]
import { chromium } from 'playwright'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import assert from 'node:assert/strict'

const url = process.argv[2] || 'https://offline.invalid/fireline-atlas/'
const dist = process.env.ORTHO_DIST || 'dist'
const folder = 'node_modules/.cache/atlas-ortho'
mkdirSync(folder, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--ignore-gpu-blocklist', '--disable-features=BackForwardCache', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
})
const fire = process.env.FIRE === '1'
const tests = fire
  ? [
      ['ES', 'effis-281119', '-3.6207,38.2780,13.32', 'www.ign.es'],
      ['PT', 'pt-081', null, 'cartografia.dgterritorio.gov.pt'],
      ['US', 'gofer-2021-antelope', '-121.770454,41.605025,14', 'basemap.nationalmap.gov'],
      ['GF', '21391187', '-7.1,42.44,10', 'www.ign.es'],
    ]
  : [
      ['ES', 'effis-281119', '-3.6207,38.2780,13.32', 'www.ign.es'],
      ['PT', 'effis-288054', '-8.411266,41.955678,14', 'cartografia.dgterritorio.gov.pt'],
      ['FR', 'effis-288112', '2.603182,45.063121,14', 'data.geopf.fr'],
      ['US', 'gofer-2021-antelope', '-121.770454,41.605025,14', 'basemap.nationalmap.gov'],
      ['IT', 'effis-286236', '8.875536,39.220641,14', null],
    ]
const failed = []
// Cross-check the rendered fraction of the final extent on every mapped date.
// Projection, pixel rounding and polygon simplification affect the proportion.
// Never use this display-space diagnostic to estimate hectares.
async function checkEveryDate(page, cc) {
  const expected =
    cc === 'GF'
      ? [16, 44, 98, 585, 677, 191, 109, 8, 10, 23, 3, 3].map((_, i, a) => a.slice(0, i + 1).reduce((x, y) => x + y))
      : JSON.parse(readFileSync('../data/processed/euro-atlas/cases/pt-081.json', 'utf8')).steps.map((s) => s.ha)
  const shown = []
  for (let k = 0; k < expected.length; k++) {
    if (k) {
      await page.evaluate(() => {
        window.previousField = window.__atlas.fx.field
      })
      await page.getByRole('button', { name: 'Next map' }).click()
      await page.waitForFunction(() => window.__atlas.fx.field && window.__atlas.fx.field !== window.previousField)
    }
    const [step, area] = await page.evaluate(() => {
      const { data } = window.__atlas.fx.field
      let total = 0
      for (let i = 0; i < data.length; i += 4) total += data[i] / 255
      return [Number(new URLSearchParams(location.search).get('step')), total]
    })
    assert.equal(step || expected.length, k + 1)
    shown.push(area)
  }
  const max = Math.max(...shown.map((pixels, i) => Math.abs(pixels / shown.at(-1) - expected[i] / expected.at(-1))))
  console.log(cc, shown.length, 'steps, maximum absolute difference in fraction of final extent', max)
  assert.ok(max < 0.01)
  await page.evaluate(() => {
    delete window.previousField
  })
}

// Check the field used by the GPU, independently of the text shown beside it.
async function verifyFire(page, cc) {
  await page.locator('.fa-fx-note').waitFor()
  await page.waitForFunction(() => window.__atlas.fx.enabled && window.__atlas.fx.field)
  const state = () =>
    page.evaluate(() => {
      const { fx, map } = window.__atlas
      const { data, single } = fx.field
      let mapped = 0,
        latest = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 127) mapped++
        // The green channel extends past the boundary as a light halo.
        // Only measure pixels inside the extent with maximum recency.
        if (data[i] > 127 && data[i + 2] === 255) latest++
      }
      const elev = []
      let inView = 0,
        onGround = 0
      for (let i = 0; i < fx.pcount; i++) {
        const height = fx.pdata[i * 6 + 2]
        if (height > -1e5) elev.push(height)
        const ll = [fx.pts[2 * i] * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * fx.pts[2 * i + 1]))) * 180) / Math.PI]
        const pixel = map.project(ll)
        const canvas = map.getCanvas()
        if (pixel.x < 0 || pixel.y < 0 || pixel.x >= canvas.clientWidth || pixel.y >= canvas.clientHeight) continue
        inView++
        const terrain = map.queryTerrainElevation(ll)
        if (terrain != null && Math.abs(height - terrain) < 0.5) onGround++
      }
      return {
        mapped,
        latest,
        single,
        particles: elev.length,
        inView,
        onGround,
        low: Math.min(...elev),
        high: Math.max(...elev),
        failed: fx.broken,
        ground: !!map.getLayer('case-fx-ground'),
        air: !!map.getLayer('case-fx-flames'),
      }
    })
  async function aligned() {
    let sample
    for (let i = 0; i < 15; i++) {
      sample = await state()
      if (sample.inView > 0 && sample.inView === sample.onGround && sample.high > 1 && sample.high > sample.low) return sample
      await page.waitForTimeout(300)
    }
    assert.fail('Fire origins differ from the rendered DEM by >0.5 m or are unavailable: ' + JSON.stringify(sample))
  }
  const jump = cc === 'PT' ? 34 : cc === 'GF' ? 5 : 0
  if (jump) {
    // Public links into two large observed changes. Ensure a deep link
    // shows only the contemporary footprint, then test both ends.
    assert.equal(new URL(page.url()).searchParams.get('step'), String(jump))
    const active = await aligned()
    assert.ok(active.latest > 0 && active.latest < active.mapped)
    console.log(cc, 'step', jump, JSON.stringify(active))
    await page.locator('.fa-tl .track').focus()
    await page.keyboard.press('End')
    await page.waitForFunction(() => !new URLSearchParams(location.search).has('step'))
    await page.waitForTimeout(700)
    assert.ok((await aligned()).mapped > active.mapped)
  }
  const last = await aligned()
  assert.ok(!last.failed && last.mapped > 0 && last.ground && last.air, JSON.stringify(last))
  assert.equal(last.single, cc === 'ES')
  if (last.single) {
    assert.equal(await page.getByRole('button', { name: 'Play', exact: true }).count(), 0)
    const relief = page.getByRole('slider', { name: 'Vertical exaggeration' })
    await relief.fill('1')
    await page.waitForFunction(() => window.__atlas.map.getTerrain()?.exaggeration === 1)
    const natural = await aligned()
    assert.ok(natural.high < 660 && natural.low > 510, JSON.stringify(natural))
    await relief.fill('1.6')
    await page.waitForFunction(() => window.__atlas.map.getTerrain()?.exaggeration === 1.6)
    await aligned()
  } else {
    await page.locator('.fa-tl .track').focus()
    await page.keyboard.press('Home')
    await page.waitForFunction(() => new URLSearchParams(location.search).get('step') === '1')
    await page.waitForTimeout(650)
    const first = await state()
    assert.ok(first.mapped < last.mapped && first.mapped > 0, JSON.stringify({ first, last }))
    if (process.env.EVERY_DATE && jump) await checkEveryDate(page, cc)
    await page.locator('.fa-tl .track').focus()
    await page.keyboard.press('End')
    await page.waitForTimeout(650)
    const end = await state()
    assert.equal(end.mapped, last.mapped)
    assert.equal(end.latest, last.latest)
  }
  console.log(cc, 'fire', JSON.stringify(last))
  await page.locator('.fa-fx-note button').click()
  await page.waitForFunction(
    () => !window.__atlas.fx.enabled && !window.__atlas.map.getLayer('case-fx-ground') && !window.__atlas.map.getLayer('case-fx-flames'),
  )
}
try {
  for (const [cc, id, at, host] of tests) {
    if (process.env.REGION && process.env.REGION !== cc) continue
    const context = await browser.newContext({
      viewport: { width: 1360, height: 845 },
      serviceWorkers: 'block',
      reducedMotion: process.env.MOTION ? 'no-preference' : 'reduce',
    })
    try {
      const page = await context.newPage()
      // Reproduce a tab where timers run but painting is suspended until foregrounded.
      if (cc === 'ES' && process.env.DELAY_FIRST_FRAME) {
        await page.addInitScript(() => {
          const pending = new Map()
          let seq = -1
          const frame = window.requestAnimationFrame.bind(window)
          const cancel = window.cancelAnimationFrame.bind(window)
          window.requestAnimationFrame = (fn) => {
            pending.set(--seq, fn)
            return seq
          }
          window.cancelAnimationFrame = (id) => (id < 0 ? pending.delete(id) : cancel(id))
          window.resumeFrames = () => {
            window.requestAnimationFrame = frame
            window.cancelAnimationFrame = cancel
            for (const fn of pending.values()) frame(fn)
            pending.clear()
          }
        })
      }
      const seen = new Map()
      const issues = []
      const caseURL =
        url +
        '?layers=replay,scar,event' +
        (at ? '&at=' + at : '') +
        '&case=' +
        id +
        (cc === 'GF' ? '&gy=2025' : '') +
        (fire ? '&fx=1' : '') +
        (fire && cc === 'PT' ? '&step=34' : fire && cc === 'GF' ? '&step=5' : '')
      page.setDefaultTimeout(22000)
      page.on('pageerror', (e) => issues.push(e.message))
      page.on('response', (r) => {
        const name = new URL(r.url()).hostname
        if (r.status() === 200 && r.headers()['content-type']?.startsWith('image/')) seen.set(name, (seen.get(name) || 0) + 1)
        if (r.url().startsWith(url) && r.status() >= 400) issues.push([r.status(), r.url()])
      })
      await page.route('**/*', async (route) => {
        const u = route.request().url()
        if (!process.argv[2] && u.startsWith(url)) {
          const path = resolve(dist, new URL(u).pathname.slice(new URL(url).pathname.length) || 'index.html')
          if (!path.startsWith(resolve(dist) + sep)) return route.abort()
          return route.fulfill({ path }).catch(() => route.abort())
        }
        // Do not hit other map services. Hold the vector metadata request for this case.
        if (process.env.ALL_PROVIDERS) return route.continue()
        if (u.startsWith('https://tiles.openfreemap.org/planet') && cc === 'ES') return
        const demHost = process.env.BACKUP_DEM ? 's3.amazonaws.com' : 'tiles.mapterhorn.com'
        const catalogs = ['planetarycomputer.microsoft.com', 'earth-search.aws.element84.com']
        if (!u.startsWith(url) && u.startsWith('https:') && ![host, demHost, ...catalogs].includes(new URL(u).hostname))
          return route.abort()
        return route.continue()
      })
      const start = Date.now()
      await page.goto(caseURL, { waitUntil: 'domcontentloaded' })
      if (cc === 'ES' && process.env.DELAY_FIRST_FRAME) {
        await page.waitForFunction(() => !!window.__atlas, null, { polling: 100 })
        await page.waitForTimeout(15500)
        const before = await page.evaluate(() => {
          const status = { ...window.__atlas.status }
          window.resumeFrames()
          return status
        })
        console.log('Withheld first frame for 15.5 s', before)
        assert.notEqual(before.terrain, 'off', 'Terrain disabled before the first frame')
      }
      await page.waitForFunction(() => document.querySelector('.fa-banner .pill') && !document.querySelector('.fa-opening'))
      const elapsed = Date.now() - start
      await page.waitForTimeout(700)
      const pnoa = page.locator('.fa-right label.layer', { hasText: 'Orthophoto PNOA' })
      assert.equal(await pnoa.count(), cc === 'ES' || cc === 'GF' ? 1 : 0, 'Incorrect national orthophoto control')
      const initialZoom = await page.evaluate(() => window.__atlas.map.getZoom())
      // A large study opens at the scale of its complete footprint.
      if (cc === 'US' && !fire) {
        for (let z = initialZoom; z < 12; z++) {
          await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
          await page.waitForTimeout(400)
        }
      }
      if (fire && cc !== 'ES') {
        // Keep the entire scar framed to test the actual particle heights.
        assert.ok(initialZoom > 4)
      } else if (host) {
        await page
          .locator(host === 'www.ign.es' ? '.fa-pnoa-credit' : '.fa-rortho-credit')
          .first()
          .waitFor({ state: 'visible' })
        assert.ok(seen.get(host) > 0, 'No provider images received')
      } else {
        assert.equal(await page.locator('.fa-rortho').count(), 0)
      }
      const coords =
        at && !(fire && cc !== 'ES')
          ? at.split(',').slice(0, 2).map(Number)
          : await page.evaluate(() => window.__atlas.map.getCenter().toArray())
      await page.waitForFunction(([x, y]) => {
        const map = window.__atlas.map
        return map.getTerrain() && Math.abs(map.queryTerrainElevation([x, y]) ?? 0) > 1
      }, coords)
      await page.waitForTimeout(3000)
      const terrain = await page.evaluate(([x, y]) => {
        const map = window.__atlas.map
        const ex = map.getTerrain().exaggeration || 1
        const heights = [-0.0015, 0, 0.0015].flatMap((dx) =>
          [-0.0015, 0, 0.0015].map((dy) => Math.round((map.queryTerrainElevation([x + dx, y + dy]) / ex) * 10) / 10),
        )
        return { pitch: map.getPitch(), ex, heights }
      }, coords)
      console.log(cc, JSON.stringify(terrain))
      assert.ok(terrain.pitch > 20 && terrain.heights.every(Number.isFinite))
      if (cc === 'ES') {
        assert.ok(terrain.heights[4] > 520 && terrain.heights[4] < 680)
        assert.ok(Math.max(...terrain.heights) - Math.min(...terrain.heights) > 1)
      }
      await page.screenshot({ path: folder + '/' + cc + (fire ? '-fire' : '') + '.jpg', quality: 85 })
      if (fire) await verifyFire(page, cc)
      if (cc === 'ES' && !process.env.BACKUP_DEM) {
        const finder = page.locator('.fa-sf')
        await finder.getByRole('button', { name: 'Find scenes before and after' }).click()
        await finder.locator('.fa-sf-side .fa-sf-item').first().waitFor()
        assert.match(await finder.locator('[role=status]').innerText(), /^[1-3] before and [1-3] after\.$/)
        for (const side of await finder.locator('.fa-sf-side').all()) {
          const img = side.locator('img').first()
          await img.scrollIntoViewIfNeeded()
          await img.evaluate((image) => image.decode())
        }
        console.log(cc, await finder.locator('[role=status]').innerText(), 'with images')
      }
      assert.deepEqual(issues, [])
      console.log(cc, id, 'opened in', elapsed, 'ms · initial zoom', initialZoom.toFixed(2), '· tiles', seen.get(host) ?? 0)
    } catch (e) {
      failed.push([cc, e.message.slice(0, 170)])
      console.error(cc, e.message.slice(0, 170))
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}
assert.deepEqual(failed, [])
process.exit(0)
