// Exercise the same chunks, anonymous assets and deep links as the published site.
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch, session, site, out, staged, pin } from '../../../scripts/qa/mirror.mjs'

const root = join(out, 'vision')
mkdirSync(root, { recursive: true })
const browser = await launch()
try {
  const { page, errors } = await session(browser, { width: 340, height: 850, tiles: true })
  const requests = []
  page.on('request', (r) => requests.push([new URL(r.url()).origin, r.method(), r.url()]))
  const find = (s) => page.locator(s).first()
  page.setDefaultTimeout(20000)
  await page.goto(site + '?lang=es&tool=vision')
  await find('.fa-vision input[type=file]').waitFor({ state: 'attached' })
  assert.equal(await page.locator('video').count(), 0)
  await page.getByRole('button', { name: 'Pinhão', exact: true }).click()
  await find('.fv-score').waitFor()
  await find('.fv-play button').click()
  await page.waitForFunction(() => document.querySelector('video').currentTime > 0.8)
  await find('.fv-play button').click()
  await find('.fv-play input').press('End')
  await page.waitForFunction(() => document.querySelector('video').currentTime > 890)
  await find('.fv-play input').press('Home')
  await page.waitForFunction(() => document.querySelector('video').currentTime === 0)
  await page.waitForFunction(() => document.querySelector('.fv-play span')?.innerText === '0.0 s')
  assert.equal(await find('.fa-vision a').getAttribute('href'), '?incident=pinhao-2019-03-01&mode=drones&t=0.00&lang=es')
  await find('.fv-check input').uncheck()
  await find('.fv-check input').check()
  await page.screenshot({ path: join(root, 'pinhao.png'), fullPage: true })
  await page.getByRole('button', { name: 'Evo' }).click()
  await page
    .getByText(/IoU 0\./)
    .first()
    .waitFor()
  const report = JSON.parse(readFileSync(join(staged, 'atlas/v2/vision/evaluation.json')))
  for (let i = 0; i < report.examples.length; i++) {
    await find('.fa-vision select').selectOption(String(i))
    await find('.fv-score').waitFor()
    const actual = Number((await find('.fv-score').textContent()).split('IoU ')[1])
    assert.ok(Math.abs(actual - report.examples[i].iou) < 0.002, String(actual))
  }
  await page.locator('.fv-check input').last().check()
  await page.screenshot({ path: join(root, 'evo.png'), fullPage: true })
  const clip = join(staged, 'incidents/pinhao-2019-03-01/media/drone_replay_01.mp4')
  const start = requests.length
  await find('[type=file]').setInputFiles(clip)
  await find('.fv-play').waitFor()
  await page.locator('.fv-check input').last().check()
  await find('.fv-play button').click()
  await page.waitForFunction(() => document.querySelector('video').currentTime > 1)
  await find('.fv-play button').click()
  await page.getByRole('button', { name: 'Suelo quemado' }).click()
  await find('.fv-score').waitFor()
  await page.getByRole('button', { name: 'Ver en directo' }).click()
  await page.waitForFunction(() => document.querySelector('.fv-live video')?.readyState >= 2)
  const origins = [new URL(site).origin, new URL(pin.base).origin]
  assert.ok(
    requests
      .slice(start)
      .every(([host, method, path]) => origins.includes(host) && method === 'GET' && (path.startsWith('blob:') || /\/(assets|models|atlas\/v2\/vision)\//.test(path))),
    JSON.stringify(requests.slice(start)),
  )
  await page.goto(site + '?case=pt-002&tool=analyst&lang=es&step=1')
  await find('.fa-ask input').fill('¿Cuánto creció entre el paso 1 y el paso 2?')
  await find('.fa-ask form button').click()
  // Do not disclose a later result to a visitor who pinned the first map.
  await page.getByRole('button',{name:'Otra pregunta'}).waitFor()
  assert.doesNotMatch(await find('.fa-ask').innerText(), /45,3751/)
  assert.equal(await page.locator('.fa-jump').count(),0)
  await page.goto(site + '?case=pt-002&tool=analyst&lang=es')
  await find('.fa-ask input').fill('¿Cuánto creció entre el paso 1 y el paso 2?')
  await find('.fa-ask form button').click()
  assert.match(await find('.fa-ask h3').innerText(), /45,3751/)
  await find('.fa-jump').click()
  await page.waitForURL((url) => url.searchParams.get('step') === '2')
  await find('.fa-ask input').fill('¿Por qué creció?')
  await find('.fa-ask form button').click()
  assert.equal(await page.locator('.fa-jump').count(), 0)
  for (const [l, w] of [
    ['en', 430],
    ['pt', 310],
  ]) {
    await page.setViewportSize({ width: w, height: 790 })
    await page.goto(site + '?tool=vision&lang=' + l)
    await page.getByRole('button', { name: 'Pinhão', exact: true }).click()
    await find('.fv-score').waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), w)
    await page.goto(site + '?case=pt-002&tool=analyst&lang=' + l)
    assert.equal(await find('.fa-ask').getAttribute('lang'), l)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), w)
  }
  assert.deepEqual(errors, [])
  console.log('Chrome OK · playback, local file, mask, stabilisation, 15 Evo IoUs, model switch, no upload, seek, refusal, ES/EN/PT')
} finally {
  await browser.close()
}
