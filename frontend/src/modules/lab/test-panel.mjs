// From the repository root: node frontend/src/modules/lab/test-panel.mjs
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const cache = resolve('data/cache/v2')
const asset = '/atlas/v2/lab/benchmark.json'
const json = await readFile(cache + '/dist' + asset, 'utf8')
const report = JSON.parse(json)
const files = (await build({
  stdin: {
    contents: `
      import { createRoot } from 'react-dom/client'
      import './src/index.css'
      import Lab from './src/modules/lab'
      const params = new URL(location.href).searchParams
      createRoot(document.getElementById('root')).render(
        <Lab locale={params.get('locale')} assetUrl={path => '/' + path}
          entry={{ id: 'unknown', collection: 'world' }}
          go={query => history.pushState({}, '', '?' + new URLSearchParams(
            Object.entries(query).filter(([, v]) => v !== undefined)))}/>
      )`,
    loader: 'tsx', resolveDir: resolve('frontend'),
  },
  jsx: 'automatic', write: false, bundle: true, outdir: cache, loader: { '.woff2': 'dataurl', '.woff': 'dataurl' },
})).outputFiles
const browser = await chromium.launch({ channel: process.env.LAB_BROWSER })
try {
  for (const [locale, width] of [['es', 360], ['en', 430], ['pt', 320]]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } })
    const errors = []
    page.setDefaultTimeout(5000)
    page.on('pageerror', err => { console.error(err.message); errors.push(err.message) })
    let fail = true
    await page.route('https://panel.test/**', route => {
      const path = new URL(route.request().url()).pathname
      if (path === asset) {
        if (fail) {
          fail = false
          return route.fulfill({ status: 404 })
        }
        return route.fulfill({ contentType: 'application/json', body: json })
      }
      if (path === '/') return route.fulfill({ contentType: 'text/html', body:
        '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/test.css"><style>#root{overflow:auto}</style><div id="root"></div><script src="/test.js"></script>' })
      const file = files.find(f => f.path.endsWith(path.slice(-3)))
      return file ? route.fulfill({ body: file.text, contentType: path.endsWith('.css') ? 'text/css' : 'text/javascript' }) : route.abort()
    })
    await page.goto('https://panel.test/?locale=' + locale)
    await page.locator('[role=alert] button').click()
    const root = page.locator('.prediction-lab')
    const layout = async () => {
      assert.equal(await root.evaluate(el => el.scrollWidth <= el.clientWidth), true)
      assert.equal(await root.getAttribute('lang'), locale)
    }
    await root.locator('figure').waitFor()
    await layout()
    await page.screenshot({ path: cache + '/panel-' + locale + '.png' })
    assert.equal(await root.locator('.pl-abstain').count(), 1)
    assert.equal(await root.locator('.pl-region').count(), 0)
    const select = page.locator('select')
    const map = root.locator('figure svg').nth(1)
    const before = await map.innerHTML()
    await select.nth(1).selectOption('persistence')
    assert.notEqual(before, await map.innerHTML())
    assert.equal(await root.locator('.pl-abstain').count(), 1)
    await root.locator('tbody button').nth(4).click()
    assert.equal(await select.nth(1).inputValue(), 'cnn')
    await root.locator('table').first().screenshot({path: cache + '/scores-' + locale + '.png'})
    assert.equal(await root.locator('.pl-region').count(), 1)
    await select.first().selectOption(report.modis.examples[1].id)
    await root.locator('.pl-nav button').click()
    assert.equal(new URL(page.url()).searchParams.get('gy'), '2020')
    assert.equal(new URL(page.url()).searchParams.get('case'), report.modis.examples[1].id)
    await page.getByRole('button', { name: 'GOFER' }).click()
    assert.equal(await select.first().locator('option').count(), 25)
    assert.equal(await root.locator('.pl-abstain').count(), 1)
    await root.locator('.pl-nav button').click()
    assert.equal(new URL(page.url()).searchParams.has('gy'), false)
    assert.equal(new URL(page.url()).searchParams.get('case'), report.gofer.examples[0].id)
    await layout()
    await page.getByRole('button', { name: 'CEMS' }).click()
    for (const h of report.cems) {
      await page.getByRole('button', { name: h.horizon + ' h' }).click()
      const content = await root.innerText()
      for (const n of [h.delay.observed, h.delay.upper, h.scores.trees.growthBrier, h.scores.trees.brier]) {
        assert.ok(content.includes(n.toLocaleString(locale, { minimumFractionDigits: 5, maximumFractionDigits: 5 })))
      }
      await layout()
    }
    await root.locator('section').nth(1).screenshot({path: cache + '/bounds-' + locale + '.png'})
    assert.deepEqual(errors, [])
    await page.close()
    console.log(locale, width, 'passed')
  }
} finally {
  await browser.close()
}
