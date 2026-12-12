// From frontend: node src/modules/flight/browser.test.mjs
// Link data/cache/flight/atlas to an exported atlas. FLIGHT_LIVE=1 permits the
// existing map providers. All application assets stay on a local, intercepted origin.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'vite'
import { chromium } from 'playwright'

const data = resolve(process.env.FLIGHT_DATA || '../data/cache/flight')
const root = resolve('../data/cache/flight/test')
const live = process.env.FLIGHT_LIVE === '1'
if (!existsSync(resolve(data, 'atlas/effis/index.json'))) throw Error('Set FLIGHT_DATA to a local export containing atlas/effis.')
mkdirSync(root, { recursive: true })
for (const dir of ['src', 'node_modules']) {
  if (!existsSync(resolve(root, dir))) symlinkSync(resolve(dir), resolve(root, dir))
}
writeFileSync(resolve(root, 'index.html'), `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,">
<div class="fa-stage" style="height:100%"><div class="fa-map"></div><div id="root"></div></div>
<script type="module" src="/run.tsx"></script>`)
writeFileSync(resolve(root, 'run.tsx'), `
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './src/index.css'
import { Engine } from './src/atlas/map/engine'
import './src/atlas/atlas.css'
import { effisEntry, getStudy, bounds, json } from './src/atlas/data'
import { RegionalOrtho } from './src/atlas/RegionalOrtho'
import Flight from './src/modules/flight'

async function main() {
  const entry = effisEntry((await json('effis/index.json')).find(r => r[0] === '14935'))
  const { steps } = await getStudy(entry, new AbortController().signal)
  const frame = bounds(steps)
  const engine = new Engine(document.querySelector('.fa-map'), 'satellite', {
    center: [-0.0215, 44.0543], pitch: 48, bearing: -23, zoom: 13.4
  })
  const map = engine.map
  await engine.ready
  engine.setInsets({ top: 40, right: 0, bottom: 48, left: 0 })
  engine.setCase(steps)
  engine.setStep(0, undefined, false)
  map.jumpTo({ padding: { top: 13, bottom: 28, left: 12, right: 0 } })
  const root = createRoot(document.getElementById('root'))
  const show = (locale, rings = steps[0].rings) => root.render(<StrictMode>
    <RegionalOrtho engine={engine} entry={entry} base="satellite" />
    {locale && <Flight engine={engine} entry={{...entry, rings: steps[0].rings}}
        frame={frame} rings={rings || undefined} locale={locale}
        phone={innerWidth < 700} onClose={() => show()} />}
    </StrictMode>)
  show()
  window.clock = 0
  window.addEventListener('keydown', e => {
    if (!e.defaultPrevented && [' ', 'ArrowLeft', 'ArrowRight', '.', ','].includes(e.key)) window.clock++
  })
  window.read = () => ({
    center: map.getCenter().toArray(), zoom: map.getZoom(), pitch: map.getPitch(),
    bearing: map.getBearing(), padding: map.getPadding(), filter: map.getFilter('case-scar'),
    clock: window.clock, insets: engine.insets, terrain: map.getTerrain(),
  })
  window.test = { engine, map, show, steps, entry, unmount: () => root.unmount() }
}
main()
`)
await build({
  root, configFile: false, envDir: false, cacheDir: resolve(root, '.vite'),
  esbuild: { jsx: 'automatic' }, logLevel: 'error', build: { copyPublicDir: false },
})

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({ viewport: { width: 998, height: 585 }, serviceWorkers: 'block' })
  const errors = []
  let online = live
  const hosts = new Set(['tiles.mapterhorn.com', 'tiles.openfreemap.org', 'tiles.maps.eox.at', 's3.amazonaws.com', 'www.ign.es', 'data.geopf.fr'])
  const hits = {}
  page.on('pageerror', e => { errors.push(e.message); console.error(e) })
  page.on('response', r => {
    const host = new URL(r.url()).hostname
    if (hosts.has(host) && r.ok()) hits[host] = (hits[host] || 0) + 1
  })
  await page.route('**/*', async route => {
    const r = route.request(), url = new URL(r.url())
    if (url.hostname !== 'flight.invalid') return online && hosts.has(url.hostname) ? route.continue() : route.abort()
    const path = url.pathname.slice(1) || 'index.html'
    const file = resolve(path.startsWith('atlas/') ? data : resolve(root, 'dist'), path)
    if (!existsSync(file)) return route.fulfill({ status: 404 })
    const range = r.headers()['range']?.match(/^bytes=(\d+)-(\d+)$/)
    if (!range) return route.fulfill({ path: file })
    const start = +range[1], end = +range[2]
    const source = await open(file), body = Buffer.alloc(end - start + 1)
    try {
      const total = (await source.stat()).size
      await source.read(body, 0, body.length, start)
      return route.fulfill({ status: 206, body, headers: { 'content-range': 'bytes ' + start + '-' + end + '/' + total } })
    } finally { await source.close() }
  })
  await page.goto('https://flight.invalid/?case=effis-14935')
  await page.waitForFunction(() => window.test)
  assert.deepEqual(await page.locator('.fa-map').evaluate(e => [e.clientWidth, e.clientHeight]), [998, 585])
  const bar = page.locator('.fa-flight')
  const read = () => page.evaluate(() => window.read())
  const start = async (locale, point = false) => {
    await page.evaluate(([l, p]) => window.test.show(l, p ? null : undefined), [locale, point])
    await bar.waitFor()
  }
  const still = () => page.waitForFunction(() => !window.test.map.isMoving())
  const snap = name => page.screenshot({ path: resolve(root, name + '.png') })
  const key = k => page.keyboard.press(k)
  const button = name => bar.getByRole('button', { name, exact: true }).click()
  await page.waitForFunction(() => {
    const { map, engine } = window.test
    return engine.status.terrain === 'off' || map.terrain?.getDrawnElevationForLngLat(map.getCenter()) !== undefined
  })
  console.log('Chrome', browser.version(), await page.evaluate(() => {
    const { engine, map, entry } = window.test
    return [entry.id, entry.name, entry.ha, engine.status, map.queryTerrainElevation(map.getCenter())]
  }))
  const initial = await read()
  await start('es')
  await page.waitForTimeout(860)
  await key('Space')
  await still()
  const paused = await read()
  assert.notDeepEqual(paused.center, initial.center)
  await page.waitForTimeout(500)
  assert.deepEqual(await read(), paused)
  await key('ArrowRight')
  await still()
  const detail = await read()
  console.log('Detail', detail)
  assert.match(await bar.innerText(), /2\/5/)
  assert(detail.zoom > initial.zoom)
  assert(await page.evaluate(() => {
    const {map, steps} = window.test
    return steps[0].rings[0].some(([lng, lat]) => map.getCenter().distanceTo({lng, lat}) < 1)
  }))
  if (live) assert(detail.pitch >= 45)
  await snap('losse')
  await button('Vista anterior')
  await still()
  assert.match(await bar.innerText(), /1\/5/)
  await snap('overview')
  await button('Continuar vuelo')
  await page.waitForFunction(() => window.test.map.isMoving())
  await key('Escape')
  await bar.waitFor({ state: 'detached' })
  assert.deepEqual(await read(), initial)
  console.log('Moved, paused, stepped, resumed, camera and clock restored.', hits)
  if (process.env.FLIGHT_TOUR === '1') {
    await page.evaluate(() => {
      const { map } = window.test
      window.track = { stops: [], frames: [] }
      map.on('move', e => {
        if (e.inspection) window.track.frames.push(performance.now())
      })
      map.on('moveend', e => {
        if (e.inspection) window.track.stops.push(window.read())
      })
    })
    await start('en')
    for (let i = 1; i <= 5; i++) {
      await page.waitForFunction(n => window.track.stops.length === n, i)
      await snap('stop-' + i)
    }
    const { stops, frames } = await page.evaluate(() => window.track)
    assert.equal(stops.length, 5)
    assert(stops.every(s => !s.clock && s.filter[2] === 0))
    assert(frames.length > 50)
    const intervals = frames.slice(1).map((t, i) => t - frames[i]).sort((a,b) => a-b)
    console.log('Automatic tour', stops.map(s => [s.center, s.zoom, s.pitch]), frames.length, 'frames, median interval', intervals[Math.floor(intervals.length / 2)])
    await button('Replay flight')
    await page.waitForFunction(() => window.test.map.isMoving())
    await page.mouse.click(460, 230)
    await still()
    await bar.getByRole('button', { name: 'Resume flight' }).waitFor()
    await button('Exit flight')
    assert.deepEqual(await read(), initial)
  }
  await page.setViewportSize({ width: 360, height: 630 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await still()
  await start('es')
  await button('Vista siguiente')
  assert.equal(await page.evaluate(() => window.test.map.isMoving()), false)
  await snap('mobile-rings')
  await button('Salir del vuelo')
  await page.evaluate(() => window.test.engine.setExaggeration(0))
  await still()
  const flat = await read()
  await start('pt', true)
  await still()
  assert.match(await bar.innerText(), /2D/)
  assert.equal(await bar.locator('canvas').count(), 0)
  await button('Vista seguinte')
  await still()
  assert.equal((await read()).pitch, 0)
  assert(await page.evaluate(() => window.test.map.getCenter().distanceTo({lng: window.test.entry.lon, lat: window.test.entry.lat}) < 1))
  await snap('mobile')
  const reduced = await read()
  await page.waitForTimeout(1700)
  assert.deepEqual(await read(), reduced)
  await button('Sair do voo')
  assert.deepEqual(await read(), flat)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  // Use an intentionally wrong entry and frame. Every target and every
  // intermediate camera sample must use the short path across the date line.
  online = false
  await page.evaluate(() => {
    const {map, show} = window.test
    map.jumpTo({center: [179.992, 62], zoom: 12})
    window.longitudes = []
    map.on('move', e => { if (e.inspection) window.longitudes.push(map.getCenter().lng) })
    show('en', [[[179.99,62],[-179.98,62],[-179.98,62.012],[179.99,62.012]]])
  })
  await bar.waitFor()
  await still()
  await button('Next view')
  await still()
  const lon = await page.evaluate(() => window.longitudes)
  assert(lon.length > 10 && lon.every(x => Math.abs(x) > 179.9))
  assert(lon.some(x => x < 0) && lon.some(x => x > 0))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await bar.getByRole('button', {name:'Back to start'}).waitFor()
  await key('Escape')
  await bar.waitFor({ state: 'detached' })
  // Do not send the entire Map instance (including tile caches) over CDP.
  await page.evaluate(s => { window.test.map.jumpTo(s) }, flat)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  console.log('Date line crossed in', lon.length, 'camera samples.')
  await start('en')
  await page.waitForFunction(() => window.test.map.isMoving())
  await page.evaluate(() => window.test.unmount())
  await key('ArrowRight')
  await page.waitForTimeout(1650)
  assert.deepEqual(await read(), { ...flat, clock: 1 })
  assert.deepEqual(errors, [])
  console.log('Reduced motion, withheld rings, terrain off, unmount and listener cleanup passed.')
} finally {
  await browser.close()
}
