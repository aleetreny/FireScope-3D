// Use the production build under a project prefix, or pass the deployed URL.
import { chromium } from 'playwright'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import assert from 'node:assert/strict'

const url = process.argv[2] || 'https://offline.invalid/fireline-atlas/'
const out = '../data/cache/context/screens'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.CHANNEL || 'chrome',
  args: [
    '--ignore-gpu-blocklist',
    ...(process.platform === 'darwin'
      ? ['--use-angle=metal']
      : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
  ],
})
const page = await browser.newPage({ viewport: { width: 1400, height: 850 }, serviceWorkers: 'block' })
page.setDefaultTimeout(45000)
if (!process.argv[2])
  await page.route(url + '**', async (route) => {
    const path = resolve(
      'dist',
      new URL(route.request().url()).pathname.slice(new URL(url).pathname.length) || 'index.html',
    )
    if (!path.startsWith(resolve('dist') + sep)) return route.abort()
    await route.fulfill({ path })
  })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('response', (r) => {
  if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
})
const button = (name) => page.getByRole('button', { name, exact: true })
const select = (name, value) => page.getByLabel(name, { exact: true }).selectOption(value)
const wait = (s) => page.locator(s).first().waitFor()
const count = () => page.locator('.fa-count strong').innerText()
async function shot(name) {
  await page.waitForTimeout(550)
  await page.screenshot({ path: out + '/' + name + '.jpg', quality: 82 })
  assert.ok(await page.evaluate(() => document.querySelector('.fa-app').scrollWidth <= innerWidth + 1))
  console.log('ok', name)
}
try {
  await page.goto(url)
  await wait('.fa-result')
  assert.equal(await count(), '259 records')
  await shot('library')
  await select('Evidence', 'photos')
  assert.equal(await count(), '18 records')
  await page.locator('.fa-result').first().click()
  await wait('.fa-stage canvas')
  await wait('.fa-weather')
  await shot('detail')
  await button('Previous map').click()
  await button('After').click()
  await page.getByText(/image coverage/).waitFor()
  await shot('sentinel')
  await button('Before').click()
  await page.getByText(/image coverage/).waitFor()
  await button('Swipe').click()
  await page.getByRole('slider', { name: 'Sentinel-2 image divider' }).fill('34')
  await shot('swipe')
  await button('Undated').click()
  await button('2D').click()
  await page.locator('.fa-match').first().click()
  await wait('.fa-pair')
  await shot('pair')
  await page.reload()
  await wait('.fa-pair')
  await page.goto(url + '?atlas=europe&case=ourense')
  await select('Time basis', 'delivery')
  await button('Next map').click()
  await shot('ems')
  await page.goto(url + '?atlas=spain&with=reports')
  await wait('.fa-result')
  assert.equal(await count(), '151 records')
  await page.getByLabel('Search records').fill('Vilopriu')
  await page.locator('.fa-result').first().click()
  await wait('a[href*=".pdf"]')
  await shot('spanish')
  await page.goto(url + '?atlas=effis')
  await wait('.fa-result')
  assert.equal(await count(), '109,675 records')
  await shot('effis')
  await select('Evidence', 'linked')
  assert.equal(await count(), '103 records')
  await page.locator('.fa-result').first().click()
  await wait('.fa-stage canvas')
  await page.getByText(/Replay this MedEU/).click()
  await wait('.fa-weather')
  await page.goto(url + '?atlas=effis&case=effis-558947')
  await page.getByText(/Area unavailable/).waitFor()
  await page.getByText(/Degenerate source geometry/).waitFor()
  await page.goto(url + '?atlas=effis&case=effis-269636')
  await page.getByText(/outside 0–100%/).waitFor()
  await page.goto(url + '?atlas=world')
  await wait('.fa-result')
  assert.equal(await count(), '421,184 records')
  await shot('world')
  // A centre click must pick that 1° cell even with many neighbours in 12 px.
  const cells = JSON.parse(readFileSync('dist/atlas/global-atlas/2025.json')).grid
  const map = page.locator('.fa-map canvas')
  const box = await map.boundingBox()
  const scale = Math.min(box.width / 362, box.height / (362 * 0.4))
  const spot = cells.findIndex(([x, y, n]) => n > 150 && Math.abs(x) < 45 && Math.abs(y) < 25)
  const [x, y, total] = cells[spot]
  await map.click({
    position: { x: Math.round(box.width / 2 + x * scale), y: Math.round(box.height / 2 - (y - 6) * scale) },
  })
  await page.waitForURL('**/*cell=' + spot)
  assert.equal(await count(), total.toLocaleString('en-US') + ' records')
  await page.getByRole('button', { name: /All cells/ }).click()
  await select('Country', 'BR')
  await select('Minimum area', '500')
  await wait('.fa-result')
  await page.locator('.fa-result').first().click()
  await wait('.fa-stage canvas')
  await shot('world-case')
  await page.goto(url + '?atlas=world&year=2002&cell=1')
  await wait('.fa-result')
  const data = JSON.parse(readFileSync('dist/atlas/global-atlas/2002.json'))
  assert.equal(await count(), data.grid[1][2] + ' records')
  await page.locator('.fa-result').first().click()
  await wait('.fa-stage canvas')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(url)
  await wait('.fa-result')
  await shot('mobile')
  await page.locator('.fa-result').first().click()
  await wait('.fa-stage canvas')
  await shot('mobile-case')
  await page.goto(url + '?atlas=europe&case=invalid')
  await page.getByText(/absent from/).waitFor()
  assert.deepEqual(errors, [])
  console.log('Atlas checks passed')
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
