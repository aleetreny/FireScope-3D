// Real workflows of the atlas in Chrome, on the production build served under a project prefix
// (or pass the deployed URL). External map services are used when reachable; their failures never fail
// the run, because the atlas must fall back to the relief and borders it ships. A last pass blocks them.
//
//   ATLAS_OFFLINE=1  block every external service in every pass: reproducible and light on graphics. It is the
//                    default for a local build under CI (CI set); ATLAS_OFFLINE=0 lets external services in.
//   ATLAS_TIMEOUT    milliseconds for each wait (45 000; 90 000 under CI)
//   ATLAS_BUDGET     milliseconds for the whole run, after which it stops and names its step (20 minutes)
//   ATLAS_REDUCED_MOTION=1  request the accessible camera transitions on software-rendered CI
//   CHANNEL, SCREENS browser channel and screenshot folder
// Every block opens its own browser context and closes it, so WebGL contexts and annual registers never pile up.
// Closing is bounded in time and the process always exits, with status 1 on any failure.
import { chromium } from 'playwright'
import { mkdirSync, readFileSync, statSync, openSync, closeSync, readSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { resolve, sep } from 'node:path'
import assert from 'node:assert/strict'

const url = process.argv[2] || 'https://offline.invalid/fireline-atlas/'
const local = !process.argv[2]
const env = process.env
const dist = env.ATLAS_DIST || 'dist'
const dataRoot = env.VITE_DATA_BASE?.replace(/\/?$/, '/')
const owns = (urlToCheck) => urlToCheck.startsWith(url) || !!dataRoot && urlToCheck.startsWith(dataRoot)
const offlineRun = env.ATLAS_OFFLINE ? env.ATLAS_OFFLINE === '1' : local && !!env.CI
const timeout = Number(env.ATLAS_TIMEOUT) || (env.CI ? 90000 : 45000)
const budget = Number(env.ATLAS_BUDGET) || 20 * 60000
const out = env.SCREENS || 'node_modules/.cache/atlas-test'
mkdirSync(out, { recursive: true })

// progress, and a watchdog that never lets a stuck browser hold the run
const started = Date.now()
const elapsed = () => ((Date.now() - started) / 1000).toFixed(1) + ' s'
let stage = 'reading the published data'
const section = (name) => {
  stage = name
  console.log('--', name, '·', elapsed())
}
const watchdog = setTimeout(() => {
  console.error('Atlas checks exceeded ' + budget / 1000 + ' s during "' + stage + '"')
  process.exit(1)
}, budget)
watchdog.unref()
/** Settle `work` within `ms` or reject naming `what`. */
function within(ms, work, what) {
  let timer
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(what + ' did not finish within ' + ms / 1000 + ' s')), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

// expectations from the published data, not from the page
// any published file may be stored gzip-compressed under its own name
const bytes = (p) => {
  const b = readFileSync(resolve(dist, 'atlas', p))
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
// the worked case of the chronicle edition: every day of its window from the published burn days and FIRMS days
const WORKED = 21391187
const worked = (() => {
  let days, heat
  try {
    days = bytes('days/2025.bin')
    heat = bytes('signals/2025.bin')
  } catch {
    return undefined
  }
  const count = points25.length / 16
  let i = -1
  for (let k = 0; k < count; k++) if (points25.readUInt32LE(k * 16) === WORKED) i = k
  if (i < 0) return undefined
  let p = 8
  const sizes = new Uint32Array(count)
  for (let k = 0; k < count; k++) {
    let v = 0, scale = 1, c
    do {
      c = days[p++]
      v += (c & 127) * scale
      scale *= 128
    } while (c & 128)
    sizes[k] = v
  }
  for (let k = 0; k < i; k++) p += sizes[k]
  const codes = days.subarray(p, p + sizes[i])
  let h = 8 + count
  for (let k = 0; k < i; k++) h += heat[8 + k] * 10
  const hot = new Map()
  for (let o = h; o < h + heat[8 + i] * 10; o += 10) hot.set(heat[o], { mask: heat[o + 1], first: heat.readUInt16LE(o + 2), last: heat.readUInt16LE(o + 4), count: heat.readUInt16LE(o + 6), peak: heat.readUInt16LE(o + 8) })
  const start = points25.readUInt16LE(i * 16 + 8), end = points25.readUInt16LE(i * 16 + 10)
  const hm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')
  let cum = 0
  return Array.from({ length: end - start + 1 }, (_, d) => {
    const dated = codes.filter((c) => c === d).length
    cum += dated
    const t = hot.get(d)
    return {
      utc_day: new Date(Date.UTC(2025, 0, 1 + start + d)).toISOString().slice(0, 10),
      dated_cells: String(dated),
      cumulative_dated_cells: String(cum),
      event_undated_cells: String(codes.filter((c) => c >= 254).length),
      matched_detections: String(t ? t.count : 0),
      first_utc: t ? hm(t.first) : '',
      last_utc: t ? hm(t.last) : '',
      peak_pixel_mw_rounded: t && t.peak !== 65535 ? String(t.peak) : '',
    }
  })
})()
// date uncertainty of the worked case, read from the published FEQ1 file in the order of the point register
const workedQA = (() => {
  let q
  try {
    q = bytes('event-quality/2025.bin')
  } catch {
    return undefined
  }
  assert.equal(q.toString('latin1', 0, 4), 'FEQ1')
  const count = q.readUInt32LE(4)
  assert.equal(count, points25.length / 16, 'date quality follows the point register')
  assert.ok(q.length >= 8 + 7 * count, 'date quality is complete')
  let i = -1
  for (let k = 0; k < count; k++) if (points25.readUInt32LE(k * 16) === WORKED) i = k
  if (i < 0) return undefined
  return { median: q[8 + i] / 2, p95: q[8 + count + i], max: q[8 + 2 * count + i], relabeled: q.readUInt16LE(8 + 3 * count + 2 * i), shortened: q.readUInt16LE(8 + 5 * count + 2 * i) }
})()
// La Carolina (EFFIS 281119): one mapping, a published profile and a prepared Sentinel-2 pair
const CAROLINA = '281119'
const carolina = (() => {
  const row = maybe('effis/index.json')?.find((r) => r[0] === CAROLINA)
  if (!row) return undefined
  return { row, profile: maybe('effis-profiles/' + row[12] + '.json')?.[CAROLINA], scene: maybe('effis-scenes/' + CAROLINA + '/index.json') }
})()
assert.equal(shapes25.toString('latin1', 0, 4), 'FLA1')
assert.equal(shapes25.readUInt32LE(4), points25.length / 16, 'perimeters follow the point register')
const formatCount = (v) => v.toLocaleString('en-US')

section('launching Chrome' + (offlineRun ? ' · external services blocked' : ''))
const browser = await chromium.launch({
  channel: env.CHANNEL || 'chrome',
  args: [
    '--ignore-gpu-blocklist',
    // a navigation must free the previous document: a cached page keeps its WebGL context and corpus worker
    '--disable-features=BackForwardCache',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage']),
  ],
})
const errors = []
// optional companions may be absent for a few records
// optional companions: a missing file only removes a layer
const optional = /\/atlas\/(lab\/[^/]+\/spectral\.json|lab\/gofer\/[^/]+\/thermal\.json\.gz|days\/\d+\.bin|signals\/\d+\.bin)$/
const desktop = { width: 1440, height: 900 }
async function open(viewport, { offline = offlineRun } = {}) {
  const context = await browser.newContext({
    viewport, serviceWorkers: 'block', acceptDownloads: true,
    deviceScaleFactor: env.ATLAS_SOFTWARE_GL === '1' && viewport.width >= 1000 ? 0.5 : 1,
    reducedMotion: env.ATLAS_REDUCED_MOTION === '1' ? 'reduce' : 'no-preference',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(timeout)
  await page.route('**/*', async (route) => {
    const u = route.request().url()
    const remote = dataRoot && u.startsWith(dataRoot)
    if (local && (u.startsWith(url) || (remote && !env.ATLAS_LIVE_DATA))) {
      const prefix = remote ? dataRoot : url
      const path = resolve(dist, new URL(u).pathname.slice(new URL(prefix).pathname.length) || 'index.html')
      if (!path.startsWith(resolve(dist) + sep)) return route.abort()
      const headers = remote ? { 'access-control-allow-origin': '*' } : undefined
      const r = route.request().headers().range?.match(/^bytes=(\d+)-(\d+)$/)
      if (r) {
        const size=statSync(path).size, start=Number(r[1]), end=Number(r[2])
        if(start>end || end>=size) return route.fulfill({status:416,headers})
        const body=Buffer.alloc(end-start+1)
        const fd=openSync(path,'r')
        try { assert.equal(readSync(fd,body,0,body.length,start), body.length) }
        finally { closeSync(fd) }
        return route.fulfill({status:206,body,headers:{...headers,'content-range':`bytes ${start}-${end}/${size}`,'access-control-expose-headers':'Content-Range'}}).catch(()=>route.abort())
      }
      return route.fulfill({ path, headers }).catch(() => route.abort())
    }
    if (offline && /^https?:/.test(u) && !owns(u)) return route.abort()
    return route.continue()
  })
  page.on('pageerror', (e) => errors.push('page error: ' + e.message))
  page.on('response', (r) => {
    if (r.status() >= 400 && owns(r.url()) && !optional.test(r.url())) errors.push(r.status() + ' ' + r.url())
  })
  return page
}
/** Close a block's page with its whole context; a stuck close is reported and left to the final browser close. */
async function done(page) {
  await within(15000, page.context().close(), 'Closing the page of "' + stage + '"').catch((e) => console.warn(e.message))
}
async function shot(page, name) {
  await page.waitForTimeout(700)
  await page.screenshot({ path: out + '/' + name + '.jpg', quality: 82 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ': no horizontal overflow')
  console.log('ok', name, '·', elapsed())
}
// A fixed delay can elapse before SwiftShader draws its first frame. Observe
// actual clock progress instead, then pause before asking Chrome for a still.
async function playAndPause(page) {
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.waitForFunction(() => {
    const track = document.querySelector('.fa-tl .track')
    if (!track) return false
    const value = Number(track.getAttribute('aria-valuenow'))
    return value > Number(track.getAttribute('aria-valuemin')) && value < Number(track.getAttribute('aria-valuemax'))
  })
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor()
  await page.waitForURL(/[?&](?:time|step)=/)
}
// The effect must be easy to distinguish from observed data, shareable and reversible.
async function checkIllustration(page, single, mobile = false) {
  const toggle = page.getByRole('button', { name: 'Illustrative flames', exact: true })
  if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click()
  await page.waitForFunction(() => {
    const e = window.__atlas
    return e.fx.enabled && e.fx.field && e.map.getLayer('case-fx-ground') && e.map.getLayer('case-fx-flames')
  })
  await page.waitForURL(/[?&]fx=1(?:&|$)/)
  const note = page.locator('.fa-fx-note')
  await note.waitFor()
  assert.match(await note.innerText(), /illustration/i)
  assert.equal(await page.evaluate(() => window.__atlas.fx.field.single), single)
  if (single) assert.equal(await page.getByRole('button', { name: 'Play', exact: true }).count(), 0)
  await shot(page, mobile ? 'illustration-phone' : single ? 'illustration-outline' : 'illustration-sequence')
  assert.equal(await page.evaluate(() => window.__atlas.fx.broken), false)
  await note.locator('button').click()
  await page.waitForFunction(() => {
    const e = window.__atlas
    return !e.fx.enabled && !e.map.getLayer('case-fx-ground') && !e.map.getLayer('case-fx-flames') && !new URLSearchParams(location.search).has('fx')
  })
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

let page, failure
try {
  // ---------------------------------------------------------------- the globe
  section('globe and search')
  page = await open(desktop)
  await page.goto(url)
  await mapReady(page)
  const chip = (id) => page.locator('.fa-chip.' + id + ' b')
  await page.waitForFunction((n) => document.querySelector('.fa-chip.replay b')?.textContent === String(n), replays)
  await page.waitForFunction((n) => document.querySelector('.fa-chip.event b')?.textContent === n, formatCount(points25.length / 16))
  // burn scars count the research outlines first, then EFFIS and Spain once the worker has loaded them
  await page.waitForFunction(() => /^\d{3},\d{3}$/.test(document.querySelector('.fa-chip.scar b')?.textContent ?? ''))
  assert.match(await chip('scar').innerText(), /^\d{3},\d{3}$/)
  assert.ok((await page.locator('.fa-row').count()) >= 10, 'the list shows records in view')
  const research = page.locator('.fa-bench a')
  assert.deepEqual(await research.evaluateAll(links => links.map(link => new URL(link.href).searchParams.get('tool')).sort()),
    ['lab', 'twoClocks', 'vision'])
  assert.equal(await research.evaluateAll(links=>links.some(link=>new URL(link.href).searchParams.has('case'))),false)
  await shot(page, 'world')
  const country = page.getByRole('combobox', { name: 'Country', exact: true })
  await country.selectOption('PT')
  await page.waitForURL(/country=PT/)
  await country.selectOption('')
  await page.waitForFunction(() => !new URLSearchParams(location.search).has('country'))

  // search a place, choose it with the keyboard: the camera flies into its 3D replay
  await page.getByLabel('Search fires, places or IDs').fill('Monchique')
  await page.locator('.fa-hit').first().waitFor()
  await page.keyboard.press('Enter')
  await page.waitForURL(/case=/)
  await caseReady(page)
  await page.locator('.fa-right .tabs').waitFor()
  await page.locator('.fa-bottom .track').waitFor()
  await shot(page, 'search-case')
  const shelf = page.locator('.fa-shelf')
  assert.deepEqual(await shelf.getByRole('button').evaluateAll(buttons =>
    buttons.map(b => b.hasAttribute('data-dates') ? 'dates' : b.dataset.id)),
    ['dossier','analyst','twin3d','dates','compare','proTools'])
  await shelf.getByRole('button', { name:'Compare dates', exact:true }).click()
  await page.locator('.cv-pair').waitFor()
  assert.equal(params(page).get('tool'),'twin3d')
  assert.equal(params(page).get('cv'),'swipe')
  await page.getByRole('button', { name: 'Return to details', exact: true }).click()
  await shelf.waitFor()
  assert.equal(params(page).has('cv'),false)
  await shelf.getByRole('button', { name: 'Read the case file', exact: true }).click()
  await page.locator('.fd[data-rich=true]').waitFor()
  assert.equal(params(page).get('tool'), 'dossier')
  await page.getByRole('button', { name: 'Return to details', exact: true }).click()
  await shelf.waitFor()
  assert.equal(params(page).has('tool'), false)
  await done(page)

  // ---------------------------------------------------------------- a dated replay
  section('dated replay')
  page = await open(desktop)
  await page.goto(url + '?case=' + pt.id)
  await caseReady(page)
  const banner = () => page.locator('.fa-banner .pill').first().innerText()
  assert.match(await banner(), new RegExp('Map ' + pt.steps + ' of ' + pt.steps))
  await page.getByRole('button', { name: 'Previous map' }).click()
  await page.waitForURL(new RegExp('step=' + (pt.steps - 1)))
  assert.match(await banner(), new RegExp('Map ' + (pt.steps - 1) + ' of'))
  // The focused slider and the window both receive this event. Move only once.
  await page.locator('.fa-tl .track').focus()
  await page.keyboard.press('ArrowLeft')
  await page.waitForURL(new RegExp('step=' + (pt.steps - 2)))
  assert.match(await banner(), new RegExp('Map ' + (pt.steps - 2) + ' of'))
  await page.keyboard.press('ArrowRight')
  await page.waitForURL(new RegExp('step=' + (pt.steps - 1)))
  assert.match(await banner(), new RegExp('Map ' + (pt.steps - 1) + ' of'))
  // play from the start: the clock runs, maps appear at their own times
  await page.getByRole('button', { name: 'Previous map' }).click()
  await page.keyboard.press('Home')
  await page.locator('.fa-tl .track').focus()
  await page.keyboard.press('Home')
  await playAndPause(page)
  await shot(page, 'replay-paused')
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
  await checkIllustration(page, false)
  await page.getByRole('button', { name: '2D' }).click()
  await page.getByRole('button', { name: '3D', exact: true }).click()
  // analysis: one row per map
  await page.getByRole('tab', { name: 'Analysis' }).click()
  await page.waitForURL(/tab=analysis/)
  assert.equal(await page.locator('.fa-table tbody tr').count(), pt.steps)
  await shot(page, 'analysis')
  // evidence: equal-scale comparison with a similar record
  await page.getByRole('tab', { name: 'Evidence' }).click()
  assert.equal(await page.locator('.fa-sim').count(),0)
  await page.locator('.fa-compare-start').click()
  await page.locator('.fa-sim').first().waitFor()
  const imageToggle = page.locator('.fa-scene-card button.btn-sm').first()
  await imageToggle.waitFor()
  const previousImageLabel = await imageToggle.innerText()
  await imageToggle.click()
  assert.notEqual(await imageToggle.innerText(), previousImageLabel)
  await imageToggle.click()
  assert.equal(await imageToggle.innerText(), previousImageLabel)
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
  await done(page)

  // ---------------------------------------------------------------- precise picking on the map
  section('picking')
  page = await open(desktop)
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
  await done(page)

  // ---------------------------------------------------------------- records without a dated sequence
  section('GlobFire records')
  page = await open(desktop)
  await page.goto(url + '?case=' + (chronicle.single ?? globfire) + '&gy=2025')
  await page.locator('.fa-bottom.single').waitFor()
  await page.getByText(/MODIS 500 m burned cells/).waitFor()
  await page.waitForFunction(() => window.__atlas.map.queryRenderedFeatures({ layers: ['case-scar'] }).length > 0)
  await shot(page, 'globfire')
  // any GlobFire event offers its daily series; only the worked case links its ready ZIP
  const dailySection = () => page.locator('.fa-right section', { has: page.locator('.section-h', { hasText: 'Daily series' }) })
  await dailySection().getByRole('button', { name: 'Download the daily series as CSV' }).waitFor()
  assert.equal(await dailySection().getByRole('link', { name: /Worked case ZIP/ }).count(), 0)
  if (worked) {
    await page.goto(url + '?case=' + WORKED + '&gy=2025')
    await caseReady(page)
    const zip = dailySection().getByRole('link', { name: /Worked case ZIP/ })
    assert.equal(await zip.getAttribute('href'), 'https://github.com/aleetreny/fireline-atlas/releases/download/atlas-chronicle-v2/event-2025-21391187.zip')
    assert.match(await dailySection().getByRole('link', { name: /Scientific edition/ }).getAttribute('href'), /releases\/tag\/atlas-chronicle-v2$/)
    assert.match(await dailySection().getByRole('link', { name: /Methods/ }).getAttribute('href'), /blob\/atlas-chronicle-v2\/docs\/CHRONICLE\.md$/)
    const [download] = await Promise.all([page.waitForEvent('download'), dailySection().getByRole('button', { name: 'Download the daily series as CSV' }).click()])
    assert.equal(download.suggestedFilename(), 'globfire-2025-' + WORKED + '-daily.csv')
    const [head, ...lines] = readFileSync(await download.path(), 'utf8').trim().split('\n').map((l) => l.split(','))
    const rows = lines.map((l) => Object.fromEntries(head.map((k, j) => [k, l[j]])))
    assert.equal(rows.length, worked.length, 'one row per day of the window, empty days included')
    for (const [j, want] of worked.entries()) for (const [k, v] of Object.entries(want)) assert.equal(rows[j][k], v, rows[j].utc_day + ' ' + k)
    assert.ok(rows.every((r) => r.year === '2025' && r.event === String(WORKED) && r.event_conflicting_cells === '0'))
    // figures of the v2 edition (native MCD64A1.061 grid): every cell dated, FIRMS unchanged from v1
    assert.deepEqual([rows[0].utc_day, rows.at(-1).utc_day, rows.at(-1).cumulative_dated_cells, rows[0].event_undated_cells], ['2025-08-13', '2025-08-26', '1767', '0'])
    assert.deepEqual(rows.map((r) => Number(r.dated_cells)), [16, 44, 98, 585, 677, 191, 109, 8, 10, 23, 0, 3, 0, 3])
    assert.equal(rows.reduce((sum, r) => sum + Number(r.matched_detections), 0), 4228)
    const by = Object.fromEntries(rows.map((r) => [r.utc_day, r]))
    assert.deepEqual([by['2025-08-17'].dated_cells, by['2025-08-17'].matched_detections, by['2025-08-17'].platforms], ['677', '1697', 'Terra|Aqua|Suomi NPP|NOAA-20'])
    assert.deepEqual([by['2025-08-23'].dated_cells, by['2025-08-23'].matched_detections, by['2025-08-25'].dated_cells, by['2025-08-25'].matched_detections], ['0', '3', '0', '1'])
    assert.equal(by['2025-08-17'].share_of_final_cells, '0.803622')
    console.log('ok', 'globfire-daily-csv')
  }
  if (workedQA) {
    // every GlobFire event states how uncertain its burn dates are; the worked case has fixed figures
    assert.deepEqual(workedQA, { median: 3, p95: 6, max: 7, relabeled: 13, shortened: 0 })
    await page.goto(url + '?case=' + WORKED + '&gy=2025')
    await caseReady(page)
    const qa = page.locator('.fa-dateqa')
    await qa.waitFor()
    const text = await qa.innerText()
    assert.match(text, /Median\s*± 3 days/)
    assert.match(text, /95th percentile\s*6 days/)
    assert.match(text, /Maximum\s*7 days/)
    assert.match(text, /Relabelled\s*13 cells \([\d.]+% of 1,767 dated cells\)/)
    assert.match(text, /Short period\s*0 cells/)
    // the multi-day GlobFire record links its source in About
    await page.getByRole('tab', { name: 'About' }).click()
    assert.match(await page.getByRole('link', { name: 'Source ↗ GWIS' }).getAttribute('href'), /^https:\/\//)
    await page.getByRole('tab', { name: 'Layers' }).click()
    console.log('ok', 'globfire-date-quality')
  }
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
  await done(page)
  if (hourly.length) {
    // an hourly California reconstruction plays from its change lists
    section('hourly reconstruction')
    page = await open(desktop)
    const g = hourly.find((r) => r.steps < 400) ?? hourly[0]
    await page.goto(url + '?case=' + g.id)
    await caseReady(page)
    await page.getByText(new RegExp('Hourly extent ' + g.steps.toLocaleString('en-US') + ' of')).waitFor()
    await page.waitForFunction(() => !!window.__atlas.map.getLayer('case-mask'))
    await playAndPause(page)
    const hour = await page.locator('.fa-banner .pill').first().innerText()
    assert.match(hour, /Hourly extent [\d,]+ of/)
    assert.ok(!hour.startsWith('Hourly extent ' + g.steps.toLocaleString('en-US')), 'playback restarted from the first hour')
    await shot(page, 'gofer')
    await done(page)
  }

  // a research record flagged without a spectral summary never asks for it
  const labIndex = maybe('lab/index.json') ?? {}
  const noSpectral = Object.keys(labIndex).find((k) => labIndex[k]?.spectral === false)
  if (noSpectral) {
    section('lab flags')
    page = await open(desktop)
    const asked = []
    const spy = (r) => r.url().endsWith('/lab/' + noSpectral + '/spectral.json') && asked.push(r.url())
    page.on('request', spy)
    await page.goto(url + '?case=' + noSpectral)
    await page.locator('.fa-bottom:not(.loading-b)').waitFor()
    page.off('request', spy)
    assert.deepEqual(asked, [], noSpectral + ' is flagged without spectral.json')
    await done(page)
  }

  // ---------------------------------------------------------------- EFFIS profile, dated pair and the Spanish orthophoto
  if (carolina?.profile) {
    section('EFFIS profile · La Carolina')
    page = await open(desktop)
    await page.goto(url + '?layers=replay,scar,event&at=-3.6207,38.2780,13.32&case=effis-' + CAROLINA)
    await page.locator('.fa-bottom.single').waitFor()
    await checkIllustration(page, true)
    const p = carolina.profile
    assert.deepEqual([carolina.row[6], p.first, p.last, p.components, p.firms], [2, '2025-09-10 12:27:00', '2025-09-10 12:27:00', 1, []])
    const card = page.locator('.fa-effis')
    await card.waitFor()
    const text = await card.innerText()
    assert.match(text, /Area of the geometry\s*1\.51 ha · EPSG:3035/)
    assert.match(text, /EFFIS area\s*2 ha, rounded by EFFIS/)
    assert.match(text, /Perimeter\s*607 m · geodesic/)
    assert.match(text, /Parts\s*1 polygon/)
    assert.match(text, /First mapping\s*10 Sep 2025 · 12:27/)
    assert.match(text, /Last mapping\s*10 Sep 2025 · 12:27 · single mapping/)
    assert.match(text, /These dates cannot establish when the fire started or ended/)
    assert.match(text, /Other natural cover\s*100%/)
    await card.locator('.fa-firms-zero').waitFor()
    assert.equal(await card.getByRole('button', { name: 'Download the FIRMS days as CSV' }).isDisabled(), true)
    const kpis = await page.locator('.fa-bottom.single .fa-kpis').innerText()
    assert.match(kpis, /1\.51 ha/)
    assert.match(kpis, /Geometry area · EFFIS 2 ha rounded/)
    assert.match(kpis, /607 m/)
    const [download] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: 'Download the EFFIS profile as JSON' }).click()])
    assert.equal(download.suggestedFilename(), 'effis-' + CAROLINA + '-profile.json')
    const saved = JSON.parse(readFileSync(await download.path(), 'utf8'))
    assert.deepEqual([saved.id, saved.areaHa, saved.perimeterM, saved.effisRoundedHa, saved.firms], [CAROLINA, p.areaHa, p.perimeterM, 2, []])
    // the orthophoto sits over the mosaic and under the burn, transparent outside Spain, with its own opacity
    const ortho = await page.evaluate(() => {
      const m = window.__atlas.map
      const ids = m.getStyle().layers.map((l) => l.id)
      return { tiles: m.getSource('pnoa').tiles[0], above: ids.indexOf('pnoa') > ids.indexOf('sat'), below: ids.indexOf('pnoa') < ids.indexOf('case-scar'), max: m.getMaxZoom(), vis: m.getLayoutProperty('pnoa', 'visibility') }
    })
    assert.match(ortho.tiles, /^https:\/\/www\.ign\.es\/wms-inspire\/pnoa-ma\?.*LAYERS=OI\.OrthoimageCoverage.*BBOX=\{bbox-epsg-3857\}.*TRANSPARENT=TRUE/)
    assert.deepEqual([ortho.above, ortho.below, ortho.vis], [true, true, 'visible'])
    assert.ok(ortho.max >= 19, 'street-level zoom')
    const row = page.locator('.fa-right label.layer', { hasText: 'Orthophoto PNOA' })
    await row.locator('input[type=range]').fill('0.4')
    assert.deepEqual(await page.evaluate(() => window.__atlas.map.getPaintProperty('pnoa', 'raster-opacity').at(-1)), 0.4)
    await row.locator('input[type=checkbox]').uncheck()
    assert.equal(await page.evaluate(() => window.__atlas.map.getLayoutProperty('pnoa', 'visibility')), 'none')
    const switchBase = page.getByRole('group', { name: 'Basemap' })
    await switchBase.getByText('Map', { exact: true }).click()
    await page.waitForURL(/base=map/)
    await switchBase.getByText('Satellite', { exact: true }).click()
    await page.waitForFunction(() => !new URLSearchParams(location.search).has('base') && window.__atlas.map.getContainer().dataset.base === 'satellite')
    assert.equal(await page.evaluate(() => window.__atlas.map.getLayoutProperty('pnoa', 'visibility')), 'none')
    await row.locator('input[type=checkbox]').check()
    if (carolina.scene) {
      // the dated pair stays off until chosen, then one scene at a time is draped over its box
      const scene = page.locator('.fa-scene')
      await scene.waitFor()
      assert.match(await scene.innerText(), /Before\s*6 Sep 2025 · 11:10 UTC[\s\S]*After\s*14 Sep 2025 · 11:10 UTC/)
      assert.match(await scene.innerText(), /ERA5 · 10 Sept? 2025/i)
      assert.equal(await scene.locator('.fa-scene-wx tbody tr').count(), 24)
      assert.equal(await page.evaluate(() => !!window.__atlas.map.getLayer('case-after') && window.__atlas.map.getLayoutProperty('case-after', 'visibility') === 'visible'), false)
      await scene.getByRole('button', { name: /^After/ }).click()
      await page.waitForFunction(() => window.__atlas.map.getLayer('case-after') && window.__atlas.map.getLayoutProperty('case-after', 'visibility') === 'visible')
      await page.locator('.fa-banner .fa-scene-date', { hasText: /14 Sept? 2025/ }).waitFor()
      const coords = await page.evaluate(() => window.__atlas.map.getSource('case-after').coordinates)
      const [w, s, e, n] = carolina.scene.bbox
      assert.deepEqual(coords, [[w, n], [e, n], [e, s], [w, s]])
      await scene.getByRole('button', { name: /^Before/ }).click()
      await page.waitForFunction(() => window.__atlas.map.getLayoutProperty('case-surface', 'visibility') === 'visible' && window.__atlas.map.getLayoutProperty('case-after', 'visibility') === 'none')
      await page.locator('.fa-right label.layer', { hasText: 'Before · 6 Sep' }).waitFor()
    }
    // any record can search an external catalogue for scenes on demand, with an announced state
    const finder = page.locator('.fa-sf')
    await finder.getByRole('button', { name: 'Find scenes before and after' }).click()
    await page.waitForFunction(() => /^(Search failed: .+|\d+ before and \d+ after\.)$/.test(document.querySelector('.fa-sf [role=status]')?.textContent ?? ''))
    assert.equal(await finder.getAttribute('aria-busy'), 'false')
    await shot(page, 'effis-carolina')
    await done(page)
  }

  // ---------------------------------------------------------------- old links, in a fresh context
  section('old links')
  page = await open(desktop)
  await page.goto(url + '?atlas=europe&case=' + pt.id)
  await caseReady(page)
  assert.equal(params(page).get('atlas'), null)
  assert.equal(params(page).get('case'), pt.id)
  await page.goto(url + '?atlas=effis&case=effis-558947')
  await page.getByText(/Area unavailable/).first().waitFor()
  await page.getByText(/Degenerate source geometry/).waitFor()
  await page.goto(url + '?atlas=effis&case=effis-269636')
  await page.getByText(/outside 0–100%/).waitFor()
  await page.goto(url + '?atlas=europe&case=ourense&clock=delivery&time=2025-08-26T22:30:00Z&render=measured')
  await caseReady(page)
  await page.locator('.fa-clock button[aria-pressed=true]', { hasText: 'Delivered' }).waitFor()
  // The eighth acquisition was delivered fourth. The seventh was not
  // delivered until September and must not leak into the August mosaic.
  await page.locator('.fa-banner', {hasText:'Map 8 of 10'}).waitFor()
  await page.locator('.fa-mark.sel .full',{hasText:'Map 8 ·'}).waitFor({state:'attached'})
  await page.waitForFunction(() => window.__atlas.map.queryRenderedFeatures({layers:['case-front']}).some(f=>f.properties.i===7))
  assert.deepEqual(await page.evaluate(()=>window.__atlas.map.getFilter('case-scar')),['<=',['get','deliveryRank'],3])
  assert.equal(await page.evaluate(()=>window.__atlas.map.queryRenderedFeatures({layers:['case-scar']}).some(f=>![0,1,2,7].includes(f.properties.i))),false)
  await page.getByRole('button', { name: 'Next map' }).click()
  await page.locator('.fa-banner', {hasText:'Map 4 of 10'}).waitFor()
  await page.waitForURL(/[?&]step=4(?:&|$)/)
  await page.getByRole('button', {name:'Acquired', exact:true}).click()
  await page.waitForFunction(()=>window.__atlas.map.getFilter('case-scar')[1][1]==='i')
  await page.getByRole('button', {name:'Delivered', exact:true}).click()
  await page.locator('.fa-banner', {hasText:'Map 4 of 10'}).waitFor()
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
  section('shared atlas and specialist replays')
  for (const [id, maps] of [['larouco-2025-08',5], ['pinhao-2019-03-01',226]]) {
    await page.goto(url + '?case=' + id + '&render=measured')
    await caseReady(page)
    assert.equal(params(page).get('case'),id)
    assert.equal(await page.locator('.fa-case-access a').getAttribute('href'), '?incident=' + id)
    const indices = await page.evaluate(async () => {
      const data = await window.__atlas.map.getSource('case').getData()
      return new Set(data.features.map(f => f.properties.i)).size
    })
    assert.equal(indices, maps)
    if (maps === 226) {
      assert.match(await page.locator('.fa-banner .pill').innerText(), /12:48:00/)
      assert.match(await page.locator('.ev-finding').first().innerText(), /4 s/)
      assert.deepEqual(await page.evaluate(() => window.__atlas.map.getFilter('case-scar')), ['==',['get','i'],225])
    }
    assert.equal(await page.getByRole('button',{name:'Resources and response'}).count(),0)
    await page.locator('.fa-shelf [data-id=dossier]').click()
    await page.locator('.fd [data-section=response] summary').click()
    await page.locator('.fd [data-section=response][open]').waitFor()
    assert.equal(await page.locator('.fd-ics').count(),0)
  }
  await page.goto(url + '?incident=pinhao-2019-03-01')
  await page.locator('.app').waitFor()
  await done(page)

  // ---------------------------------------------------------------- phone
  section('phone')
  page = await open({ width: 390, height: 844 })
  await page.goto(url)
  await mapReady(page)
  await page.locator('.fa-sheet').waitFor()
  await shot(page, 'mobile')
  await page.locator('.fa-sheet-h').click()
  await page.locator('.fa-sheet.open .fa-row').first().waitFor()
  // Exercise manual activation from a known state. Otherwise the first DEM
  // can switch the effect on between reading aria-pressed and tapping it.
  await page.goto(url + '?case=' + pt.id + '&render=measured')
  await caseReady(page)
  await page.locator('.fa-pbar .track').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Illustrative flames', exact: true }).getAttribute('aria-pressed'), 'false')
  await checkIllustration(page, false, true)
  await page.getByRole('tab', { name: 'Charts' }).click()
  await page.locator('.fa-psheet .chart').first().waitFor()
  await shot(page, 'mobile-case')
  await done(page)

  // ---------------------------------------------------------------- no external services at all
  section('no external services')
  page = await open({ width: 1280, height: 800 }, { offline: true })
  await page.goto(url + '?case=' + pt.id)
  await page.locator('.fa-offline').waitFor()
  await caseReady(page)
  await page.locator('.fa-right .tabs').waitFor()
  await page.waitForFunction(() => {
    const m = window.__atlas.map
    const z = m.queryTerrainElevation([-7.4424,40.42])
    return m.getTerrain() && z!=null && z>50 && m.getLayer('case-surface')
  })
  await shot(page, 'offline-case')
  await done(page)

  section('case files, clocks and analogues')
  page = await open(desktop)
  await page.goto(url + '?case=effis-281119&tool=dossier&lang=es')
  await caseReady(page)
  const file = page.locator('.fd[data-rich=true]')
  await file.waitFor()
  assert.equal(await file.locator('[data-section]').count(),14)
  await file.locator('[data-section=exposure] summary').click()
  assert.match(await file.locator('[data-section=exposure]').innerText(),/Worldpop|WorldPop/i)
  const [jsonFile] = await Promise.all([page.waitForEvent('download'),file.locator('button',{hasText:'JSON'}).click()])
  const dossier = JSON.parse(readFileSync(await jsonFile.path(),'utf8'))
  assert.equal(dossier.id,'effis-281119')
  assert.equal(dossier.sections.terrain.facts.find(f=>f.key==='footprintMean').value,587.6)
  assert.equal(dossier.sections.terrain.facts.find(f=>f.key==='gridCentres').value,265)
  assert.equal(dossier.sections.thermal.facts.find(f=>f.key==='detections_total').value,0)
  assert.equal(dossier.sections.thermal.facts.find(f=>f.key==='firmsActiveDays').value,0)
  assert.equal(dossier.sections.geometry.facts.find(f=>f.key==='areaGroupN').value,1359)
  assert.equal(dossier.sections.geometry.facts.find(f=>f.key==='areaGroupMedian').value,9)
  assert.equal(dossier.sections.behaviour.facts.find(f=>f.key==='viirsValidCentres').value,0)
  assert.ok(!dossier.sections.behaviour.facts.some(f=>f.key==='viirsWithin'))
  assert.match(await file.locator('.fd-month').innerText(),/Sin centros/)
  assert.equal(await file.locator('.fd-trace').count(),0)
  assert.equal(dossier.sections.exposure.facts.find(f=>f.key==='ghsl2020').kind,'estimated')
  await shot(page,'case-file')
  await page.goto(url + '?case=21391187&gy=2025&tool=dossier')
  await file.waitFor()
  assert.match(await file.locator('.fd-links').textContent(), /effis-278475/)
  assert.match(await file.locator('[data-series=modis]').innerText(), /12 \/ 12/)
  await file.locator('.fd-trace input').fill('0')
  await file.locator('.fd-seek').click()
  await page.waitForURL(u=>u.searchParams.get('step')==='1')
  await file.locator('.fd-current').waitFor()
  assert.doesNotMatch(await page.getByRole('slider',{name:'Replay time'}).getAttribute('aria-valuetext'), /\d\d:\d\d/)
  await file.locator('.fd-skip').click()
  await file.getByRole('searchbox').fill('median')
  assert.ok(await file.locator('[data-section=geometry]').count())
  await file.getByRole('searchbox').fill('')
  await file.locator('.fd-current').waitFor()
  await page.goto(url + '?case=pt-127&tool=dossier&lang=es')
  await file.waitFor()
  assert.match(await file.locator('aside.fd-caveat').innerText(),/8 jun 2024[\s\S]*6 ago 2024/)
  await page.goto(url + '?case=gofer-2020-bobcat')
  await caseReady(page)
  await page.locator('.fa-shelf [data-id=dossier]').click()
  await file.waitFor()
  await file.locator('[data-section=response][open]').waitFor()
  await page.locator('.fd-ics input').fill('2')
  await page.locator('.fd-ics').getByText(/^3\//).waitFor()
  await shot(page,'case-reports')
  await page.goto(url + '?case=pt-icnf-ardida_1975_1989-1&tool=dossier')
  await file.waitFor()
  await shot(page,'expanded-polygon')
  await page.goto(url + '?case=au-v4-74948&tool=dossier')
  await file.waitFor()
  await caseReady(page)
  // A lost fragment reduced the original 2.93° footprint to 2.34°.
  const span = await page.evaluate(async () => {
    const data = await window.__atlas.map.getSource('case').getData()
    const xs = data.features.flatMap(f => f.geometry.coordinates.flat(2).map(p => p[0]))
    return Math.max(...xs) - Math.min(...xs)
  })
  assert.ok(span > 2.88 && span < 2.98, 'regional geometry supplement is missing or incorrect')
  await page.goto(url + '?case=au-v4-2307&tool=dossier')
  await file.waitFor()
  assert.doesNotMatch(await file.locator('[data-section=timeline]').textContent(), /1899/)
  assert.match(await file.locator('[data-section=quality]').textContent(), /1899-12-30/)
  await page.goto(url + '?case=1999_AZ-PHD-Y760_SHIRTTAIL&lang=es')
  await page.locator('.fd-unlocated .fd[data-rich=true]').waitFor()
  assert.match(await page.locator('.fd-unlocated').innerText(), /Sin coordenadas válidas/)
  await shot(page,'expanded-unlocated')
  await page.goto(url + '?case=pt-081&lang=es&tool=analyst')
  const ask = page.locator('.fa-ask')
  await ask.getByRole('textbox').fill('¿Qué superficie ardió en el paso 2?')
  await ask.getByRole('button',{name:'Calcular'}).click()
  const jump = ask.locator('.fa-jump')
  assert.match(await jump.getAttribute('href'), /step=2(?:&|$)/)
  await jump.click()
  await page.waitForURL(u=>u.searchParams.get('step')==='2')
  await shot(page,'analyst')
  await ask.getByRole('textbox').fill('¿Quién provocó el incendio?')
  await ask.getByRole('button',{name:'Calcular'}).click()
  await ask.getByText(/No puedo calcularlo/).waitFor()
  assert.equal(await page.locator('.fa-tool-bar option[value=vision]').count(),0)
  await page.goto(url+'?case=pt-081&lang=es&tool=vision&step=2')
  await page.locator('.library .fa-vision').waitFor()
  assert.equal(params(page).has('case'),false)
  assert.equal(params(page).has('step'),false)
  assert.equal(await page.locator('video').count(),0)
  const vision=page.locator('.fa-vision')
  await vision.getByRole('button',{name:'Evo'}).click()
  await vision.locator('.fv-score').waitFor()
  assert.match(await vision.locator('.fv-score').innerText(),/IoU 0[.]/)
  assert.match(await vision.textContent(),/59\/89/)
  await vision.getByLabel('Anotación manual').check()
  assert.equal(await vision.getByLabel('Anotación manual').isChecked(),true)
  await shot(page,'vision')
  await page.goto(url + '?case=larouco-2025-08&tool=twoClocks&time=2025-08-21T03:38:39.755218Z')
  const clocks = page.locator('.tc-v2')
  await page.waitForFunction(()=>document.querySelector('.tc-v2 select[title]')?.value === 'EMSR837_AOI01_DEL_MONIT01_v1')
  assert.equal(params(page).get('case'),'ourense')
  assert.equal(params(page).get('time'),'2025-08-21T03:38:39.755218Z')
  await clocks.getByText('First',{exact:true}).click()
  assert.equal(await page.locator('.fa-banner,.fa-bottom,.fa-case-title .tb-meta').count(),0)
  await page.waitForURL(/cutoff=/)
  const cutoff = params(page).get('cutoff')
  await clocks.getByRole('button',{name:'Next',exact:true}).click()
  await page.waitForFunction(s=>new URLSearchParams(location.search).get('cutoff')!==s,cutoff)
  const later = params(page).get('cutoff')
  assert.ok(Date.parse(later)>Date.parse(cutoff))
  await page.reload()
  await clocks.getByText('First',{exact:true}).waitFor()
  assert.equal(params(page).get('cutoff'),later)
  await shot(page,'two-clocks')
  await page.locator('.fa-tool-bar select').first().selectOption('compare')
  await page.locator('[aria-label="Choose match"]').waitFor()
  assert.equal(await page.locator('[aria-label="Choose match"] option').count(),20)
  await shot(page,'analogues')
  await page.getByRole('tab',{name:'Layers'}).click()
  await caseReady(page)
  assert.equal(params(page).has('cutoff'),false)
  await page.goto(url+'?tool=lab')
  const labPanel=page.locator('.prediction-lab')
  await labPanel.locator('.pl-growth-audit').waitFor()
  assert.match(await labPanel.innerText(), /57[.,]1/)
  await labPanel.locator('.pl-sensitivity summary').click()
  assert.match(await labPanel.innerText(), /79[.,]3/)
  await labPanel.getByRole('button',{name:'GOFER',exact:true}).click()
  await labPanel.locator('.pl-abstain').first().waitFor()
  await labPanel.getByRole('button',{name:'CEMS',exact:true}).click()
  await labPanel.locator('table').first().waitFor()
  await shot(page,'lab-cems')
  assert.equal(params(page).has('case'),false)
  await page.locator('.library .fa-backbtn').click()
  await page.locator('.fa-bench').first().waitFor()
  await done(page)
  page = await open({width:390,height:844})
  await page.goto(url + '?case=pt-081&lang=pt&tool=dossier')
  const mobileFile=page.locator('.fa-psheet .fd[data-rich=true]')
  await mobileFile.waitFor()
  await page.locator('.fa-sheet-text').click()
  assert.match(await mobileFile.locator('.fd-split').innerText(),/572[\s\S]*494[\s\S]*0/)
  assert.match(await mobileFile.innerText(),/Sentinel-2 · NBR · 8[.\s]?086/)
  const trees=mobileFile.locator('.fd-land tbody tr').first()
  assert.match(await trees.innerText(),/Arvoredo[\s\S]*53,1 %[\s\S]*66,5 %/)
  assert.ok(await mobileFile.evaluate(el=>el.scrollWidth<=el.clientWidth))
  const [csvFile]=await Promise.all([page.waitForEvent('download'),mobileFile.locator('.fd-exports button',{hasText:'CSV'}).click()])
  const contents=readFileSync(await csvFile.path(),'utf8')
  assert.match(contents,/viirsWithin,494,cells,2022-08,derived/)
  await shot(page,'case-file-mobile')
  await page.getByRole('button',{name:'Fechar',exact:true}).click()
  assert.equal(await page.locator('.fa-psheet').count(),0)
  await done(page)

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
  console.error('Atlas checks failed during "' + stage + '" after ' + elapsed())
  console.error(failure)
} else console.log('Atlas checks passed · ' + elapsed())
// Chrome helpers (its crash reporter) can outlive the browser and hold its inherited output pipes open,
// which would keep Node waiting forever: exit as soon as our own output is written.
await Promise.all([process.stdout, process.stderr].map((stream) => new Promise((done) => stream.write('', done))))
process.exit(failure ? 1 : 0)
