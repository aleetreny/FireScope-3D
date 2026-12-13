// Run from frontend/ after both pipelines. No server, network access or Case.tsx edits.
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { mkdir, readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const outDir = '../data/cache/neon-analog/'
await mkdir(outDir, { recursive: true })
const data = '../data/cache/v2/'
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
    root.render(mode? <View {...{engine,entry:mode==='clock'?undefined:entry,steps,locale,clockMs,assetUrl:path=>'/'+path,go:q=>window.lastGo=q,seek:i=>window.lastSeek=i}}/>:null)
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
let allowHttp500 = false
const failPaths = new Set()
const delayPaths = new Map()
let delayGate = null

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
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const txt = m.text()
      if (allowHttp500 && /500|Failed to load resource/.test(txt)) return
      console.error(txt, m.location())
      errors.push(txt)
    }
  })
  const files = []
  const atlasRequests = []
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
    if (failPaths.has(path)) {
      atlasRequests.push(path)
      return r.fulfill({ status: 500, body: 'injected error' })
    }
    if (delayPaths.has(path)) {
      atlasRequests.push(path)
      const ms = delayPaths.get(path)
      if (delayGate) delayGate()
      await new Promise((res) => setTimeout(res, ms))
      try {
        return await r.fulfill({ path: 'public/atlas/' + path.slice('/atlas/'.length) })
      } catch {
        return
      }
    }
    if (path.startsWith('/atlas/v2/')) {
      files.push(path)
      return r.fulfill({ path: '../data/cache/v2/' + path.slice('/atlas/v2/'.length) })
    }
    if (path.startsWith('/atlas/')) {
      atlasRequests.push(path)
      return r.fulfill({ path: 'public/atlas/' + path.slice('/atlas/'.length) })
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
    assert.equal(await main.evaluate((el) => el.scrollWidth <= el.clientWidth), true, 'overflow at 300px')
    await main.evaluate((el) => (el.style.width = '430px'))
    assert.equal(await main.evaluate((el) => el.scrollWidth <= el.clientWidth), true, 'overflow at 430px')
    await main.evaluate((el) => (el.style.width = '360px'))
  }

  // 1. Existing twoClocks + handoff checks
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
  await page.screenshot({ path: outDir + (touch ? 'clocks-touch.png' : 'clocks.png') })
  await display('clock', 'pt', Date.parse('2023-01-01'))
  await layer('v2-clocks', false)
  assert.equal(await page.locator('.tc-key').count(), 0)
  const before = files.length
  await page.locator('.tc-v2 select').first().selectOption('EMSR888-AOI01')
  await display('clock', 'en', Date.parse('2026-07-03T12:00Z'))
  await page.getByText('No map yet at this time.').waitFor()
  assert.equal(files.length, before)
  await page.getByRole('button', { name: 'Image time', exact: true }).click()
  await layer('v2-clocks')
  assert.equal(await page.locator('.tc-key').count(), 2)
  await page.getByRole('button', { name: 'Delivery time', exact: true }).click()
  await layer('v2-clocks', false)
  await page.getByRole('button', { name: 'Go to first map' }).click()
  await layer('v2-clocks')
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByText(/Image predates/).waitFor()
  assert.equal(await page.locator('.tc-key').count(), 9)

  // 2. Compare: studies, multivariable exploration, sensitivity, JSON export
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
  await page.screenshot({ path: outDir + (touch ? 'compare-touch.png' : 'compare.png') })

  // Multivariable profile list + 2D scatter explorer + weights/presets
  await page.getByText(/En qué se diferencia cada uno/).click()
  assert.equal(await page.locator('.an-row').count(), 20)
  await page.getByRole('group', { name: 'Ordenar lista' }).getByRole('button', { name: 'ha', exact: true }).click()
  await page.locator('.an-row').nth(1).click()
  await narrow()

  await page.getByText(/Gráfico de dos datos/).click()
  await page.locator('.an-scatter .an-dot').first().waitFor()
  await page.getByLabel('Eje Y').selectOption('elevation')
  await page.locator('.an-scatter .an-dot').first().focus()
  await page.keyboard.press('Enter')
  await narrow()

  await page.getByText(/Cómo se parecen/).click()
  await page.getByText('Probar sin cada variable').click()
  await page.getByText(/Resultados que siguen en la lista/).waitFor()
  await narrow()

  // Apply multivariable preset + custom weight + radius filter
  await page.locator('.an-v2 summary').first().click()
  await page.getByRole('button', { name: 'Meteorología' }).click()
  await page.getByRole('button', { name: /Área \(ha\) 1×/ }).click()
  await page.getByRole('button', { name: /Área \(ha\) 2×/ }).waitFor()
  await page.getByRole('button', { name: '≤500 km' }).click()
  await page.getByRole('button', { name: '10', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('.an-v2 select')[1]?.options.length <= 10)
  await page.getByRole('button', { name: 'Restablecer', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('.an-v2 select')[1]?.options.length === 20)
  await page.locator('.an-v2 summary').first().click()

  const saved = page.waitForEvent('download')
  await page.getByText('↓ JSON').click()
  const audit = JSON.parse(await readFile(await (await saved).path()))
  assert.equal(audit.matches.length, 20)
  assert.ok(audit.scatter && audit.scatter.pairCount > 0)

  // 3. Static pools: regional, effis, world (fast sample)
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

  // 4. Full GlobFire (12.57M) on-demand: NO automatic binary download before clicking search!
  atlasRequests.length = 0
  await page.locator('.an-v2 select').first().selectOption('world-full')
  await page.getByText(/No se descarga nada hasta entonces/).waitFor()
  await page.getByText(/registros/).first().waitFor()
  assert.equal(
    atlasRequests.some((p) => p.includes('/points/') || p.includes('/days/')),
    false,
    'world-full must NOT download points/ or days/ automatically',
  )
  await narrow()

  // 4a. Invalid range validation (from > to)
  const fromInput = page.getByLabel('Desde año')
  const toInput = page.getByLabel('Hasta año')
  await fromInput.fill('2025')
  await toInput.fill('2020')
  await page.getByText(/El rango debe estar entre 2002 y 2025/).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Buscar en GlobFire' }).isDisabled(), true)

  // 4b. Single-year real binary scan (2025, 421,184 records)
  await fromInput.fill('2025')
  await toInput.fill('2025')
  await page.getByRole('button', { name: 'Buscar en GlobFire' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.an-v2 select')[1]?.options.length === 20)
  await page.getByText(/Cobertura: 1\/1/).waitFor()
  await layer('v2-analogs')
  assert.ok(atlasRequests.includes('/atlas/points/2025.bin'))
  assert.ok(!atlasRequests.some((p) => p.includes('/days/')), 'days/ must NOT load until user requests trajectories')
  console.log('world-full 2025', await page.locator('[role=status]').innerText())
  await narrow()

  // Single-pass sensitivity on full GlobFire (instant, zero re-download)
  const reqsBeforeSens = atlasRequests.length
  await page.getByText(/Cómo se parecen/).click()
  await page.getByText('Probar sin cada variable').click()
  await page.getByText(/Resultados que siguen en la lista/).waitFor()
  assert.equal(atlasRequests.length, reqsBeforeSens, 'full GlobFire sensitivity should not re-fetch binaries')

  // On-demand MODIS FLC1 trajectories for matched top-20
  await page.getByRole('button', { name: /Cargar trayectorias MODIS/ }).click()
  await page.locator('.an-sync input').waitFor()
  assert.ok(atlasRequests.includes('/atlas/days/2025.bin'))
  await page.screenshot({ path: outDir + (touch ? 'compare-full-touch.png' : 'compare-full.png') })
  await narrow()

  // Export full-GlobFire JSON audit and check coverage + sensitivity
  const savedFull = page.waitForEvent('download')
  await page.getByText('↓ JSON').click()
  const fullAudit = JSON.parse(await readFile(await (await savedFull).path()))
  assert.equal(fullAudit.pool, 'world-full')
  assert.equal(fullAudit.coverage.scannedRecords, 421184)
  assert.equal(fullAudit.coverage.totalGlobFire, 12567011)
  assert.equal(fullAudit.coverage.trajectoriesLoaded, true)
  assert.equal(fullAudit.matches.length, 20)
  assert.equal(fullAudit.sensitivity.length, fullAudit.keys.length)

  // 4c. Mid-scan Cancel on 3-year range (2023–2025; 2025 cached, 2024 delayed -> cancel before 2023!)
  await page.getByRole('button', { name: '3 años' }).click()
  let hit2024
  const wait2024 = new Promise((res) => (hit2024 = res))
  delayGate = hit2024
  delayPaths.set('/atlas/points/2024.bin', 2000)
  atlasRequests.length = 0
  await page.getByRole('button', { name: /Buscar en GlobFire|Actualizar búsqueda/ }).click()
  await wait2024
  await page.getByRole('button', { name: 'Cancelar búsqueda' }).click()
  await page.getByText(/Búsqueda detenida: resultados parciales/).waitFor()
  assert.equal(atlasRequests.includes('/atlas/points/2023.bin'), false, '2023 must not be fetched after cancel')
  delayPaths.clear()
  delayGate = null

  // 4d. Partial error (HTTP 500 on 2024 in 2024–2025 scan -> warns about 2024, keeps 2025 results)
  allowHttp500 = true
  failPaths.add('/atlas/points/2024.bin')
  await fromInput.fill('2024')
  await toInput.fill('2025')
  await page.getByRole('button', { name: /Buscar en GlobFire|Actualizar búsqueda/ }).click()
  await page.getByText(/No se pudieron leer algunos años: 2024/).waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.an-v2 select')[1]?.options.length === 20)
  failPaths.clear()

  // 4e. Total error + Retry recovery (HTTP 500 on 2022 single-year scan)
  failPaths.add('/atlas/points/2022.bin')
  await fromInput.fill('2022')
  await toInput.fill('2022')
  await page.getByRole('button', { name: /Buscar en GlobFire|Actualizar búsqueda/ }).click()
  await page.getByText(/Catálogo no disponible/).waitFor()
  failPaths.clear()
  await page.getByRole('button', { name: 'Reintentar' }).click()
  await page.getByText(/Cobertura: 1\/1/).waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.an-v2 select')[1]?.options.length === 20)
  allowHttp500 = false

  // 5. PT locale, zero-result filter, Reset, Open case, unmount cleanup
  await page.locator('.an-v2 select').first().selectOption('world')
  await page.waitForFunction(() => document.querySelectorAll('.an-v2 select')[1]?.options.length === 20)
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
  console.log('Panels OK', touch ? '(MOBILE)' : '(DESKTOP)', files.length, 'v2 assets,', atlasRequests.length, 'atlas requests')
} finally {
  await browser.close()
}
