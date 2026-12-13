import { launch, session, site, link, move, out } from './mirror.mjs'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
const browser = await launch(),
  report = []
try {
  for (const width of [768, 1440, 390, 320]) {
    const { page, errors } = await session(browser, { width, tiles: true })
    await page.goto(site + link('pt-081', undefined, 'pt') + '&step=3')
    await page.locator('.fa-banner').waitFor()
    await page.waitForTimeout(550)
    const result = await page.evaluate(() => {
      const bounds = (selector) => document.querySelector(selector)?.getBoundingClientRect()
      const ev = bounds('.events'),
        b = bounds('.track .bubble')
      return {
        width: innerWidth,
        lang: document.documentElement.lang,
        exposed: [...document.querySelectorAll('.fa-mark.future')]
          .filter((n) => n.checkVisibility({ checkVisibilityCSS: true }))
          .map((n) => n.textContent),
        charts: document.querySelectorAll('.charts .chart').length,
        hidden: [...document.querySelectorAll('.charts .chart')].filter((n) => !n.offsetWidth).length,
        cutTitles: [...document.querySelectorAll('.ev-title')].filter(
          (n) => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1,
        ).length,
        collision: b.right > Math.min(innerWidth, ev?.left ?? innerWidth) + 1,
      }
    })
    if (width >= 700) {
      const next = page.getByRole('button', { name: 'Mapa seguinte', exact: true })
      const head = page.locator('.fa-banner')
      const before = await head.textContent()
      await next.focus()
      await page.keyboard.press('Enter')
      await page.waitForFunction((old) => document.querySelector('.fa-banner').textContent !== old, before)
      const event = page.locator('.events .ev').first()
      await event.focus()
      await page.keyboard.press('Space')
      await page.waitForFunction(() => document.querySelector('.events .ev.sel') === document.querySelector('.events .ev'))
      await move(page, '?lang=es')
      await page.locator('.fa-row').first().waitFor()
      await page.locator('.plate-toggle').focus()
      await page.keyboard.press('Space')
      result.table = await page.locator('.fa-list table tbody tr').count()
      if (result.table) {
        await page.locator('.fa-list table button').first().focus()
        await page.keyboard.press('Enter')
        await page.locator('.fa-selected h2, .fa-case-title b').first().waitFor()
      }
    } else {
      await page.locator('.fa-ptabs button').first().tap()
      await page.locator('.charts .chart').first().waitFor()
      await page.locator('.fa-third select').selectOption('rh')
      result.touch = await page.locator('.charts .chart').nth(2).locator('svg[role=img]').getAttribute('aria-label')
    }
    result.errors = errors
    report.push(result)
    console.log(result)
    await page.context().close()
  }
} finally {
  await browser.close()
  writeFileSync(out + '/interaction.json', JSON.stringify(report, null, 2))
}
for (const test of report) {
  assert.equal(test.lang, 'pt')
  assert.deepEqual(test.exposed, [])
  assert.deepEqual(test.errors, [])
  assert(!test.collision)
  assert.equal(test.hidden, 0)
  assert.equal(test.cutTitles, 0)
  if (test.width >= 700) {
    assert.equal(test.charts, 3)
    assert(test.table > 0)
  } else assert.equal(test.touch, 'Humidade')
}
