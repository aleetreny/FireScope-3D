// Run from frontend/ after both pipelines. No server, network access or Case.tsx edits.
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const cache = '../data/cache/'
const data = cache + 'v2/'
const study = JSON.parse(gunzipSync(await readFile(data + 'analogs/studies.json.gz'))).find((r) => r.id === 'pt-001')
const settings = {
  bundle: true,
  write: false,
  format: 'esm',
  jsx: 'automatic',
  define: { 'import.meta.env.BASE_URL': '"/"', 'process.env.NODE_ENV': '"production"' },
  outdir: 'test',
}
const bundle = await build({
  ...settings,
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    sourcefile: 'app.tsx',
    contents: `
import {createRoot} from 'react-dom/client'
import {Map as GL, setWorkerUrl} from 'maplibre-gl'
import Clocks from './src/modules/twoClocks'
import Compare from './src/modules/compare'
setWorkerUrl('/maplibre-gl-worker.mjs')
const map=new GL({container:'map',style:{version:8,sources:{},layers:[
  {id:'background',type:'background',paint:{'background-color':'#ddd'}},
  {id:'case-scar',type:'background',paint:{'background-color':'#abc'}}
]},center:[-7.1,42.4],zoom:8,attributionControl:false})
const root=createRoot(document.querySelector('main'))
const entry={...${JSON.stringify(study)},collection:'europe'}
const steps=entry.curve.map(([h,ha])=>({time:new Date(Date.parse(entry.start)+h*3600000).toISOString(),ha,rings:[]}))
const engine={map,fx:{enabled:false},flyToBox:box=>map.fitBounds(box,{duration:0,padding:8})}
window.map=map
map.on('error',e=>console.error(String(e.error)))
map.on('load',()=>{
  window.display=(mode,locale='es',clockMs=Date.parse('2025-08-21T23:59:59Z'))=>{
    const View=mode==='clock'?Clocks:Compare
    root.render(mode? <View {...{engine,entry,steps,locale,clockMs,assetUrl:path=>'/'+path,go:q=>window.lastGo=q,seek:i=>window.lastSeek=i}}/>:null)
  }
  window.display('clock')
})
`,
  },
})
const worker = await build({ ...settings, entryPoints: ['src/modules/compare/compare.worker.ts'] })
const js = bundle.outputFiles.find((x) => x.path.endsWith('.js')).text
const css =
  (await readFile('src/index.css', 'utf8')).split('/* ---------- app grid')[0].replace(/^@import.*$/gm, '') +
  bundle.outputFiles.find((x) => x.path.endsWith('.css')).text
const errors = []
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const touch = process.env.MOBILE === '1'
  const page = await browser.newPage({
    viewport: touch ? { width: 390, height: 844 } : { width: 800, height: 940 },
    hasTouch: touch,
    isMobile: touch,
  })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') {
      console.error(m.text(), m.location())
      errors.push(m.text())
    }
  })
  const files = []
  await page.route('**/*', async (r) => {
    const path = new URL(r.request().url()).pathname
    if (path === '/')
      return r.fulfill({
        contentType: 'text/html',
        body:
          '<!doctype html><html><head><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width, initial-scale=1"><meta charset="UTF-8"><style>' +
          css +
          ' #map{height:100%;flex:1;position:relative;overflow:hidden}body{display:flex}main{width:360px;padding:12px;overflow:auto}@media(max-width:450px){body{flex-direction:column}main{height:56%;width:100%}}</style></head><body><div id="map"></div><main></main><script type="module" src="/app.js"></script></body></html>',
      })
    if (path === '/maplibre-gl-worker.mjs')
      return r.fulfill({ contentType: 'application/javascript', path: 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs' })
    if (path === '/favicon.ico') return r.fulfill({ status: 204 })
    if (path === '/app.js' || path === '/compare.worker.ts')
      return r.fulfill({ contentType: 'application/javascript', body: path === '/app.js' ? js : worker.outputFiles[0].text })
    if (path.startsWith('/atlas/v2/')) {
      files.push(path)
      return r.fulfill({ path: '../data/cache/v2/' + path.slice('/atlas/v2/'.length) })
    }
    return r.abort()
  })
  await page.goto('https://atlas.test')
  const layer = async (id, expected = true) =>
    page.waitForFunction(([id, expected]) => !!window.map.getLayer(id) === expected, [id, expected])
  const display = (...args) => page.evaluate((args) => window.display(...args), args)
  const main = page.locator('main')
  const narrow = async () => {
    await main.evaluate((el) => (el.style.width = '300px'))
    assert.equal(await main.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
    await main.evaluate((el) => (el.style.width = '430px'))
    assert.equal(await main.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
    await main.evaluate((el) => (el.style.width = '360px'))
  }
  await page.locator('.tc-v2 select').first().selectOption('EMSR837-AOI01')
  await page.waitForFunction(() => document.querySelector('.tc-v2 details')?.textContent.includes('EMSR837'))
  await layer('v2-clocks')
  assert.equal(await page.evaluate(() => window.map.getLayoutProperty('case-scar', 'visibility')), 'none')
  await page.evaluate(() => {
    window.map.addLayer({ id: 'case-after', type: 'background' })
  })
  await page.waitForFunction(() => window.map.getLayoutProperty('case-after', 'visibility') === 'none')
  if (touch) await page.locator('.tc-key').first().tap()
  else await page.locator('.tc-key').first().click()
  await narrow()
  await page.screenshot({ path: cache + (touch ? 'clocks-touch.png' : 'clocks.png') })
  await display('clock', 'pt', Date.parse('2023-01-01'))
  await layer('v2-clocks', false)
  assert.equal(await page.locator('.tc-key').count(), 0)
  const before = files.length
  await page.locator('.tc-v2 select').first().selectOption('EMSR888-AOI01')
  await display('clock', 'en', Date.parse('2026-07-03T12:00Z'))
  await page.getByText('No map yet at this time.').waitFor()
  assert.equal(files.length, before)
  await page.getByRole('button', { name: 'Captured' }).click()
  await layer('v2-clocks')
  assert.equal(await page.locator('.tc-key').count(), 2)
  await page.getByRole('button', { name: 'Delivered', exact: true }).click()
  await layer('v2-clocks', false)
  await page.getByRole('button', { name: 'Go to first map' }).click()
  await layer('v2-clocks')
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByText(/Image predates/).waitFor()
  assert.equal(await page.locator('.tc-key').count(), 9)
  await display('compare', 'es', Date.parse(study.start))
  await layer('v2-clocks', false)
  await layer('v2-analogs')
  assert.equal(await page.evaluate(() => window.map.getLayoutProperty('case-scar', 'visibility')), 'visible')
  assert.equal(await page.evaluate(() => window.map.getLayoutProperty('case-after', 'visibility')), 'visible')
  await page.getByText('Ver en mapa').click()
  await page.locator('.an-sync input').press('ArrowRight')
  await page.waitForFunction(() => window.lastSeek >= 0)
  await narrow()
  await page.waitForFunction(() => window.map.queryRenderedFeatures(undefined, { layers: ['v2-analogs'] }).length > 1)
  await page.screenshot({ path: cache + (touch ? 'compare-touch.png' : 'compare.png') })
  await page.getByText(/Cómo se parecen/).click()
  await page.getByText('Probar sin cada variable').click()
  await page.getByText(/Análogos que se mantienen/).waitFor()
  await narrow()
  const saved = page.waitForEvent('download')
  await page.getByText('↓ JSON').click()
  const audit = JSON.parse(await readFile(await (await saved).path()))
  assert.equal(audit.matches.length, 20)
  assert.equal(audit.sensitivity.length, audit.keys.length)
  for (const pool of ['regional', 'effis', 'world']) {
    await page.locator('.an-v2 select').first().selectOption(pool)
    await page.waitForFunction(
      (pool) =>
        document.querySelector('.an-v2 select')?.value === pool &&
        document.querySelectorAll('.an-v2 select')[1]?.options.length === 20,
      pool,
    )
    await narrow()
    console.log(pool, await page.locator('[role=status]').innerText())
  }
  await page.getByText('Registro mundial completo').click()
  await page.locator('.an-year').first().waitFor()
  assert.equal(await page.locator('.an-year').count(), 24)
  await page.getByLabel('Área mínima').selectOption('3')
  await narrow()
  await display('compare', 'pt', Date.parse(study.start))
  await page.locator('.an-v2 summary').first().click()
  await page.locator('.an-v2 input[type=number]').first().fill('999999999')
  await page.getByText(/Sem resultados/).waitFor()
  await layer('v2-analogs', false)
  await page.getByText('Repor', { exact: true }).click()
  await layer('v2-analogs')
  await page.getByText(/Abrir ficha/).click()
  assert.ok(await page.evaluate(() => window.lastGo.gy))
  await display(null)
  await layer('v2-analogs', false)
  assert.equal(await page.evaluate(() => window.map.getSource('v2-clocks') || window.map.getSource('v2-analogs')), undefined)
  assert.deepEqual(errors, [])
  console.log('Panels OK', files.length, 'local assets')
} finally {
  await browser.close()
}
