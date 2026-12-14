// Validate what a visitor can see and reach in the shipped client, including
// when the same query is reopened or the working language changes.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { launch, session, site, out, link } from './mirror.mjs'
import { archiveNote } from '../../src/atlas/archiveNotes.ts'

const raw = 'ICNF layer ardida_2014. SGIF 12345. Simplified source perimeter. Small components and holes may be omitted.'
assert.equal(archiveNote(raw, 'en'), raw)
assert.equal(archiveNote(raw, 'pt'), 'Camada do ICNF ardida_2014. SGIF 12345. Contorno simplificado. Podem faltar zonas pequenas e lacunas.')
assert.equal(archiveNote('Mapped boundary length 1,721 m.', 'es'), 'Longitud del perímetro · 1 721 m.')
assert.equal(archiveNote('Natura 2000 overlap 110.5%.', 'pt'), 'Área em Natura 2000 · 110,5%.')
assert.equal(archiveNote('SGIF ABC-72. External note 1.04.', 'es'), 'SGIF ABC-72. External note 1.04.')

const browser = await launch()
const runs = []
const selectors = [
  '.section-h > span',
  '.layer > span:nth-child(3)',
  '.fa-shelf button > span',
  '.fa-cover-name',
  '.fa-case-access .btn-sm',
  '.ev-jump button',
  '.fa-ptabs button',
  '.fa-tool-bar button',
  '.ev-heading b',
  '.kv dt',
  '.kv dd',
  '.fa-rortho-meta',
]
const examples = [
  [320, 'es', 'effis-14935', 'Datos de EFFIS'],
  [390, 'pt', 'pt-081', 'Ocupação do solo'],
  [768, 'es', 'ourense', 'Relieve'],
  [1280, 'pt', '21391187', 'Incerteza da data', 2025],
  [1366, 'en', 'gofer-2020-zogg', 'Overview'],
  [360, 'es', '1999_AK-AIC-B251_MINTO', 'Solo ubicación'],
  [1100, 'es', 'effis-281119', 'Calor dentro del perímetro final'],
  [1240, 'pt', 'pt-icnf-ardida_2014-48357', 'Só se conhece o ano'],
]
const target = (page, query) => page.locator(query).first()
const params = (page) => new URL(page.url()).searchParams
async function measure(page) {
  await page.evaluate(() => document.fonts.ready)
  const issues = await page.evaluate((selectors) => {
    const visible = (el) => el.getClientRects().length && el.clientWidth > 0
    const failures = []
    if (document.documentElement.scrollWidth > innerWidth + 1) failures.push('horizontal page scroll')
    for (const item of document.querySelectorAll(selectors.join(','))) {
      if (!visible(item)) continue
      const delta = item.scrollWidth - item.clientWidth
      if (delta > 2 && !['auto', 'scroll'].includes(getComputedStyle(item).overflowX)) {
        failures.push([item.className, item.textContent.slice(0, 54), delta])
      }
    }
    return failures
  }, selectors)
  assert.deepEqual(issues, [], page.url() + ' ' + JSON.stringify(issues))
}
try {
  for (const [width, lang, id, sample, year] of examples) {
    const mobile = width < 600
    const { page, errors } = await session(browser, { width, height: mobile ? 800 : 880, tiles: true })
    const path = link(id, year, lang)
    await page.goto(site + path)
    await page.locator('.fa-banner').waitFor()
    if (mobile) await target(page, '.fa-details,.fa-ptabs button:nth-child(3)').tap()
    const panel = target(page, '.fa-psheet,.fa-right')
    await panel.locator('.ev-summary').waitFor()
    // The collapsed basemap note can also mention terrain ("relieve").
    // Require the visible layer itself, not the hidden explanatory paragraph.
    const scope = sample === 'Relieve' ? panel.locator('label.layer') : panel
    await scope.getByText(sample, { exact: false }).first().waitFor()
    const summary = panel.locator('.ev-summary')
    assert.equal(await summary.getAttribute('lang'), lang)
    assert.ok(
      await summary.evaluate(
        (e) => !!(e.compareDocumentPosition(document.querySelector('.fa-shelf')) & Node.DOCUMENT_POSITION_FOLLOWING),
      ),
    )
    assert.equal(await panel.locator('.fa-shelf button[data-id]').count(), id === 'ourense' ? 6 : 5)
    assert.equal(await panel.locator('.fa-shelf [data-dates]').count(), /^(1999_|pt-icnf-)/.test(id) ? 0 : 1, id)
    assert.equal(await page.locator('[data-id=vision],[data-id=lab],.fa-mobile-video,.fa-feature').count(), 0)
    assert.equal(await panel.locator('.fa-layer-help').count() >= 2, true)
    if (id === 'pt-icnf-ardida_2014-48357') {
      const note = await page.locator('.fa-single-src').innerText()
      assert.match(note, /Camada do ICNF/)
      assert.match(note, /Contorno simplificado/)
      assert.doesNotMatch(note, /Small components/)
    }
    await measure(page)
    await page.screenshot({ path: out + '/clarity-' + width + '.jpg', quality: 86 })
    await panel.locator('.fa-case-access button').first().click()
    assert.ok(
      await panel
        .locator('.fa-base button')
        .first()
        .evaluate((e) => e === document.activeElement),
    )
    if (id === 'effis-14935') {
      await panel.getByText('Superficies artificiales', { exact: false }).first().waitFor()
      assert.match(await panel.innerText(), /79%/)
    }
    const input = panel.locator('.fa-shelf [data-id="dossier"]')
    await input.focus()
    await page.keyboard.press('Enter')
    await panel.locator('.fd-header').waitFor()
    assert.equal(params(page).get('tool'), 'dossier')
    assert.ok(await panel.locator('.fa-tool-bar .back').evaluate((e) => e === document.activeElement))
    await page.keyboard.press('Escape')
    await input.waitFor()
    assert.ok(await input.evaluate((e) => e === document.activeElement))
    assert.equal(params(page).has('tool'), false)
    if (!mobile) {
      const tabs = panel.locator('.tabs [role=tab]')
      await tabs.first().focus()
      await page.keyboard.press('End')
      await panel.locator('.fa-p').first().waitFor()
      assert.equal(params(page).get('tab'), 'about')
      assert.equal(await tabs.last().getAttribute('aria-selected'), 'true')
      await page.keyboard.press('ArrowRight')
      await summary.waitFor()
      assert.equal(params(page).has('tab'), false)
    } else {
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
    }
    // The map and clock write to history between React renders. Links must
    // capture what was on the screen at the instant Methods was opened.
    if (id === 'ourense') {
      await page.getByRole('slider', { name: 'Tiempo de reproducción' }).press('Home')
      await page.waitForFunction(() => new URLSearchParams(location.search).get('step') === '1')
    }
    const from = new URL(page.url())
    await page.locator('.fa-top a[href*="methods"]').click()
    await page.locator('.reading dd').first().waitFor()
    assert.equal(await page.locator('.reading dt').count(), 5)
    assert.match(await page.locator('.reading dd').nth(3).innerText(),/CSV/)
    assert.equal(await page.locator('.mh').getAttribute('lang'), lang)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    const at = new URL(await page.locator('.mh .back').evaluate((e) => e.href))
    assert.equal(at.origin, from.origin)
    assert.equal(at.pathname, from.pathname)
    for (const [key, v] of from.searchParams) assert.equal(at.searchParams.get(key), v, key)
    await page.locator('.mh .back').click()
    await page.locator('.fa-banner').waitFor()
    assert.equal(params(page).get('case'), id)
    assert.equal(params(page).get('lang'), lang)
    assert.deepEqual(errors, [])
    runs.push({ width, lang, id, sample, year })
    console.log('ok', width, lang, id)
    await page.context().close()
  }
} finally {
  writeFileSync(out + '/clarity.json', JSON.stringify(runs, null, 2))
  await browser.close()
}
