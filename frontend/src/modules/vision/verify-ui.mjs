// Browser integration on production Vite chunks. Playwright intercepts a local origin. No server.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, cpSync, symlinkSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
const published = resolve(process.argv[2] || '.', 'frontend')
const root = resolve('data/cache/v2/_vision-work/ui')
const raw = join(published, 'dist')
const require = createRequire(join(published, 'package.json'))
const { chromium } = require('playwright')
const { build } = await import(require.resolve('vite/package.json').replace('package.json', 'dist/node/index.js'))
mkdirSync(root, { recursive: true })
cpSync('frontend/src', join(root, 'src'), { recursive: true })
for (const file of ['tsconfig.app.json', 'eslint.config.js', 'package.json']) copyFileSync('frontend/' + file, join(root, file))
if (!existsSync(join(root, 'node_modules'))) symlinkSync(join(published, 'node_modules'), join(root, 'node_modules'))
function load(path) {
  const data = readFileSync(join(raw, 'atlas', path))
  return JSON.parse(data[0] === 31 ? gunzipSync(data) : data)
}
const entry = load('euro-atlas/index.json').find((e) => e.id === 'pt-002')
const data = {
  entry: { ...entry, collection: 'europe' },
  steps: load('euro-atlas/' + entry.file).steps,
  analysis: load('lab/pt-002/analysis.json'),
  context: load('context/pt-002.json'),
}
writeFileSync(join(root, 'case.json'), JSON.stringify(data))
writeFileSync(
  join(root, 'index.html'),
  '<meta charset="utf-8"><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width"><body style="margin:0;background:#f8f5ec;font:14px Arial;color:#253931"><div id="app"></div><script type="module" src="./run.jsx"></script>',
)
writeFileSync(
  join(root, 'run.jsx'),
  `
import React from 'react'
import {createRoot} from 'react-dom/client'
import Vision from './src/modules/vision'
import Analyst from './src/modules/analyst'
import data from './case.json'
const props={...data,step:1,locale:location.search.slice(1),assetUrl:p=>'./'+p,seek:i=>document.body.dataset.seek=i}
createRoot(document.getElementById('app')).render(<React.StrictMode><Vision {...props}/><Analyst {...props}/></React.StrictMode>)`,
)
await build({
  root,
  configFile: false,
  base: './',
  cacheDir: join(root, '.vite'),
  esbuild: { jsx: 'automatic' },
  logLevel: 'error',
  build: { outDir: join(root, 'dist') },
})
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 340, height: 850 } })
  const errors = [],
    requests = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push([m.text().slice(0, 160), m.location().url])
  })
  await page.context().route('**/*', async (route) => {
    const r = route.request(),
      url = new URL(r.url())
    requests.push([url.hostname, r.method(), url.pathname])
    if (url.hostname !== 'test.invalid' || r.method() !== 'GET') return route.abort()
    const path = url.pathname.slice('/atlas-ui/'.length) || 'index.html'
    const file = path.startsWith('atlas/v2/vision/')
      ? resolve('data/cache/v2', path.slice(9))
      : join(/^(incidents|models)\//.test(path) ? raw : join(root, 'dist'), path)
    if (!existsSync(file)) {
      console.error('missing', path)
      return route.fulfill({ status: 404 })
    }
    if (file.endsWith('.mp4')) {
      const data = readFileSync(file),
        total = data.length,
        from = Number(r.headers()['range']?.match(/bytes=(\d+)/)?.[1] || 0)
      return route.fulfill({
        status: 206,
        body: data.subarray(from),
        contentType: 'video/mp4',
        headers: { 'accept-ranges': 'bytes', 'content-range': 'bytes ' + from + '-' + (total - 1) + '/' + total },
      })
    }
    return route.fulfill({ path: file })
  })
  const find = (s) => page.locator(s).first()
  page.setDefaultTimeout(20000)
  await page.goto('https://test.invalid/atlas-ui/?es')
  await find('.fv-score')
    .waitFor()
    .catch(async (err) => {
      console.log(requests, (await page.locator('body').innerText()).slice(0, 350))
      throw err
    })
  await find('.fv-play button').click()
  await page.waitForFunction(() => document.querySelector('video').currentTime > 0.8)
  await find('.fv-play button').click()
  await find('.fv-play input').press('End')
  await page.waitForFunction(() => document.querySelector('video').currentTime > 890)
  await find('.fv-play input').press('Home')
  await page.waitForFunction(() => document.querySelector('video').currentTime === 0)
  await page.waitForFunction(() => document.querySelector('.fv-play span')?.innerText === '0.0 s')
  assert.equal(await find('.fa-vision a').getAttribute('href'), '?incident=pinhao-2019-03-01&mode=drones&t=0.00')
  await find('.fv-check input').uncheck()
  await find('.fv-check input').check()
  await page.screenshot({ path: join(root, 'pinhao.png'), fullPage: true })
  await page.getByRole('button', { name: 'Evo' }).click()
  await page
    .getByText(/IoU 0\./)
    .first()
    .waitFor()
  const report = JSON.parse(readFileSync('data/cache/v2/vision/evaluation.json'))
  for (let i = 0; i < report.examples.length; i++) {
    await find('.fa-vision select').selectOption(String(i))
    await find('.fv-score').waitFor()
    const actual = Number((await find('.fv-score').textContent()).split('IoU ')[1])
    assert.ok(Math.abs(actual - report.examples[i].iou) < 0.002, String(actual))
  }
  await page.locator('.fv-check input').last().check()
  await page.screenshot({ path: join(root, 'evo.png'), fullPage: true })
  const clip = join(raw, 'incidents/pinhao-2019-03-01/media/drone_replay_01.mp4')
  const start = requests.length
  await find('[type=file]').setInputFiles(clip)
  await find('.fv-play').waitFor()
  await page.locator('.fv-check input').last().check()
  await find('.fv-play button').click()
  await page.waitForFunction(() => document.querySelector('video').currentTime > 1)
  await find('.fv-play button').click()
  await page.getByRole('button', { name: 'Suelo quemado' }).click()
  await find('.fv-score').waitFor()
  assert.ok(
    requests
      .slice(start)
      .every(([host, method, path]) => host === 'test.invalid' && method === 'GET' && /\/(assets|models|atlas\/v2\/vision)\//.test(path)),
    JSON.stringify(requests.slice(start)),
  )
  await find('.fa-ask input').fill('¿Cuánto creció entre el paso 1 y el paso 2?')
  await find('.fa-ask form button').click()
  assert.match(await find('.fa-ask h3').innerText(), /45,3751/)
  await find('.fa-jump').click()
  assert.equal(await page.locator('body').getAttribute('data-seek'), '1')
  await find('.fa-ask input').fill('¿Por qué creció?')
  await find('.fa-ask form button').click()
  assert.equal(await page.locator('.fa-jump').count(), 0)
  for (const [l, w] of [
    ['en', 430],
    ['pt', 310],
  ]) {
    await page.setViewportSize({ width: w, height: 790 })
    await page.goto('https://test.invalid/atlas-ui/?' + l)
    await find('.fv-score').waitFor()
    assert.equal(await find('.fa-ask').getAttribute('lang'), l)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), w)
  }
  assert.deepEqual(errors, [])
  console.log('Chrome OK · playback, local file, mask, stabilisation, 15 Evo IoUs, model switch, no upload, seek, refusal, ES/EN/PT')
} finally {
  await browser.close()
}
