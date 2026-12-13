// Navigation, layers, clock, guide and load messages follow the atlas language.
// Keep the original data labels intact.
// Run against a packaged client: ATLAS_DIST=<build> node scripts/qa/replay-language.mjs
import { launch, session, site, out } from './mirror.mjs'
import assert from 'node:assert/strict'

const ready = (page) =>
  page.waitForFunction(() => window.__store?.getState().loaded && !window.__store.getState().loadMsg, null, { timeout: 40000 })
const cases = [
  {
    id: 'larouco-2025-08',
    lang: 'en',
    back: 'Back to the atlas',
    kind: 'Wildfire rebuilt from satellite data',
    tab: 'Layers',
    gloss: ['EMS', 'FIRMS', 'dNBR'],
  },
  {
    id: 'larouco-2025-08',
    lang: 'es',
    back: 'Volver al atlas',
    kind: 'Incendio reconstruido con datos de satélite',
    tab: 'Capas',
    menu: 'Abrir la ficha en el atlas',
  },
  {
    id: 'pinhao-2019-03-01',
    lang: 'pt',
    back: 'Voltar ao atlas',
    kind: 'Fogo controlado filmado por um drone',
    tab: 'Camadas',
    gloss: ['RGB', 'KML'],
    menu: 'Abrir a ficha no atlas',
  },
]
async function verifyControls(page, lang) {
  await page.evaluate(() => document.fonts.ready)
  const failures = await page.evaluate(() => {
    const failures = []
    for (const el of document.querySelectorAll(
      '.topbar,.tabs,.sheet-tabs,.layer>span:nth-child(3),.chart-h>span,.kv dt,.metric .lab,.sheet-handle em',
    )) {
      if (el.clientWidth && (el.scrollWidth - el.clientWidth > 2 || el.scrollHeight - el.clientHeight > 2)) {
        failures.push([el.className, el.textContent.slice(0, 60), el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight])
      }
    }
    const ticks = [...document.querySelectorAll('.track .tick')].filter(
      (el) => el.clientWidth && getComputedStyle(el).visibility !== 'hidden',
    )
    for (let i = 1; i < ticks.length; i++) {
      if (ticks[i].getBoundingClientRect().left < ticks[i - 1].getBoundingClientRect().right)
        failures.push(['ticks', ticks[i - 1].textContent, ticks[i].textContent])
    }
    return failures
  })
  assert.deepEqual(failures, [], lang + ' ' + page.viewportSize().width + ' px ' + JSON.stringify(failures))
}
const browser = await launch()
try {
  for (const c of cases) {
    const keep = c.lang === 'en' ? '' : 'lang=' + c.lang
    for (const width of [1440, 390]) {
      const { page, errors } = await session(browser, { width })
      await page.goto(site + '?incident=' + c.id + '&nointro' + (keep ? '&' + keep : ''))
      await ready(page)
      assert.match(await page.title(), / · 3D replay · Fireline Atlas$/)
      await verifyControls(page, c.lang)
      if (width > 600) {
        const back = page.locator('.topbar .tb-back')
        assert.equal((await back.innerText()).replace('←', '').trim(), c.back)
        assert.equal(await back.getAttribute('href'), './' + (keep ? '?' + keep : ''))
        assert.equal(await back.getAttribute('lang'), c.lang === 'en' ? null : c.lang)
        const record = page.locator('.topbar .tb-incident')
        assert.equal(await record.getAttribute('href'), '?case=' + c.id + (keep ? '&' + keep : ''))
        assert.equal(await record.locator('small').innerText(), c.kind)
        assert.equal(await page.locator('.tabs button').first().innerText(), c.tab)
        const terrain = { en: 'Terrain (3D DEM)', es: 'Relieve 3D (DEM)', pt: 'Relevo 3D (DEM)' }[c.lang]
        await page.locator('.right .layer').getByText(terrain, { exact: true }).first().waitFor()
        await page
          .locator('.tl-ctrl [aria-label="' + { en: 'Play', es: 'Reproducir', pt: 'Reproduzir' }[c.lang] + '"]')
          .first()
          .click()
        await page.waitForFunction(() => window.__store.getState().playing)
        await page.locator('.tl-ctrl button').nth(1).click()
        if (keep) assert.equal(new URL(page.url()).searchParams.get('lang'), c.lang)
        for (const w of [1210, 1100, 1024, 930, 1440]) {
          await page.setViewportSize({ width: w, height: 820 })
          await page.waitForFunction((w) => document.documentElement.dataset.layout === (w < 1100 ? 'tablet' : 'desktop'), w)
          await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
          await verifyControls(page, c.lang)
        }
        // Simulated views say so before they are opened.
        assert.equal(await page.locator('.topbar .seg button').nth(2).locator('.sim-tag').innerText(), 'SIM')
        await page.locator('.tabs button').nth(3).click()
        const guide = page.locator('.right .guide')
        await guide.waitFor()
        assert.equal(
          await guide.locator('.section-h').first().innerText(),
          { en: 'How to use this replay', es: 'Cómo seguir la reproducción', pt: 'Como acompanhar a reprodução' }[c.lang],
        )
        for (const k of c.gloss ?? []) assert.ok(await guide.locator('dt', { hasText: k }).count(), k)
        if (c.lang !== 'en') assert.equal(await guide.locator('p[lang="' + c.lang + '"]').count(), 1)
        await page.screenshot({ path: out + '/replay-language-' + c.id + '-' + c.lang + '.png' })
      } else {
        assert.equal(await page.locator('.phone-bar .brand').getAttribute('href'), './' + (keep ? '?' + keep : ''))
        assert.match(await page.locator('.sheet-handle em').innerText(), new RegExp(c.kind))
        await page.getByRole('tab', { name: c.tab, exact: true }).click()
        await page.locator('.sheet-cards .layer').first().waitFor()
        await page.setViewportSize({ width: 320, height: 760 })
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        await verifyControls(page, c.lang)
        const credits = page.locator('.attribution button')
        assert.equal(await credits.innerText(), c.lang === 'en' ? 'Credits' : 'Créditos')
        await credits.click()
        await page.locator('#replay-credits').waitFor()
        assert.match(await page.locator('#replay-credits').innerText(), /DEM/)
        await credits.press('Escape')
        await page.locator('#replay-credits').waitFor({ state: 'hidden' })
        const clipped = await page.locator('.lbl-peak:visible,.lbl-event .txt:visible').evaluateAll((items) =>
          items.filter((item) => {
            const rect = item.getBoundingClientRect()
            return rect.left < 0 || rect.right > window.innerWidth
          }).map((item) => item.textContent),
        )
        assert.deepEqual(clipped, [])
        await page.screenshot({ path: out + '/layers-' + c.id + '-' + c.lang + '.png' })
        if (c.menu) {
          await page.locator('.pb-menu').click()
          await page.getByRole('menuitem', { name: c.menu }).click()
          await page.waitForURL(new RegExp('\\?case=' + c.id + '&' + keep + '$'))
          await page.locator('.fa-case-title').waitFor()
          assert.equal(await page.evaluate(() => document.documentElement.lang), c.lang)
        }
      }
      assert.deepEqual(errors, [])
      await page.close()
    }
  }
  // A failed load names the problem, offers a retry and the way back in the visitor's language.
  const env = await session(browser)
  env.fault = (path) => (path.endsWith('incidents/index.json') ? { status: 503 } : null)
  await env.page.goto(site + '?incident=larouco-2025-08&nointro&lang=es')
  const err = env.page.locator('.loading .err')
  await err.waitFor({ timeout: 30000 })
  assert.match(await err.innerText(), /No se pudo cargar este reproductor/)
  assert.equal(await err.locator('a').getAttribute('href'), './?lang=es')
  assert.equal(await err.getAttribute('lang'), 'es')
  await env.page.close()
  console.log('replay-language: all checks passed')
} finally {
  await browser.close()
}
