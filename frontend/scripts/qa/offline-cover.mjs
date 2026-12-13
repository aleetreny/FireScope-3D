import { launch, session, site, link, move, out } from './mirror.mjs'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const browser = await launch(),
  reports = []
try {
  const { page, errors } = await session(browser)
  for (const [id, year] of [['effis-14935'], ['effis-281119'], ['21451750', 2025], ['effis-19922']]) {
    if (!reports.length) await page.goto(site + link(id, year))
    else await move(page, link(id, year))
    await page.waitForFunction((id) => {
      const m = window.__atlas?.map
      return (
        document.querySelector('[data-record]')?.dataset.record === id &&
        m &&
        !m.isMoving() &&
        m.getLayer('relief') &&
        m.isSourceLoaded('relief')
      )
    }, id)
    await page.waitForTimeout(850)
    for (const z of [0, 17, 19.5]) {
      if (z)
        await page.evaluate((z) => {
          window.__atlas.map.jumpTo({ zoom: z })
        }, z)
      await page.waitForTimeout(500)
      const result = await page.evaluate(async () => {
        const a = window.__atlas,
          m = a.map
        const c = document.createElement('canvas')
        c.width = 96
        c.height = 54
        const ctx = c.getContext('2d')
        await new Promise((resolve) => {
          m.once('render', () => {
            ctx.drawImage(m.getCanvas(), 0, 0, c.width, c.height)
            resolve()
          })
          m.triggerRepaint()
        })
        const px = ctx.getImageData(0, 0, c.width, c.height).data
        let dark = 0
        for (let j = 0; j < px.length; j += 4) if (px[j] < 26 && px[j + 1] < 32 && px[j + 2] < 36) dark++
        return { dark, total: px.length / 4, z: m.getZoom(), pitch: m.getPitch(), terrain: !!m.getTerrain(), info: a.status }
      })
      console.log(id, result)
      reports.push({ id, ...result })
      await page.locator('.fa-stage').screenshot({ path: out + '/cover-' + id + '-' + z + '.jpg' })
    }
  }
  assert.deepEqual(errors, [])
  // The backup itself can fail. Its positive status must follow decoding, and
  // retrying should not replace the case or the WebGL context.
  for(const fault of [{truncate:true},{status:503}]){
    const env = await session(browser)
    const {page:p}=env
    env.fault=path=>path.endsWith('geography/relief.jpg')?fault:null
    await p.goto(site+link('effis-14935'))
    await p.waitForFunction(()=>window.__atlas?.status.imagery==='failed')
    await p.evaluate(()=>{window.beforeRetry=window.__atlas.map})
    assert.match(await p.locator('.fa-offline').innerText(),/no disponible/)
    env.fault=()=>null
    await p.locator('.fa-offline button').click()
    await p.waitForFunction(()=>window.__atlas?.status.imagery==='fallback'&&window.__atlas.map.isSourceLoaded('relief'))
    assert(await p.evaluate(()=>window.__atlas.map===window.beforeRetry))
    assert.deepEqual(env.errors,[])
    await p.context().close()
  }
} finally {
  await browser.close()
  writeFileSync(out + '/cover.json', JSON.stringify(reports, null, 2))
}
for (const r of reports) assert(r.dark / r.total < 0.02, r.id + ' missing offline coverage ' + r.dark + '/' + r.total)
