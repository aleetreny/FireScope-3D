import { launch, session, site, out } from './mirror.mjs'
import assert from 'node:assert/strict'
const browser = await launch()
try {
  for (const id of ['pinhao-2019-03-01', 'larouco-2025-08']) {
    const env = await session(browser)
    const { page, errors } = env
    if (id.startsWith('larouco')) env.fault = (e) => (e.includes('arrival.png') ? { status: 503 } : null)
    await page.goto(site + '?incident=' + id + '&nointro')
    await page.waitForFunction(() => window.__scene?.ready || window.__store?.getState().loadError, null, { timeout: 25000 })
    const state = await page.evaluate(async () => {
      const sc = window.__scene
      if (!sc?.ready) return { error: window.__store.getState().loadError }
      await sc.ringsReady
      const p = sc.innerMesh.geometry.attributes.position
      let lo = Infinity,
        hi = -Infinity
      for (let i = 0; i < p.count; i++) {
        lo = Math.min(lo, p.getY(i))
        hi = Math.max(hi, p.getY(i))
      }
      return { span: hi - lo, rings: sc.rings.length }
    })
    console.log(id, state, errors)
    assert.ok(state.span > 20 && state.rings === 2)
    await page.locator('.map-degraded').waitFor()
    await page.screenshot({ path: out + '/' + id + '-degraded.jpg' })
    if (id.startsWith('larouco')) {
      assert.match(await page.locator('.map-degraded').innerText(), /arrival/i)
      env.fault = () => null
      await page.locator('.map-degraded button').click()
      await page.waitForFunction(() => window.__scene.uniforms.uArrOn.value === 1)
      await page.locator('.map-degraded').waitFor({ state: 'hidden' })
      env.fault = (path) => (path.includes('/s2/') ? { status: 429 } : null)
      await page.evaluate(() => {
        const s = window.__store.getState()
        s.setTime(s.t1)
        s.setLayer('satellite', true)
      })
      await page.waitForFunction(() => document.querySelector('.map-degraded')?.textContent.includes('Sentinel'), null, {
        timeout: 4000,
      })
      assert.equal(await page.evaluate(() => window.__scene.uniforms.uSatOn.value), 0)
      env.fault = () => null
      await page.locator('.map-degraded button').click()
      await page.waitForFunction(() => window.__scene.uniforms.uSatOn.value === 1)
      await page.locator('.map-degraded').waitFor({ state: 'hidden' })
    } else {
      assert.match(await page.locator('.map-degraded').innerText(), /imagery/i)
      assert.ok(env.requests.some((e) => e.path.endsWith('relief/tiles.bin') && e.status === 206))
      assert.doesNotMatch(await page.locator('.attribution').innerText(), /Esri/)
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally {
  await browser.close()
}
