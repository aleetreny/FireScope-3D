import assert from 'node:assert/strict'
import { launch, session, site, link } from './mirror.mjs'
const browser = await launch()
try {
  for (const [id, year, asset] of [
    ['effis-14935', null, 'v2/dossier/records.bin'],
    ['1999_AZ-PHD-Y760_SHIRTTAIL', null, 'v2/dossier/records.bin'],
    ['pt-081', null, 'case-evidence/catalogue.json'],
    ['21391187', 2025, 'v2/dossier/2025.bin'],
  ]) {
    const env = await session(browser, { tiles: true })
    const { page } = env
    let fail = true
    env.fault = (path) => (fail && path.endsWith(asset) ? { truncate: true } : null)
    await page.goto(site + link(id, year) + '&tool=dossier')
    const retry = page.locator('[data-dossier-state="error"] button,[data-dossier-state="partial"] button')
    await retry.waitFor({ timeout: 5000 })
    assert.ok(
      await page
        .locator('.fd')
        .innerText()
        .then((s) => s.length > 100),
    )
    fail = false
    await retry.click()
    await page.locator('[data-dossier-state="available"]').waitFor({ state: 'attached' })
    await page.locator('.fd[data-rich=true]').waitFor()
    assert.equal(await retry.count(), 0)
    assert.deepEqual(env.errors, [])
    console.log('dossier recovery', id, asset)
    await page.close()
  }
} finally {
  await browser.close()
}
