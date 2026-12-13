import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { launch, session, site, link, staged, out } from './mirror.mjs'

// Change one known acquisition in memory only. The rest of Covilhã stays real.
const suffix = 'atlas/lab/pt-081/analysis.json'
const buffer = readFileSync(staged + '/' + suffix)
const source = JSON.parse(buffer[0] === 31 ? gunzipSync(buffer) : buffer)
const browser = await launch()
try {
  for (const power of [null, 0]) {
    const { page, errors } = await session(browser, { tiles: true })
    const row = [...source.thermal[Math.floor(source.thermal.length / 2)]]
    row[3] = power
    await page.route('**/' + suffix, (route) =>
      route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { ...source, thermal: [row] } }),
    )
    await page.goto(site + link('pt-081', undefined, 'en'))
    const svg = page.locator('.charts svg[aria-label="Fire power"]')
    await svg.waitFor()
    const download = page.waitForEvent('download')
    await page.locator('.charts .fa-dl').nth(2).click()
    const file = await download
    const data = readFileSync(await file.path(), 'utf8')
      .trim()
      .split(/\r?\n/)
      .slice(1)
    const missing = data.filter((s) => s.endsWith(',')).length
    const line = await svg.locator('path[fill=none]').first().getAttribute('d')
    console.log('Input MW', power, 'blank CSV rows', missing, 'chart segments', line.split('M').length - 1)
    await page.screenshot({ path: out + '/thermal-' + power + '.jpg' })
    assert.equal(missing, power === null ? 1 : 0)
    assert.equal(line.split('M').length - 1, power === null ? 2 : 1)
    assert.deepEqual(errors, [])
    await page.context().close()
  }
} finally {
  await browser.close()
}
