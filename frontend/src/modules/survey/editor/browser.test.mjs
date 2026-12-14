// Browser checks of the vertex editor on the real engine and case data.
// 1. from frontend/: npx vite --config src/modules/survey/editor/harness/vite.config.mjs
// 2. node --test src/modules/survey/editor/browser.test.mjs
// VX_URL overrides the bench address, VX_SHOTS the folder for screenshots.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'

const base = process.env.VX_URL ?? 'http://localhost:5199/src/modules/survey/editor/harness/index.html'
const shots = process.env.VX_SHOTS ?? join(tmpdir(), 'fireline-editor-evidence')
mkdirSync(shots, { recursive: true })
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--ignore-gpu-blocklist'] })
test.after(() => browser.close())

async function open(query = '', opts = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...opts })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(base + '?' + query)
  await page.waitForSelector('.fa-vx', { timeout: 30000 })
  await page.waitForFunction(() => window.__vx.snap)
  await page.waitForTimeout(2500)
  const box = await page.locator('#vx-map').boundingBox()
  const at = (dx, dy) => [box.x + box.width / 2 + dx, box.y + box.height / 2 + dy]
  const state = () =>
    page.evaluate(() => {
      const m = window.__vx.map,
        c = m.getCenter()
      return { points: window.__vx.points, changes: window.__vx.changes, finish: window.__vx.finish, cancel: window.__vx.cancel, cam: [c.lng, c.lat, m.getZoom(), m.getPitch(), m.getBearing()].map((v) => +v.toFixed(7)) }
    })
  const screen = (ll) =>
    page.evaluate((ll) => {
      const m = window.__vx.map,
        p = m.project(ll),
        r = m.getContainer().getBoundingClientRect()
      return [r.left + p.x, r.top + p.y]
    }, ll)
  return { page, context, errors, at, state, screen }
}

test('desktop mouse: draw, close, re-edit, drag, insert, undo/redo, delete, keep the camera', async () => {
  const { page, context, errors, at, state, screen } = await open('mode=polygon&locale=es')
  const cam0 = (await state()).cam
  for (const [dx, dy] of [[-120, -80], [110, -90], [130, 90], [-100, 100]]) {
    await page.mouse.click(...at(dx, dy))
    await page.waitForTimeout(120)
  }
  let s = await state()
  assert.equal(s.points.length, 4)
  assert.equal(s.changes, 4)
  assert.match(await page.textContent('.fa-vx-state'), /4 puntos/)
  await page.screenshot({ path: join(shots, 'desktop-polygon-es.png') })
  // a click on the first corner closes the area and hands control back
  await page.mouse.click(...(await screen(s.points[0])))
  await page.waitForTimeout(150)
  s = await state()
  assert.equal(s.finish, 1)
  assert.equal(await page.locator('.fa-vx').count(), 0, 'the panel leaves when the editor is inactive')
  const painted = await page.evaluate(() => {
    const m = window.__vx.map
    const layers = m.getStyle().layers.map((l) => l.id).filter((id) => id.startsWith('fa-vx-') && id.endsWith('-fill'))
    return m.queryRenderedFeatures({ layers }).length
  })
  assert.ok(painted > 0, 'the geometry stays drawn while inactive')
  await page.mouse.click(...at(0, 150))
  await page.waitForTimeout(150)
  assert.equal((await state()).points.length, 4, 'an inactive editor does not capture map clicks')

  await page.getByRole('button', { name: 'Editar de nuevo' }).click()
  // drag corner 2 by 60 px: one history step, the other corners untouched
  const before = (await state()).points
  const [x, y] = await screen(before[1])
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let k = 1; k <= 6; k++) await page.mouse.move(x + 10 * k, y + 5 * k)
  await page.mouse.up()
  await page.waitForTimeout(150)
  s = await state()
  assert.equal(s.changes, 5, 'a drag is one change, not one per mouse move')
  assert.notDeepEqual(s.points[1], before[1])
  assert.deepEqual([s.points[0], s.points[2], s.points[3]], [before[0], before[2], before[3]])
  assert.deepEqual(s.cam, cam0, 'dragging a corner does not pan the map')

  await page.getByRole('button', { name: 'Deshacer' }).click()
  assert.deepEqual((await state()).points, before)
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+Z' : 'Control+Y')
  assert.notDeepEqual((await state()).points[1], before[1], 'redo from the keyboard while the panel has focus')

  // the small circle on segment 1–2 inserts a corner there
  const p = (await state()).points
  const mid = await screen([(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2])
  await page.mouse.click(...mid)
  await page.waitForTimeout(150)
  s = await state()
  assert.equal(s.points.length, 5)
  assert.ok(Math.abs(s.points[1][0] - (p[0][0] + p[1][0]) / 2) < 1e-9)

  // choose corner 3 in the list and delete it
  await page.locator('.fa-vx-list li button').nth(2).click()
  await page.getByRole('button', { name: 'Eliminar el 3' }).click()
  s = await state()
  assert.equal(s.points.length, 4)

  // a double click on empty ground adds then finishes on that point, and never zooms
  await page.locator('.fa-vx-actions').waitFor()
  await page.selectOption('select[aria-label=Modo]', 'line')
  await page.mouse.click(...at(-60, 0))
  await page.waitForTimeout(400)
  await page.mouse.dblclick(...at(60, 20))
  await page.waitForTimeout(400)
  s = await state()
  assert.equal(s.points.length, 2)
  assert.equal(s.finish, 2)
  assert.deepEqual(s.cam, cam0, 'no zoom, pan, tilt or turn from any of these edits')

  // a drag on empty ground still pans and adds nothing
  await page.getByRole('button', { name: 'Editar de nuevo' }).click()
  await page.mouse.move(...at(-200, 150))
  await page.mouse.down()
  for (let k = 1; k <= 8; k++) await page.mouse.move(...at(-200 + 15 * k, 150))
  await page.mouse.up()
  await page.waitForTimeout(300)
  s = await state()
  assert.equal(s.points.length, 2)
  assert.notDeepEqual(s.cam.slice(0, 2), cam0.slice(0, 2))
  assert.deepEqual(errors, [])
  await context.close()
})

test('snap: a click near a reference corner lands exactly on it, only when asked', async () => {
  const { page, context, state, screen } = await open('mode=line&locale=en')
  // the bench passes the last mapped outline of the case as reference
  const corner = await page.evaluate(() => window.__vx.snap[0][0])
  await page.evaluate((c) => void window.__vx.map.jumpTo({ center: c, zoom: 18.5 }), corner)
  await page.waitForTimeout(500)
  const [x, y] = await screen(corner)
  await page.mouse.click(x + 6, y - 5)
  await page.waitForTimeout(150)
  assert.notDeepEqual((await state()).points[0], corner, 'without snapping the click position is kept')
  await page.getByRole('checkbox', { name: /Snap to references/ }).check()
  await page.mouse.click(x + 6, y + 6)
  await page.waitForTimeout(150)
  assert.deepEqual((await state()).points[1], corner)
  await context.close()
})

test('keyboard only: focus the map, pan with arrows, Enter adds under the centre mark, type coordinates, delete, undo', async () => {
  const { page, context, state } = await open('mode=line&locale=pt')
  const cam0 = (await state()).cam
  await page.locator('.vx-tools select').first().focus()
  // tab into the map canvas the way a keyboard user would
  await page.evaluate(() => window.__vx.map.getCanvas().focus({ focusVisible: true }))
  await page.waitForTimeout(100)
  assert.equal(await page.locator('.fa-vx-aim').count(), 1, 'the centre mark appears with keyboard focus on the map')
  await page.keyboard.press('Enter')
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(900)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
  let s = await state()
  assert.equal(s.points.length, 2)
  const centre = await page.evaluate(() => window.__vx.map.getCenter().toArray())
  assert.ok(Math.abs(s.points[1][0] - centre[0]) < 1e-9 && Math.abs(s.points[1][1] - centre[1]) < 1e-9, 'Enter adds exactly at the map centre')
  assert.ok(s.points[1][0] > s.points[0][0], 'the arrows panned the map east')
  await page.screenshot({ path: join(shots, 'keyboard-centre-mark-pt.png') })

  // typed coordinates, invalid first
  const field = page.getByLabel('Coordenadas (latitude, longitude)')
  await field.fill('41,39')
  await field.press('Enter')
  assert.match(await page.getByRole('alert').textContent(), /dois números/)
  await field.fill('41,394 N 7,6152 O')
  await field.press('Enter')
  s = await state()
  assert.deepEqual(s.points[2], [-7.6152, 41.394])
  assert.equal(await page.getByRole('alert').count(), 0)

  // choose point 2 from the list by keyboard, delete it with the Delete key, undo
  await page.locator('.fa-vx-list li button').nth(1).focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('Delete')
  assert.equal((await state()).points.length, 2)
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Z' : 'Control+Z')
  assert.equal((await state()).points.length, 3)
  await page.getByRole('button', { name: 'Concluir' }).focus()
  await page.keyboard.press('Enter')
  assert.equal((await state()).finish, 1)
  s = await state()
  assert.deepEqual(s.cam.slice(2), cam0.slice(2), 'zoom, tilt and bearing unchanged')
  await context.close()
})

test('touch phone: tap adds, a finger pan or pinch adds nothing, a finger drag moves a corner', async () => {
  const { page, context, state, at, screen } = await open('mode=polygon&locale=en', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  const cdp = await context.newCDPSession(page)
  const touch = async (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) })
  const swipe = async (from, to, steps = 8) => {
    await touch('touchStart', [from])
    for (let k = 1; k <= steps; k++) await touch('touchMove', [[from[0] + ((to[0] - from[0]) * k) / steps, from[1] + ((to[1] - from[1]) * k) / steps]])
    await touch('touchEnd', [])
    await page.waitForTimeout(400)
  }
  for (const [dx, dy] of [[-90, -60], [90, -50], [40, 80]]) {
    await page.touchscreen.tap(...at(dx, dy))
    await page.waitForTimeout(450)
  }
  let s = await state()
  assert.equal(s.points.length, 3, 'three taps, three corners')
  const cam = s.cam
  await swipe(at(-120, 120), at(-40, 150))
  s = await state()
  assert.equal(s.points.length, 3, 'a pan with one finger adds nothing')
  assert.notDeepEqual(s.cam.slice(0, 2), cam.slice(0, 2), 'and it still pans')
  // pinch
  const [cx, cy] = at(0, 0)
  await touch('touchStart', [[cx - 40, cy], [cx + 40, cy]])
  for (let k = 1; k <= 6; k++) await touch('touchMove', [[cx - 40 - 8 * k, cy], [cx + 40 + 8 * k, cy]])
  await touch('touchEnd', [])
  await page.waitForTimeout(500)
  assert.equal((await state()).points.length, 3, 'a pinch adds nothing')
  // drag corner 1 with a finger
  const before = (await state()).points
  const from = await screen(before[0])
  await swipe(from, [from[0] + 30, from[1] + 40])
  s = await state()
  assert.equal(s.points.length, 3)
  assert.notDeepEqual(s.points[0], before[0])
  assert.deepEqual(s.points.slice(1), before.slice(1))
  await page.screenshot({ path: join(shots, 'phone-polygon-en.png'), fullPage: true })
  // finger-sized controls in the sheet
  const small = await page.$$eval('.fa-vx button, .fa-vx input:not([type=checkbox])', (els) => els.filter((e) => e.getBoundingClientRect().height < 40 && e.offsetParent).map((e) => e.textContent))
  assert.deepEqual(small, [])
  await context.close()
})

// The two candidate flows for the same task (a four-corner zone on a phone), counted input by input.
test('alternatives on a phone: A direct taps vs B centre mark', async (t) => {
  const { page, context, state, at } = await open('mode=polygon&locale=es', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  const cdp = await context.newCDPSession(page)
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) })
  let inputs = 0
  const tap = async (pt) => {
    inputs++
    await page.touchscreen.tap(...pt)
    await page.waitForTimeout(450)
  }
  // A: four taps on the ground, a fifth on the first corner closes
  const corners = [[-90, -60], [90, -50], [70, 70], [-80, 60]]
  for (const c of corners) await tap(at(...c))
  const first = await page.evaluate((p) => {
    const m = window.__vx.map,
      q = m.project(p),
      r = m.getContainer().getBoundingClientRect()
    return [r.left + q.x, r.top + q.y]
  }, (await state()).points[0])
  await tap(first)
  const a = { inputs, finish: (await state()).finish }
  assert.deepEqual(a, { inputs: 5, finish: 1 })

  // B: the same zone by panning under the centre mark and pressing the button
  await page.getByRole('button', { name: 'Editar de nuevo' }).tap()
  await page.getByRole('button', { name: 'Cancelar' }).tap()
  inputs = 0
  const pan = async ([dx, dy]) => {
    inputs++
    const [x, y] = at(0, 0)
    await touch('touchStart', [[x, y]])
    for (let k = 1; k <= 6; k++) await touch('touchMove', [[x - (dx * k) / 6, y - (dy * k) / 6]])
    await touch('touchEnd', [])
    await page.waitForTimeout(500)
  }
  const add = page.getByRole('button', { name: 'Añadir punto en el centro' })
  // the precise tools are folded on a phone: opening them is part of B
  const folded = !(await add.isVisible())
  if (folded) {
    inputs++
    await page.locator('.fa-vx-precise > summary').tap()
  }
  let exact = 0
  for (const c of corners) {
    await pan(c)
    inputs++
    await add.tap()
    const [s, centre] = [await state(), await page.evaluate(() => window.__vx.map.getCenter().toArray())]
    if (Math.hypot(s.points.at(-1)[0] - centre[0], s.points.at(-1)[1] - centre[1]) < 1e-9) exact++
  }
  assert.equal(await page.locator('.fa-vx-aim').count(), 1, 'the mark stays on screen while the precise tools are open on a phone')
  inputs++
  await page.getByRole('button', { name: 'Terminar' }).tap()
  const b = { inputs, exact, finish: (await state()).finish }
  assert.deepEqual(b, { inputs: folded ? 10 : 9, exact: 4, finish: 2 })
  t.diagnostic(`A direct: ${a.inputs} inputs, no panel needed · B centre mark: ${b.inputs} inputs, ${b.exact}/4 corners exactly under the mark, panel must stay open`)
  await context.close()
})

test('point: a click places it, another click moves it, the point stays drawn after finishing', async () => {
  const { page, context, at, state } = await open('mode=point&locale=es')
  await page.mouse.click(...at(-50, 10))
  await page.waitForTimeout(150)
  await page.mouse.click(...at(70, -30))
  await page.waitForTimeout(150)
  let s = await state()
  assert.equal(s.points.length, 1)
  assert.equal(s.changes, 2)
  await page.getByRole('button', { name: 'Terminar' }).click()
  s = await state()
  assert.equal(s.finish, 1)
  const drawn = await page.evaluate(() => {
    const m = window.__vx.map
    const layers = m.getStyle().layers.map((l) => l.id).filter((id) => id.startsWith('fa-vx-') && id.endsWith('-vx'))
    return m.queryRenderedFeatures({ layers }).length
  })
  assert.equal(drawn, 1)
  await context.close()
})

for (const locale of ['es', 'en', 'pt'])
  test(`${locale}: every label fits the 300 px panel, no automatic accessibility violations`, async () => {
    const { page, context, at } = await open(`mode=line&locale=${locale}`)
    for (const [dx, dy] of [[-80, 0], [80, 40], [20, -70]]) {
      await page.mouse.click(...at(dx, dy))
      await page.waitForTimeout(120)
    }
    await page.locator('.fa-vx-list li button').nth(1).click()
    const clipped = await page.$$eval('.fa-vx button, .fa-vx p:not(.sr-only), .fa-vx label, .fa-vx summary, .fa-vx h4', (els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))
    assert.deepEqual(clipped, [])
    assert.ok((await page.locator('.fa-vx').boundingBox()).width <= 300)
    await page.addScriptTag({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') })
    const violations = await page.evaluate(async () => (await window.axe.run('.fa-vx', { resultTypes: ['violations'] })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`))
    assert.deepEqual(violations, [])
    await page.locator('.vx-side').screenshot({ path: join(shots, `panel-${locale}.png`) })
    await context.close()
  })
