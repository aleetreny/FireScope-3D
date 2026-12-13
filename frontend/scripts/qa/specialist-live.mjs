// Test only the three actual map providers. Media and the incident use the signed edition.
import { launch, session, site, out } from './mirror.mjs'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

const browser = await launch()
try {
  const { page, errors } = await session(browser)
  const services = /^https:\/\/(?:cartografia\.dgterritorio\.gov\.pt|s3\.amazonaws\.com|tiles\.maps\.eox\.at)\//
  await page.route(services, (route) => route.continue())
  const counts = {}
  page.on('response', (res) => {
    if (services.test(res.url())) {
      const key = new URL(res.url()).hostname + ' ' + res.status()
      counts[key] = (counts[key] || 0) + 1
    }
  })
  await page.goto(site + '?incident=pinhao-2019-03-01&nointro')
  await page.waitForFunction(() => window.__scene?.ready || window.__store?.getState().loadError, null, { timeout: 45000 })
  await page.evaluate(() => window.__scene.ringsReady)
  await page.waitForFunction(() => !window.__scene.pending.size, null, { timeout: 45000 })
  await page.waitForTimeout(400)
  const report = await page.evaluate(() => {
    const sc = window.__scene
    const p = sc.innerMesh.geometry.attributes.position
    let lo = Infinity,
      hi = -Infinity
    for (let i = 0; i < p.count; i++) {
      lo = Math.min(lo, p.getY(i))
      hi = Math.max(hi, p.getY(i))
    }
    return {
      span: hi - lo,
      rings: sc.rings.length,
      ortho: sc.ortho,
      credits: document.querySelector('.attribution')?.innerText,
      missing: [...sc.missing.keys()],
    }
  })
  console.log(report, counts, errors)
  writeFileSync(out + '/pinhao-live.json', JSON.stringify({ ...report, counts, errors }, null, 2))
  await page.screenshot({ path: out + '/pinhao-live.jpg', quality: 88 })
  assert(report.span > 20 && report.rings === 2)
  assert.deepEqual(errors, [])
  assert.equal(report.ortho, true)
  assert.match(report.credits, /Direção-Geral do Território/)
  assert.doesNotMatch(report.credits, /Esri/)
  assert.deepEqual(report.missing, [])
} finally {
  await browser.close()
}
