// Browser checks of the two-moment comparison in Chrome with WebGL, on the real engine and data.
//   cd frontend && node src/modules/chronoview/chronoview.browser.mjs [outDir]
// Needs frontend/public/atlas (the edition's atlas tree; a read-only link to it is enough).
// BASE=http://127.0.0.1:5173 reuses a running Vite server; otherwise one is started on a free port.
// LIVE=0 skips the record that queries Sentinel-2 at Planetary Computer.
import { chromium } from 'playwright'
import { spawn, execSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const here = dirname(fileURLToPath(import.meta.url))
const frontend = resolve(here, '../../..')
const rev = execSync('git rev-parse --short HEAD', { cwd: frontend }).toString().trim() + (execSync('git status --porcelain src/modules/chronoview', { cwd: frontend }).toString().trim() ? '-dirty' : '')
const out = resolve(process.argv[2] ?? join(frontend, '../data/cache/chronoview', rev))
mkdirSync(out, { recursive: true })
if (!existsSync(join(frontend, 'public/atlas/euro-atlas/index.json'))) throw Error('frontend/public/atlas is missing')

async function freePort() {
  return new Promise(res => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }) })
}
let server, base = process.env.BASE
if (!base) {
  const port = await freePort()
  server = spawn(join(frontend, 'node_modules/.bin/vite'), ['--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: frontend, stdio: ['ignore', 'pipe', 'pipe'] })
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(Error('Vite did not start')), 60000)
    server.stdout.on('data', d => { if (String(d).includes('Local:')) { clearTimeout(t); res() } })
  })
  base = `http://127.0.0.1:${port}`
}
const harness = base + '/src/modules/chronoview/harness.html'
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--ignore-gpu-blocklist'] })
const axe = readFileSync(join(frontend, 'node_modules/axe-core/axe.min.js'), 'utf8')
const report = { rev, started: new Date().toISOString(), base, results: [] }
let failures = 0
let lastErrors = []

async function open(query, viewport = { width: 1440, height: 900 }) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, hasTouch: viewport.width < 640 })
  const errors = []
  lastErrors = errors
  page.on('pageerror', e => errors.push(e.message))
  page.on('crash', () => errors.push('renderer crashed'))
  // replaceState may run before the first load event. Count actual document
  // requests so any unplanned reload, even one to the identical URL, fails.
  let documents = 0
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame() && ++documents > 1)
      errors.push('reloaded: ' + request.url())
  })
  await page.goto(harness + '?' + query)
  await page.waitForSelector('.cv', { timeout: 90000 })
  await page.waitForFunction(() => window.__cv?.engine?.map?.getLayer('cv-a-fill'), null, { timeout: 60000 })
  return { page, errors }
}
async function settle(page, ms = 2500) {
  await page.waitForTimeout(ms)
  await page.evaluate(() => new Promise(r => { const m = window.__cv.engine.map; if (m.loaded()) r(); else m.once('idle', () => r()); setTimeout(() => r(), 8000) }))
}
const q = page => page.evaluate(() => Object.fromEntries(new URLSearchParams(location.search)))
const state = page => page.evaluate(() => {
  const host = window.__cv.engine.map
  const b = document.querySelector('.cv-second')?.cvMap
  const cam = m => m && { c: m.getCenter().toArray(), z: m.getZoom(), p: m.getPitch(), r: m.getBearing(), pad: m.getPadding() }
  const count = (m, src) => m?.getSource(src)?.serialize().data?.features?.length ?? null
  return {
    host: cam(host), b: cam(b),
    hostScar: host.getLayer('case-scar') ? host.getLayoutProperty('case-scar', 'visibility') ?? 'visible' : null,
    hostCv: host.getLayersOrder().filter(l => l.startsWith('cv-')),
    bCase: b ? b.getLayersOrder().filter(l => /^(case-|sel-|inspection-)/.test(l)) : [],
    aExt: count(host, 'cv-a-ext'), bExt: count(b, 'cv-b-ext'),
    aRaster: !!host.getLayer('cv-a-raster'), bRaster: !!b?.getLayer('cv-b-raster'),
    aScene: !!host.getLayer('cv-a-scene'), bScene: !!b?.getLayer('cv-b-scene'),
    canvases: document.querySelectorAll('canvas.maplibregl-canvas').length,
    stage: !!document.querySelector('.cv-stage:not([hidden])'),
    hostStep: document.querySelector('[data-testid=host-step]')?.textContent,
    second: (() => { const r = document.querySelector('.cv-second')?.getBoundingClientRect(); return r && { x: r.x, y: r.y, w: r.width, h: r.height } })(),
    clip: document.querySelector('.cv-second')?.style.clipPath ?? null,
    tags: [...document.querySelectorAll('.cv-tag')].map(t => t.textContent),
    change: document.querySelector('.cv-change')?.textContent,
    notes: [...document.querySelectorAll('.cv-limits li')].map(l => l.textContent),
  }
})
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps
function sameCamera(a, b, what) {
  assert.ok(near(a.c[0], b.c[0], 1e-7) && near(a.c[1], b.c[1], 1e-7), what + ': centre ' + a.c + ' vs ' + b.c)
  assert.ok(near(a.z, b.z) && near(a.p, b.p, 1e-4) && near(a.r, b.r, 1e-4), what + ': zoom/pitch/bearing')
}
async function audit(page) {
  await page.addScriptTag({ content: axe })
  return page.evaluate(async () => {
    const r = await window.axe.run(['.cv', '.cv-stage'].map(s => document.querySelector(s)).filter(Boolean), { runOnly: ['wcag2a', 'wcag2aa'] })
    return r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => v.id + ' ×' + v.nodes.length)
  })
}
async function run(name, fn) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  const t0 = Date.now()
  const entry = { name, ok: false, ms: 0, notes: [] }
  try {
    await fn(entry)
    entry.ok = true
  } catch (e) {
    failures++
    entry.error = String(e?.stack ?? e).split('\n').slice(0, 4).join(' | ') + (lastErrors.length ? ' | page: ' + lastErrors.join(' / ') : '')
  }
  entry.ms = Date.now() - t0
  report.results.push(entry)
  console.log((entry.ok ? 'ok   ' : 'FAIL ') + name + ' (' + entry.ms + ' ms)' + (entry.error ? '\n     ' + entry.error : ''))
}
const shot = (page, name) => page.screenshot({ path: join(out, name + '.png') })

await run('Ourense · curtain, keyboard, drag, delivery clock and out-of-order deliveries (desktop, es)', async e => {
  const { page, errors } = await open('case=ourense&lang=es')
  await page.waitForSelector('.cv-second canvas')
  await settle(page)
  let s = await state(page)
  assert.deepEqual([(await q(page)).cv, (await q(page)).cva, (await q(page)).cvb], ['swipe', 's9', 's10'])
  assert.equal(s.hostScar, 'none', 'the host replay is hidden while comparing')
  assert.deepEqual(s.bCase, [], 'the second view carries no case layer')
  assert.equal(s.aExt, 9)
  assert.equal(s.bExt, 10)
  sameCamera(s.host, s.b, 'curtain')
  assert.equal(s.canvases, 2)
  await shot(page, 'ourense-curtain-desktop-es')
  const handle = page.locator('.cv-handle')
  await handle.focus()
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft')
  assert.equal(await handle.getAttribute('aria-valuenow'), '40')
  assert.equal((await q(page)).cvx, '40')
  s = await state(page)
  assert.match(s.clip, /40%/)
  assert.equal(s.hostStep, '10/10', 'arrow keys on the curtain never step the replay')
  await page.keyboard.press('End')
  assert.equal(await handle.getAttribute('aria-valuenow'), '100')
  await page.keyboard.press('Home')
  for (let i = 0; i < 6; i++) await page.keyboard.press('PageUp')
  assert.equal(await handle.getAttribute('aria-valuenow'), '60')
  const box = await handle.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(342, box.y + 10, { steps: 6 })
  await page.mouse.up()
  const dragged = Number(await handle.getAttribute('aria-valuenow'))
  assert.ok(Math.abs(dragged - 30) <= 1, 'drag to 30 %: ' + dragged)
  await page.getByRole('button', { name: 'entregado' }).click()
  await settle(page, 800)
  let url = await q(page)
  assert.equal(url.cvk, 'delivery')
  assert.ok(/^p\d+$/.test(url.cva) && /^p\d+$/.test(url.cvb))
  // Fourth delivery in time is MONIT07 (observed 26 Aug), before MONIT03 and MONIT04 arrived.
  await page.locator('input[aria-label="Elegir mapa B"]').fill('3')
  await settle(page, 600)
  s = await state(page)
  url = await q(page)
  assert.equal(url.cvb, 'p8')
  assert.equal(s.bExt, 4, 'by delivery, B knows maps 1, 2, 3 and 8 only')
  assert.match(s.tags[1], /Entrega 4 de 10/)
  await shot(page, 'ourense-delivery-out-of-order')
  // Walk B both ways, then share the link and reload: the same pair, clock and curtain come back.
  await page.getByRole('button', { name: 'Siguiente · B' }).click()
  assert.equal((await q(page)).cvb, 'p4')
  await page.getByRole('button', { name: 'Anterior · B' }).click()
  await page.getByRole('button', { name: 'Anterior · B' }).click()
  assert.equal((await q(page)).cvb, 'p3')
  await page.getByRole('button', { name: 'Siguiente · B' }).click()
  const shared = await q(page)
  assert.equal(shared.cvb, 'p8')
  e.notes.push('a11y: ' + JSON.stringify(await audit(page)))
  await page.reload()
  await page.waitForFunction(() => document.querySelector('.cv-second')?.cvMap?.getLayer('cv-b-fill'), null, { timeout: 60000 })
  await settle(page)
  assert.deepEqual(await q(page), shared)
  s = await state(page)
  assert.equal(s.bExt, 4)
  assert.equal(await page.locator('.cv-handle').getAttribute('aria-valuenow'), shared.cvx)
  assert.equal(errors.filter(x => x.startsWith('reloaded')).length, 1, 'exactly the deliberate reload')
  assert.deepEqual(errors.filter(x => !x.startsWith('reloaded')), [])
  await page.close()
})

await run('Ourense · two views, both cameras lead, 2D/3D, one view and a clean return (desktop, en)', async e => {
  const { page, errors } = await open('case=ourense&lang=en')
  await page.waitForSelector('.cv-second canvas')
  await settle(page)
  const before = (await state(page)).host
  await page.getByRole('button', { name: 'Two views' }).click()
  await settle(page, 1500)
  let s = await state(page)
  assert.ok(near(s.second.w, 570, 2) && near(s.second.x, 570, 2), 'B occupies the right half: ' + JSON.stringify(s.second))
  assert.ok(near(s.host.pad.right, 570, 2), 'the host keeps its centre in the left half')
  assert.ok(near(s.host.c[0], s.b.c[0], 1e-7) && near(s.host.z, s.b.z))
  await shot(page, 'ourense-two-views-desktop-en')
  // A drag on B moves the host by the same amount.
  await page.mouse.move(900, 450)
  await page.mouse.down()
  await page.mouse.move(800, 400, { steps: 8 })
  await page.mouse.up()
  await settle(page, 800)
  s = await state(page)
  assert.ok(!near(s.host.c[0], before.c[0], 1e-6), 'the host followed the second view')
  assert.ok(near(s.host.c[0], s.b.c[0], 1e-7) && near(s.host.c[1], s.b.c[1], 1e-7) && near(s.host.z, s.b.z))
  await page.getByRole('button', { name: '2D' }).click()
  await page.waitForTimeout(900)
  s = await state(page)
  assert.ok(s.host.p < 0.5 && s.b.p < 0.5, '2D is top-down on both')
  assert.equal((await q(page)).cvd, '2d')
  await page.getByRole('button', { name: '3D' }).click()
  await page.waitForTimeout(900)
  s = await state(page)
  assert.ok(s.host.p > 30 && near(s.host.p, s.b.p, 1e-4))
  const camera = s.host
  await page.getByRole('button', { name: 'One view' }).click()
  await settle(page, 600)
  s = await state(page)
  assert.equal(s.canvases, 1)
  assert.equal(s.stage, false)
  assert.equal(s.hostScar, 'visible', 'one view: the replay is back')
  assert.deepEqual(s.hostCv, [])
  assert.ok(near(s.host.pad.right, 0, 1), 'padding restored')
  await page.getByRole('button', { name: 'B', exact: true }).click()
  await settle(page, 600)
  s = await state(page)
  assert.equal(s.hostScar, 'none')
  assert.equal(s.aExt, 10, 'one view showing B')
  await shot(page, 'ourense-one-view-b')
  await page.getByRole('button', { name: 'Replay' }).click()
  await page.getByTestId('toggle-tool').click()
  await settle(page, 600)
  s = await state(page)
  const url = await q(page)
  assert.deepEqual(Object.keys(url).filter(k => k.startsWith('cv')), [], 'every cv parameter cleared on exit')
  assert.equal(s.hostScar, 'visible')
  assert.deepEqual(s.hostCv, [])
  assert.equal(s.canvases, 1)
  assert.ok(near(s.host.c[0], camera.c[0], 1e-6) && near(s.host.z, camera.z, 1e-6), 'the camera is kept on exit')
  assert.equal(s.hostStep, '10/10')
  e.notes.push('a11y: n/a after exit')
  assert.deepEqual(errors, [])
  await page.close()
})

await run('Ourense · replay cut at 21 Aug 12:00 UTC: nothing later unless the archive is opened (desktop, pt)', async e => {
  const { page, errors } = await open('case=ourense&lang=pt&time=2025-08-21T12:00:00Z')
  await page.waitForSelector('.cv-cut')
  await settle(page)
  let s = await state(page)
  let url = await q(page)
  assert.equal(s.hostStep, '3/10')
  assert.deepEqual([url.cva, url.cvb], ['s2', 's3'])
  assert.equal(await page.locator('input[aria-label="Escolher mapa B"]').getAttribute('max'), '2')
  const late = await page.locator('select[aria-label="Momento B"] option:disabled').count()
  assert.ok(late > 0, 'later scenes are listed but disabled')
  await shot(page, 'ourense-cut-closed-pt')
  await page.getByLabel('Incluir o arquivo posterior ao corte').check()
  await settle(page, 500)
  assert.equal(await page.locator('input[aria-label="Escolher mapa B"]').getAttribute('max'), '9')
  assert.equal((await q(page)).cvf, '1')
  await page.locator('input[aria-label="Escolher mapa B"]').fill('9')
  await settle(page, 500)
  s = await state(page)
  assert.match(s.tags[1], /posterior ao corte/)
  await shot(page, 'ourense-cut-open-pt')
  await page.getByLabel('Incluir o arquivo posterior ao corte').uncheck()
  await settle(page, 500)
  url = await q(page)
  assert.equal(url.cvb, 's3', 'closing the archive returns to the last moment before the cut')
  assert.equal(url.cvf, undefined)
  e.notes.push('a11y: ' + JSON.stringify(await audit(page)))
  assert.deepEqual(errors, [])
  await page.close()
  const { page: p2 } = await open('case=ourense&lang=es&time=2025-08-24T00:00:00Z&clock=delivery')
  await settle(p2)
  assert.equal(await p2.getByRole('button', { name: 'observado' }).isDisabled(), true, 'a cut by delivery forces the delivery clock')
  assert.equal((await q(p2)).cvk, 'delivery')
  await p2.close()
})

await run('Ourense · phone 390 px: curtain and stacked views inside the visible map (en)', async e => {
  const { page, errors } = await open('case=ourense&lang=en', { width: 390, height: 844 })
  await page.waitForSelector('.cv-second canvas')
  await settle(page)
  let s = await state(page)
  sameCamera(s.host, s.b, 'phone curtain')
  const handle = await page.locator('.cv-handle').boundingBox()
  assert.ok(handle.y + handle.height < 844 * 0.55, 'the handle sits in the visible map, above the sheet')
  assert.ok(handle.width >= 40, 'touch target')
  await shot(page, 'ourense-curtain-phone-en')
  await page.getByRole('button', { name: 'Two views' }).click()
  await settle(page, 1500)
  s = await state(page)
  assert.ok(s.second.y > 150 && s.second.y + s.second.h <= 844 * 0.55 + 2, 'B is the lower half of the visible map: ' + JSON.stringify(s.second))
  assert.ok(near(s.host.c[0], s.b.c[0], 1e-7))
  await shot(page, 'ourense-two-views-phone-en')
  e.notes.push('a11y: ' + JSON.stringify(await audit(page)))
  assert.deepEqual(errors, [])
  await page.close()
})

await run('GOFER Bobcat · hourly reconstruction, 24 h apart (desktop, pt)', async e => {
  const { page, errors } = await open('case=gofer-2020-bobcat&lang=pt')
  await page.waitForFunction(() => window.__cv.engine.map.getLayer('cv-a-raster'), null, { timeout: 60000 })
  await page.waitForSelector('.cv-second canvas')
  await settle(page)
  const range = page.locator('input[aria-label="Escolher mapa A"]')
  const max = Number(await page.locator('input[aria-label="Escolher mapa B"]').getAttribute('max'))
  await range.fill(String(max - 24))
  await settle(page, 800)
  const s = await state(page)
  assert.ok(s.aRaster && s.bRaster)
  assert.match(s.change, /B é 24 h posterior a A/)
  assert.ok(s.notes.some(n => /reconstrução/.test(n)))
  await shot(page, 'gofer-bobcat-24h-pt')
  e.notes.push('a11y: ' + JSON.stringify(await audit(page)))
  assert.deepEqual(errors, [])
  await page.close()
})

await run('GlobFire 21391187 (2025) · daily MODIS chronology (desktop, es)', async e => {
  const { page, errors } = await open('case=21391187&gy=2025&lang=es')
  await page.waitForFunction(() => window.__cv.engine.map.getLayer('cv-a-raster'), null, { timeout: 60000 })
  await settle(page)
  await page.locator('input[aria-label="Elegir mapa A"]').fill('0')
  await settle(page, 800)
  const s = await state(page)
  assert.match(s.tags[0], /Día 1 de/)
  assert.ok(s.notes.some(n => /MODIS/.test(n)))
  await shot(page, 'globfire-21391187-daily-es')
  assert.deepEqual(errors, [])
  await page.close()
})

await run('EFFIS La Carolina · prepared Sentinel-2 pair, single outline (desktop, es)', async e => {
  const { page, errors } = await open('case=effis-274979&lang=es')
  await page.waitForFunction(() => document.querySelector('.cv-second')?.cvMap?.getLayer('cv-b-scene') && window.__cv.engine.map.getLayer('cv-a-scene'), null, { timeout: 60000 })
  await settle(page, 3000)
  const s = await state(page)
  assert.deepEqual([(await q(page)).cva, (await q(page)).cvb], ['efs-b', 'efs-a'])
  assert.match(s.tags[0], /1 jul 2025/)
  assert.match(s.tags[1], /6 jul 2025/)
  assert.ok(s.notes.some(n => /un solo contorno/.test(n)))
  await shot(page, 'effis-274979-scenes-es')
  e.notes.push('a11y: ' + JSON.stringify(await audit(page)))
  assert.deepEqual(errors, [])
  await page.close()
})

if (process.env.LIVE !== '0') await run('Losse (effis-14935) · live Sentinel-2 search, before and after (desktop, es) [proveedor en vivo]', async e => {
  const { page } = await open('case=effis-14935&lang=es')
  await page.waitForFunction(() => [...document.querySelectorAll('.cv-pick')].every(p => !/Buscando/.test(p.textContent)), null, { timeout: 90000 })
  await settle(page, 2000)
  const s = await state(page)
  const status = await page.locator('.cv-status').allTextContents()
  e.notes.push('scenes: ' + JSON.stringify({ a: s.aScene, b: s.bScene, status, tags: s.tags }))
  assert.ok(s.aScene || status.length, 'either a dated scene or an explicit reason')
  await shot(page, 'losse-sentinel-live-es')
  await page.close()
})

await run('Alternatives · stacked cards and horizontal curtain (desktop and phone)', async e => {
  for (const [query, vp, name] of [
    ['case=ourense&lang=es&layout=stacked', { width: 1440, height: 900 }, 'alt-stacked-desktop'],
    ['case=ourense&lang=es&layout=stacked', { width: 390, height: 844 }, 'alt-stacked-phone'],
    ['case=ourense&lang=es&axis=y', { width: 390, height: 844 }, 'alt-horizontal-curtain-phone'],
    ['case=ourense&lang=es', { width: 768, height: 1024 }, 'table-768'],
  ]) {
    const { page } = await open(query, vp)
    await page.waitForSelector('.cv-second canvas')
    await settle(page)
    const height = await page.evaluate(() => document.querySelector('.cv').scrollHeight)
    e.notes.push(name + ': panel height ' + height + ' px')
    await shot(page, name)
    await page.close()
  }
})

report.finished = new Date().toISOString()
report.failures = failures
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
console.log((failures ? failures + ' failed' : 'all passed') + ' · ' + out)
await browser.close()
server?.kill()
process.exit(failures ? 1 : 0)
