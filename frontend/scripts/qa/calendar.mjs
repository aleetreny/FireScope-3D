import assert from 'node:assert/strict'
import { launch, session, site, link } from './mirror.mjs'

// Fixed independently from the archived UTC dates and the raw peak in signals.
const checks = [
  ['pt', '12 de 14 dias', '4.847 MW', '1,51 ha'],
  ['es', '12 de 14 días', '4.847 MW', '1,51 ha'],
  ['en', '12 of 14 days', '4,847 MW', '1.51 ha'],
]
const browser = await launch()
try {
  for (const [lang, windowText, peak, ha] of checks) {
    const { page, errors } = await session(browser, { tiles: true })
    await page.goto(site + link('21391187', 2025, lang))
    await page.locator('.fa-tl-sub').waitFor()
    const title = await page.locator('.fa-tl-sub').innerText()
    console.log(lang, title)
    assert(title.includes(windowText))
    assert((await page.locator('.ev').allInnerTexts()).join(' ').includes(peak))
    await page.goto(site + link('effis-281119', undefined, lang))
    await page.locator('.fa-kpis .v').first().waitFor()
    assert.equal(await page.locator('.fa-kpis .v').first().innerText(), ha)
    assert.deepEqual(errors, [])
    await page.context().close()
  }
} finally {
  await browser.close()
}
