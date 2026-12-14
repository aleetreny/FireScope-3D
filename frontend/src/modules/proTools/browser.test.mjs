// Run from frontend with a built site on FIELD_URL. All requests for local data
// resolve to the worktree copy. Chrome writes only inside the ignored test folder.
import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { mkdir, readFile, open, stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
const local = !process.env.FIELD_URL
const qa=local && process.env.ATLAS_DATA ? await import('../../../scripts/qa/mirror.mjs') : null
const base = qa?.site ?? process.env.FIELD_URL ?? 'https://field.invalid/fireline-atlas/'
const dist = resolve(process.env.FIELD_DIST || 'dist')
const data = process.env.VITE_DATA_BASE
async function fromDisk(route) {
  const url = route.request().url()
  const remote = !!data && url.startsWith(data)
  if (!remote && !url.startsWith(base)) return route.continue()
  const path = resolve(dist, new URL(url).pathname.slice(new URL(remote ? data : base).pathname.length) || 'index.html')
  if (!path.startsWith(dist + sep)) return route.abort()
  const headers = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Range' }
  const file = await stat(path).catch(() => null)
  if (!file?.isFile()) return route.fulfill({ status: 404, headers })
  const bounds = route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)
  if (!bounds) return route.fulfill({ path, headers })
  const start=Number(bounds[1]), end=bounds[2] ? Number(bounds[2]) : file.size - 1
  if (start > end || end >= file.size) return route.fulfill({status:416,headers})
  const source = await open(path)
  const body = Buffer.alloc(end - start + 1)
  try { assert.equal((await source.read(body,0,body.length,start)).bytesRead,body.length) }
  finally { await source.close() }
  return route.fulfill({status:206,body,headers:{...headers,'content-range':`bytes ${start}-${end}/${file.size}`}})
}
const out = qa ? qa.out+'/field/' : 'node_modules/.field-check/'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader', '--use-angle=metal'] })
try {
  for (const mobile of [false, true]) {
    const page = qa ? (await qa.session(browser,{width:mobile?390:1366,height:mobile?844:850,tiles:true})).page : await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 850 },
      isMobile: mobile,
      hasTouch: mobile,
      serviceWorkers: 'block',
    })
    if (local && !qa) await page.route('**/*',fromDisk)
    page.setDefaultTimeout(25000)
    const errors = []
    const requests = []
    page.on('request', (r) => requests.push([r.method(), r.url()]))
    page.on('pageerror', (e) => {
      console.error(e)
      errors.push(e.message)
    })
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource|Access to fetch/.test(m.text()))
        console.log(m.text().slice(0, 180))
    })
    const click = (label) => page.locator('.ft').getByRole('button', { name: label, exact: true }).click()
    const download = async (label, name) => {
      const [d] = await Promise.all([page.waitForEvent('download'), click(label)])
      const path = out + (name ?? d.suggestedFilename())
      await d.saveAs(path)
      console.log(path, (await readFile(path)).length)
      return path
    }
    const check = async (id) => {
      assert(await page.locator('.ft').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
      await page.screenshot({ path: out + id + (mobile ? '-mobile' : '') + '.png' })
    }
    const go = async (tool) => {
      await page.goto(base + '?case=pt-081&lang=es&tool=' + tool)
      await page.waitForSelector('.ft')
    }
    await go('twin3d')
    await page.waitForSelector('.ft-layer')

    await page
      .getByText(/AWS Terrain Tiles/)
      .first()
      .waitFor()
    await page.waitForTimeout(3200)
    console.log('available layers', await page.locator('.ft-layer input[type=checkbox]:enabled').count())
    assert((await page.locator('.ft-layer').count()) >= 16)
    await click('Trazar línea')
    const canvas = page.locator('.maplibregl-canvas')
    const box = await canvas.boundingBox()
    for (const [x, y] of [
      [0.36, 0.42],
      [0.63, 0.51],
    ]) {
      if (mobile) await page.touchscreen.tap(box.x + box.width * x, box.y + box.height * y)
      else await page.mouse.click(box.x + box.width * x, box.y + box.height * y)
    }
    await click('Terminar')
    await page.waitForSelector('.ft-chart')
    await page.locator('.ft-slider').press('End')
    await check('profile')
    await download('Descargar perfil · CSV', mobile ? 'mobile.csv' : 'profile.csv')
    for (const key of ['Pendiente', 'Elevación', 'Bandas de cota', 'Orientación']) {
      const layer = page.locator('.ft-layer').filter({ hasText: key }).locator('[type=checkbox]')
      await layer.check()
      await page.waitForTimeout(250)
      if (key === 'Pendiente') await check('slope')
      await layer.uncheck()
    }
    if (!mobile && process.env.FIELD_IMAGES) {
      const enabled = page.locator('.ft-layer input[type=checkbox]:enabled')
      assert((await enabled.count()) >= 16)
      for (const layer of await enabled.all()) {
        const before = await layer.isChecked()
        await layer.click()
        assert.equal(await layer.isChecked(), !before)
        await layer.click()
        assert.equal(await layer.isChecked(), before)
      }
      await page.locator('.ft-layer').filter({ hasText: 'dNBR' }).locator('[type=checkbox]').check()
      await page.locator('.ft-slider').press('Home')
      await page.locator('.ft-slider').press('End')
      const mid = await page.locator('.ft-slider').getAttribute('max')
      await page.locator('.ft-slider').fill(String(Math.floor(+mid / 2)))
      await page.getByRole('button', { name: /Ir al mapa/ }).click()
      assert(await page.locator('.ft-layer').filter({ hasText: 'dNBR' }).locator('[type=checkbox]').isDisabled())
      await download('Descargar perfil · CSV', 'partial.csv')
      await page.goto(base + '?case=ourense&tool=twin3d&lang=es&step=1&clock=delivery')
      await page
        .getByText(/AWS Terrain Tiles/)
        .first()
        .waitFor()
      await page.waitForTimeout(3200)
      await check('ourense')
      assert.equal(await page.locator('.fa-mark.future:visible').count(), 0)
      assert(await page.locator('.ft-layer').filter({ hasText: 'Sin observar' }).locator('[type=checkbox]').isEnabled())
    }
    await go('proTools')
    await page.waitForTimeout(3050)
    await page.locator('.ft textarea').fill('Observación · Covilhã')
    await click('Centro')
    await click('Guardar')
    await page.getByPlaceholder('Nombre de colección').fill('Portugal')
    await click('Crear')
    await click('+ Este caso')
    await page.reload()
    await page.getByText('Observación · Covilhã', { exact: true }).waitFor()
    assert.equal(await page.locator('.ft-note a').count(), 1)
    await check('notebook')
    await click('Exportar')
    await check('exports')
    if (!mobile) {
      const path = await download('GeoJSON', 'public.geojson')
      const data = JSON.parse(await readFile(path))
      assert.equal(data.features.length, 2)
      await click('Cuaderno')
      await page.locator('.ft-file').setInputFiles({
        name: 'local.geojson',
        mimeType: 'application/geo+json',
        buffer: Buffer.from(JSON.stringify(data.features[1])),
      })
      await page.getByText('Encuadrar', { exact: true }).waitFor()
      await click('Exportar')
      assert(!requests.some(([, url]) => /gis.worker|report.worker|sql-wasm/.test(url)))
      assert(!requests.some(([method, url]) => method === 'POST' || url.includes('local.geojson')))
      await page.locator('.ft-consent input').check()
      for (const label of ['GeoJSON', 'CSV', 'GeoTIFF', 'Informe PDF', 'GeoPackage', 'GeoParquet']) await download(label)
    }
    await click('Clase y vídeo')
    await click('1 · Inicio')
    await click('Siguiente')
    const lessonData = page.locator('.ft summary').filter({hasText:'Ver los datos'})
    await lessonData.click()
    assert(await lessonData.evaluate(el=>el.parentElement.open))
    await check('lesson')
    if (!mobile) {
      await click('Exportar')
      const early = JSON.parse(await readFile(await download('GeoJSON', 'early.geojson')))
      assert.deepEqual(
        early.features.map((f) => f.properties.kind),
        ['reference', 'outline', 'import'],
      )
      await click('Clase y vídeo')
      await click('Grabar vídeo')
      await page.waitForTimeout(1200)
      await click('3 · Cierre')
      await page.waitForTimeout(2000)
      await download('Detener y descargar')
    }
    for (const locale of ['pt', 'en']) {
      await page.locator('.fa-tool-bar select').last().selectOption(locale)
      await page.locator('.fa-tool-body[lang=' + locale + ']').waitFor()
      await check(locale)
    }
    if (!mobile && process.env.FIELD_IMAGES) {
      await page.route('**/atlas/context/pt-081.png', (r) => r.abort())
      await go('twin3d')
      await page.waitForTimeout(4500)
      await click('Trazar línea')
      for (const x of [0.43, 0.55]) await page.mouse.click(box.x + box.width * x, box.y + box.height * 0.5)
      await click('Terminar')
      await page
        .getByText(/MapLibre DEM/)
        .first()
        .waitFor()
      await download('Descargar perfil · CSV', 'map-a.csv')
      await page.locator('.fa-ex').click()
      await page.waitForTimeout(3000)
      await download('Descargar perfil · CSV', 'map-b.csv')
      await page.goto(base + '?incident=larouco-2025-08')
      await page.waitForSelector('canvas')
      await page.waitForTimeout(2800)
      await page.screenshot({ path: out + 'larouco.png' })
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally {
  await browser.close()
}
