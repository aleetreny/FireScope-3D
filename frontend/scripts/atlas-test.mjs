// Real workflows of the atlas in Chrome, on the production build served under a project prefix
// (or pass the deployed URL). External map services are used when reachable; their failures never fail
// the run, because the atlas must fall back to the relief and borders it ships. A last pass blocks them.
import { chromium } from 'playwright'
import { mkdirSync, readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { resolve, sep } from 'node:path'
import assert from 'node:assert/strict'

const url = process.argv[2] || 'https://offline.invalid/fireline-atlas/'
const local = !process.argv[2]
const out = process.env.SCREENS || 'node_modules/.cache/atlas-test'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.CHANNEL || 'chrome',
  args: ['--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])],
})

// expectations from the published data, not from the page
// any published file may be stored gzip-compressed under its own name
const bytes = (p) => {
  const b = readFileSync('dist/atlas/' + p)
  return b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b
}
const read = (p) => JSON.parse(bytes(p))
const maybe = (p) => {
  try {
    return read(p)
  } catch {
    return undefined
  }
}
const research = read('euro-atlas/index.json')
const hourly = maybe('lab/gofer/index.json')?.records ?? []
const replays = research.filter((r) => r.steps > 1).length + 1 /* Ourense */ + 2 /* original replays */ + hourly.length
const pt = research.find((r) => r.id === 'pt-081') ?? research.find((r) => r.steps > 8)
const points25 = bytes('points/2025.bin')
const globfire = points25.readUInt32LE(0)
const shapes25 = bytes('shapes/2025.bin')
// burn days of the 2025 events, when published: one event with a single observed day and one with several
const chronicle = (() => {
  let b
  try {
    b = bytes('days/2025.bin')
  } catch {
    return {}
  }
  assert.equal(b.toString('latin1', 0, 4), 'FLC1')
  const count = b.readUInt32LE(4)
  assert.equal(count, points25.length / 16, 'burn days follow the point register')
  let p = 8
  const sizes = new Uint32Array(count)
  for (let i = 0; i < count; i++) {
    let v = 0, scale = 1, c
    do {
      c = b[p++]
      v += (c & 127) * scale
      scale *= 128
    } while (c & 128)
    sizes[i] = v
  }
  const out = {}
  for (let i = 0, o = p; i < count && (out.single == null || out.daily == null); o += sizes[i], i++) {
    const codes = new Set([...b.subarray(o, o + sizes[i])].filter((d) => d < 254))
    if (out.single == null && sizes[i] && codes.size === 1) out.single = points25.readUInt32LE(i * 16)
    if (out.daily == null && codes.size >= 3 && sizes[i] >= 40 && sizes[i] <= 600) out.daily = points25.readUInt32LE(i * 16)
  }
  return out
})()
assert.equal(shapes25.toString('latin1', 0, 4), 'FLA1')
assert.equal(shapes25.readUInt32LE(4), points25.length / 16, 'perimeters follow the point register')
const short = (v) => (v >= 1e6 ? (v / 1e6).toFixed(v >= 1e7 ? 0 : 1) + 'M' : v >= 1e4 ? Math.round(v / 1e3) + 'k' : v >= 1000 ? (v / 1e3).toFixed(1) + 'k' : String(v))

const errors = []
// optional companions may be absent for a few records
// optional companions: a missing file only removes a layer
const optional = /\/atlas\/(lab\/[^/]+\/spectral\.json|lab\/gofer\/[^/]+\/thermal\.json\.gz|days\/\d+\.bin|signals\/\d+\.bin)$/
async function open(viewport, { offline = false } = {}) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', deviceScaleFactor: 1 })
  const page = await context.newPage()
  page.setDefaultTimeout(45000)
  await page.route('**/*', async (route) => {
    const u = route.request().url()
    if (local && u.startsWith(url)) {
      const path = resolve('dist', new URL(u).pathname.slice(new URL(url).pathname.length) || 'index.html')
      if (!path.startsWith(resolve('dist') + sep)) return route.abort()
      return route.fulfill({ path }).catch(() => route.abort())
    }
    if (offline && /^https?:/.test(u) && !u.startsWith(url)) return route.abort()
    return route.continue()
  })
  page.on('pageerror', (e) => errors.push('page error: ' + e.message))
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().startsWith(url) && !optional.test(r.url())) errors.push(r.status() + ' ' + r.url())
  })
  return page
}
async function shot(page, name) {
  await page.waitForTimeout(700)
  await page.screenshot({ path: out + '/' + name + '.jpg', quality: 82 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ': no horizontal overflow')
  console.log('ok', name)
}
const params = (page) => new URL(page.url()).searchParams
const mapReady = (page) => page.waitForFunction(() => window.__atlas?.map?.getLayer('replay-point') && !document.querySelector('.fa-boot'))
const caseReady = (page) => page.waitForFunction(() => document.querySelector('.fa-banner .pill') && !document.querySelector('.fa-opening'))
/** Screen position of a rendered feature of one corpus layer, nearest the centre. */
async function feature(page, layer) {
  await page.waitForFunction((l) => window.__atlas.map.queryRenderedFeatures({ layers: [l] }).length > 0, layer)
  return page.evaluate((l) => {
    const map = window.__atlas.map
    const c = map.getCanvas().getBoundingClientRect()
    const mid = [c.width / 2, c.height / 2]
    const best = map
      .queryRenderedFeatures({ layers: [l] })
      .map((f) => ({ f, p: map.project(f.geometry.coordinates) }))
      .filter(({ p }) => p.x > 30 && p.y > 30 && p.x < c.width - 30 && p.y < c.height - 30)
      .sort((a, b) => Math.hypot(a.p.x - mid[0], a.p.y - mid[1]) - Math.hypot(b.p.x - mid[0], b.p.y - mid[1]))[0]
    return best && { x: c.left + best.p.x, y: c.top + best.p.y, name: best.f.properties.name }
  }, layer)
}

try {
  // ---------------------------------------------------------------- the globe
  let page = await open({ width: 1440, height: 900 })
  await page.goto(url)
  await mapReady(page)
  const chip = (id) => page.locator('.fa-chip.' + id + ' b')
  await page.waitForFunction((n) => document.querySelector('.fa-chip.replay b')?.textContent === String(n), replays)
  await page.waitForFunction((n) => document.querySelector('.fa-chip.event b')?.textContent === n, short(points25.length / 16))
  assert.match(await chip('scar').innerText(), /^\d+(\.\d)?k$/)
  assert.ok((await page.locator('.fa-row').count()) >= 10, 'the list shows records in view')
  await shot(page, 'world')

  // search a place, choose it with the keyboard: the camera flies into its 3D replay
  await page.getByLabel('Search fires, places or IDs').fill('Monchique')
  await page.locator('.fa-hit').first().waitFor()
  await page.keyboard.press('Enter')
  await page.waitForURL(/case=/)
  await caseReady(page)
  await page.locator('.fa-right .tabs').waitFor()
  await page.locator('.fa-bottom .track').waitFor()
  await shot(page, 'search-case')

  // ---------------------------------------------------------------- a dated replay
  await page.goto(url + '?case=' + pt.id)
  await caseReady(page)
  const banner = () => page.locator('.fa-banner .pill').first().innerText()
  assert.match(await banner(), new RegExp('Map ' + pt.steps + ' of ' + pt.steps))
  await page.getByRole('button', { name: 'Previous map' }).click()
  await page.waitForURL(new RegExp('step=' + (pt.steps - 1)))
  assert.match(await banner(), new RegExp('Map ' + (pt.steps - 1) + ' of'))
  // play from the start: the clock runs, maps appear at their own times
  await page.getByRole('button', { name: 'Previous map' }).click()
  await page.keyboard.press('Home')
  await page.locator('.fa-tl .track').focus()
  await page.keyboard.press('Home')
  await page.getByRole('button', { name: 'Play' }).click()
  await page.waitForTimeout(3500)
  await shot(page, 'replay-playing')
  await page.getByRole('button', { name: 'Pause' }).click()
  const playedTo = Number(params(page).get('step')) || 0
  assert.ok(params(page).get('time') || playedTo >= 1, 'pausing writes the replay time to the link')
  // a key event moves the clock to its time
  await page.locator('.ev').first().click()
  assert.ok(params(page).get('time') || params(page).get('step'))
  // layers and opacity
  const burned = page.locator('.fa-right label.layer', { hasText: 'Burned area' })
  await burned.locator('input[type=checkbox]').uncheck()
  assert.equal(await page.evaluate(() => window.__atlas.map.getLayoutProperty('case-scar', 'visibility')), 'none')
  await burned.locator('input[type=checkbox]').check()
  await page.getByRole('button', { name: '2D' }).click()
  await page.getByRole('button', { name: '3D' }).click()
  // analysis: one row per map
  await page.getByRole('tab', { name: 'Analysis' }).click()
  await page.waitForURL(/tab=analysis/)
  assert.equal(await page.locator('.fa-table tbody tr').count(), pt.steps)
  await shot(page, 'analysis')
  // evidence: equal-scale comparison with a similar record
  await page.getByRole('tab', { name: 'Evidence' }).click()
  await page.locator('.fa-sim').first().waitFor()
  await page.locator('.fa-sim button', { hasText: 'Compare' }).first().click()
  await page.waitForURL(/against=/)
  await page.locator('.fa-cmp-pill').waitFor()
  await shot(page, 'compare')
  await page.getByRole('tab', { name: 'About' }).click()
  await page.getByText('What you are seeing').waitFor()
  // back to the globe
  await page.getByRole('button', { name: 'Back to the atlas' }).click()
  await page.locator('.fa-panel').waitFor()
  assert.equal(params(page).get('case'), null)

  // ---------------------------------------------------------------- precise picking on the map
  await page.goto(url + '?at=-8.2,40.2,7.6&layers=replay')
  await mapReady(page)
  const marker = await feature(page, 'replay-point')
  assert.ok(marker, 'a single replay marker is drawn')
  await page.mouse.click(marker.x, marker.y)
  await page.waitForURL(/case=/)
  await caseReady(page)
  assert.equal(await page.locator('.fa-case-title b').innerText(), marker.name)
  await page.goto(url + '?at=-8.0,40.6,9.5&layers=scar')
  await mapReady(page)
  const scar = await feature(page, 'scar-point')
  assert.ok(scar, 'a single burn scar is drawn')
  await page.mouse.click(scar.x, scar.y)
  await page.waitForURL(/pick=/)
  await page.locator('.fa-selected h2').waitFor()
  await shot(page, 'pick')

  // ---------------------------------------------------------------- records without a dated sequence
  await page.goto(url + '?case=' + (chronicle.single ?? globfire) + '&gy=2025')
  await page.locator('.fa-bottom.single').waitFor()
  await page.getByText(/MODIS 500 m burned cells/).waitFor()
  await page.waitForFunction(() => window.__atlas.map.queryRenderedFeatures({ layers: ['case-scar'] }).length > 0)
  await shot(page, 'globfire')
  if (chronicle.daily) {
    // the MODIS burn day of every cell, step by step; FIRMS days appear only up to the cursor
    await page.goto(url + '?case=' + chronicle.daily + '&gy=2025')
    await caseReady(page)
    await page.getByText(/Burn day (\d+) of \1 ·/).waitFor()
    await page.waitForFunction(() => !!window.__atlas.map.getLayer('case-mask'))
    await page.getByRole('button', { name: 'Previous map' }).click()
    await page.waitForURL(/step=/)
    await page.getByText(/Burn day \d+ of \d+ · .* no time of day/).waitFor()
    await shot(page, 'globfire-days')
  }
  if (hourly.length) {
    // an hourly California reconstruction plays from its change lists
    const g = hourly.find((r) => r.steps < 400) ?? hourly[0]
    await page.goto(url + '?case=' + g.id)
    await caseReady(page)
    await page.getByText(new RegExp('Hourly extent ' + g.steps.toLocaleString('en-US') + ' of')).waitFor()
    await page.waitForFunction(() => !!window.__atlas.map.getLayer('case-mask'))
    await page.getByRole('button', { name: 'Play' }).click()
    await page.waitForTimeout(2500)
    await page.getByRole('button', { name: 'Pause' }).click()
    const hour = await page.locator('.fa-banner .pill').first().innerText()
    assert.match(hour, /Hourly extent [\d,]+ of/)
    assert.ok(!hour.startsWith('Hourly extent ' + g.steps.toLocaleString('en-US')), 'playback restarted from the first hour')
    await shot(page, 'gofer')
  }

  // ---------------------------------------------------------------- old links
  await page.goto(url + '?atlas=europe&case=' + pt.id)
  await caseReady(page)
  assert.equal(params(page).get('atlas'), null)
  assert.equal(params(page).get('case'), pt.id)
  await page.goto(url + '?atlas=effis&case=effis-558947')
  await page.getByText(/Area unavailable/).first().waitFor()
  await page.getByText(/Degenerate source geometry/).waitFor()
  await page.goto(url + '?atlas=effis&case=effis-269636')
  await page.getByText(/outside 0–100%/).waitFor()
  await page.goto(url + '?atlas=europe&case=ourense&clock=delivery')
  await caseReady(page)
  await page.locator('.fa-clock button[aria-pressed=true]', { hasText: 'Delivered' }).waitFor()
  await page.getByRole('button', { name: 'Next map' }).click()
  await shot(page, 'ems-delivery')
  await page.goto(url + '?atlas=world&year=2002&cell=1')
  await mapReady(page)
  await page.waitForFunction(() => document.querySelector('.fa-chip.event em')?.textContent.includes('2002'))
  assert.equal(params(page).get('atlas'), null)
  assert.equal(params(page).get('layers'), 'replay,scar,event')
  await page.goto(url + '?atlas=spain&with=reports')
  await mapReady(page)
  await page.goto(url + '?atlas=europe&case=invalid')
  await page.getByText(/absent from the atlas/).waitFor()
  await page.goto(url + '?incident=pinhao-2019-03-01')
  await page.locator('.app').waitFor()
  await page.close()

  // ---------------------------------------------------------------- phone
  page = await open({ width: 390, height: 844 })
  await page.goto(url)
  await mapReady(page)
  await page.locator('.fa-sheet').waitFor()
  await shot(page, 'mobile')
  await page.locator('.fa-sheet-h').click()
  await page.locator('.fa-sheet.open .fa-row').first().waitFor()
  await page.goto(url + '?case=' + pt.id)
  await caseReady(page)
  await page.locator('.fa-pbar .track').waitFor()
  await page.getByRole('tab', { name: 'Charts' }).click()
  await page.locator('.fa-psheet .chart').first().waitFor()
  await shot(page, 'mobile-case')
  await page.close()

  // ---------------------------------------------------------------- no external services at all
  page = await open({ width: 1280, height: 800 }, { offline: true })
  await page.goto(url + '?case=' + pt.id)
  await page.locator('.fa-offline').waitFor({ timeout: 30000 })
  await caseReady(page)
  await page.locator('.fa-right .tabs').waitFor()
  await shot(page, 'offline-case')
  await page.close()

  assert.deepEqual(errors, [])
  console.log('Atlas checks passed')
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
