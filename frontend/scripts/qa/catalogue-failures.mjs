import assert from 'node:assert/strict'
import { launch, session, site, move, link, staged, out } from './mirror.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
const browser = await launch()
const path = 'atlas/lab/gofer/index.json'
const original = JSON.parse(readFileSync(staged + '/' + path)).records
const records = []
try {
  for (const fault of [{ status: 404 }, { truncate: true }, { status: 429 }]) {
    const env = await session(browser)
    const { page } = env
    try {
      env.fault = (k) => (k === path ? fault : null)
      await page.goto(site + '?layers=replay')
      await page.locator('.fa-chip.replay b').waitFor({ timeout: 10000 })
      await page.waitForFunction(() => Number(document.querySelector('.fa-chip.replay b')?.textContent) > 0)
      await page.waitForTimeout(250)
      const count = async () => +(await page.locator('.fa-chip.replay b').textContent())
      const before = await count()
      const shown = await page
        .locator('.fa-toast')
        .innerText({ timeout: 1100 })
        .catch(() => '')
      console.log(fault, before, shown)
      await page.evaluate(() => {
        window.originalMap = window.__atlas.map
      })
      env.fault = () => null
      if (shown.includes('GOFER')) {
        await page.locator('.fa-toast button').click()
        await page.waitForFunction(
          (expected) => Number(document.querySelector('.fa-chip.replay b')?.textContent) === expected,
          before + original.length,
          { timeout: 8000 },
        )
      }
      const recovered = await count()
      const preserved = await page.evaluate(() => window.__atlas.map === window.originalMap)
      await move(page, link(original[0].id))
      await page.waitForTimeout(1200)
      const accessible = await page
        .locator('.fa-banner')
        .getAttribute('data-record', { timeout: 1000 })
        .catch(() => null)
      records.push({ fault, before, shown, recovered, preserved, accessible, errors: env.errors })
    } finally {
      await page.context().close()
    }
  }
} finally {
  await browser.close()
  writeFileSync(out + '/missing-index.json', JSON.stringify(records, null, 2))
}
for (const r of records) {
  assert(r.before > 200)
  assert.match(r.shown, /GOFER/)
  assert.equal(r.recovered - r.before, original.length)
  assert(r.preserved)
  assert.equal(r.accessible, original[0].id)
  assert.deepEqual(r.errors, [])
}
