// Open every tool from an actual record. Exercise changing language without
// losing the record or tool and returning to the same keyboard target.
import { launch, session, link, site, out } from './mirror.mjs'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

const browser = await launch()
const checks = []
try {
  for (const [width, id, year] of [
    [320, 'effis-14935'],
    [390, '21391187', 2025],
    [768, 'pt-081'],
    [1440, 'ourense'],
  ]) {
    const { page, errors } = await session(browser, { width, height: 840, tiles: true })
    await page.goto(site + link(id, year, 'es'))
    await page.locator('.fa-banner').waitFor()
    if (width < 600) await page.locator('.fa-details,.fa-ptabs button:nth-child(3)').first().click()
    const shelf = page.locator('.fa-shelf')
    await shelf.waitFor()
    const ids = await shelf.locator('button[data-id]').evaluateAll((list) => list.map((el) => el.dataset.id))
    assert.equal(new Set(ids).size, 8)
    for (const tool of ids) {
      const from = shelf.locator('[data-id="' + tool + '"]')
      await from.click()
      const body = page.locator('.fa-tool-body[data-tool="' + tool + '"]')
      await body.locator('> :not([role=status]):visible').first().waitFor({ timeout: 15000 })
      for (const lang of ['es', 'pt', 'en']) {
        const bar = page.locator('.fa-tool-bar')
        await bar.locator('select').last().selectOption(lang)
        await page.locator('.fa-tool-bar[lang=' + lang + ']').waitFor()
        await page.evaluate(() => document.fonts.ready)
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const params = new URL(page.url()).searchParams
        assert.equal(params.get('case'), id)
        assert.equal(params.get('tool'), tool)
        assert.equal(params.get('lang'), lang)
        if (tool === 'proTools' && id === 'effis-14935') {
          assert.equal(await body.locator('.ft-block h3 small:visible').first().innerText(), '2018-02-26')
        }
        if (tool === 'twoClocks') {
          const context = body.locator('[data-coverage]')
          await context.waitFor()
          assert.equal(await context.getAttribute('data-coverage'), id === 'ourense' ? 'linked' : 'catalogue')
          if (id === 'effis-14935')
            await body
              .getByRole('button', { name: { es: 'Ir al primer mapa', en: 'Go to first map', pt: 'Ir ao primeiro mapa' }[lang] })
              .waitFor()
        }
        const result = await body.evaluate((el) => {
          const check = [
            el,
            el.closest('.scroll'),
            document.querySelector('.fa-tool-bar'),
            document.documentElement,
            ...el.querySelectorAll('button,summary,h2,h3,h4'),
          ]
          return check
            .filter(
              (n) =>
                n &&
                n.clientWidth > 0 &&
                n.scrollWidth > n.clientWidth + 2 &&
                !['auto', 'scroll'].includes(getComputedStyle(n).overflowX),
            )
            .map((n) => [n.className, n.textContent.trim().slice(0, 38), n.scrollWidth - n.clientWidth])
        })
        checks.push({ width, id, tool, lang, overflow: result })
        if (result.length) console.log('overflow', width, tool, lang, JSON.stringify(result).slice(0, 320))
        if (lang === 'es') await page.screenshot({ path: out + '/tool-' + width + '-' + tool + '.jpg', quality: 80 })
      }
      await page.locator('.fa-tool-bar .back').click()
      await from.waitFor()
      await page.waitForFunction((id) => document.activeElement?.getAttribute('data-id') === id, tool, { timeout: 4000 })
    }
    assert.deepEqual(errors, [])
    console.log('ok', width, id)
    await page.context().close()
  }
  assert.equal(checks.length, 96)
  assert.equal(checks.filter((c) => c.overflow.length).length, 0)
} finally {
  writeFileSync(out + '/tool-language.json', JSON.stringify(checks, null, 2))
  await browser.close()
}
