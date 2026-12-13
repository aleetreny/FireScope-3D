// Fixed scientific expectations were derived from the archived edition, never
// from the capability resolver under test. Keep these checks independent.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { launch, site, link, out, session, move } from './mirror.mjs'
const archive = 'au-v4-20253',
  days = '21391187',
  losse = 'effis-14935'
const cases = [
  [archive],
  [archive, 'corrections/'],
  [days],
  [days, 'atlas/globfire-lookup/'],
  [days, 'atlas/days/'],
  [days, 'atlas/shapes/'],
  [days, 'atlas/signals/'],
  [days, 'atlas/event-quality/'],
  [losse],
  [losse, 'atlas/effis-profiles/'],
  ['effis-281119'],
  ['effis-558947'],
  [days, 'pick'],
  [days, 'search'],
]
const reports = [],
  browser = await launch()
const snap = (page) =>
  page.evaluate(async () => {
    const m = window.__atlas.map
    const text = (selector) => document.querySelector(selector)?.innerText
    return {
      label: text('.fa-case-title'),
      brief: text('.ev-summary,.fa-selected,.fa-hit'),
      banner: text('.fa-banner'),
      notice: text('[data-load-issue]'),
      map: window.originalMap === m,
      geometry: (await m.getSource('case')?.getData())?.features?.length,
      features: [...new Set(m.queryRenderedFeatures({ layers: ['case-scar', 'case-front', 'sel-point'] }).map((f) => f.layer.id))],
    }
  })
try {
  for (const [id, fault = ''] of cases) {
    const env = await session(browser)
    const { page } = env
    const rec = { id, fault, errors: env.errors, blocked: [] }
    const pick = fault === 'pick',
      search = fault === 'search'
    const path = link(id, id === days ? 2025 : undefined)
    const block = !!fault && !pick && !search
    const partial = block && fault !== 'atlas/globfire-lookup/'
    env.fault = (p) => {
      if (block && (p.startsWith(fault) || (id === days && p.startsWith('atlas/globfire-lookup/')))) {
        rec.blocked.push(p)
        return { status: 503 }
      }
    }
    try {
      await page.goto(site + (search ? '?lang=es&gy=2025' : pick ? path.replace('case=', 'pick=') : path), {
        waitUntil: 'domcontentloaded',
      })
      if (search) {
        await page.locator('.fa-search input').fill('#21391187')
        await page.locator('.fa-hit').first().waitFor()
      } else await page.locator(pick ? '.fa-selected .fa-actions' : '.ev-summary').waitFor()
      await page.evaluate(() => {
        window.originalMap = window.__atlas.map
      })
      await page.waitForTimeout(460)
      rec.before = await snap(page)
      if (block)
        assert.ok(
          rec.blocked.some((p) => p.startsWith(fault)),
          'Fault never reached ' + fault,
        )
      if (pick || search) {
        assert.match(rec.before.brief, /12 (días MODIS|MODIS burn days)/i)
        if (search) await page.locator('.fa-hit').first().click()
        await page.locator('.fa-selected .fa-actions button').first().click()
        await page.locator('.ev-summary').waitFor()
      } else if (partial) {
        const { brief, banner, notice, geometry } = rec.before
        assert.ok(notice, 'Lost resource without a visible explanation')
        if (id === archive) {
          assert.equal(geometry, 0)
          assert.doesNotMatch(brief + banner, /Solo ubicación|sin perímetro|desconoce el contorno/)
          assert.match(notice, /perímetro/i)
        }
        if (id === days) {
          if (fault !== 'atlas/signals/') assert.match(brief, /4[.]228 detecciones/)
          if (['atlas/days/', 'atlas/shapes/'].includes(fault)) assert.doesNotMatch(brief + banner, /Un perímetro|Perímetro único/)
          if (fault === 'atlas/days/') assert.ok(geometry)
        }
        if (id === losse) assert.match(notice, /FIRMS/)
        env.fault = () => null
        await page.locator('[data-load-issue] button').first().click()
        await page.locator('[data-load-issue]').first().waitFor({ state: 'detached' })
        await page.locator('.ev-summary').waitFor()
      }
      const expected =
        id === days
          ? /12 días MODIS/
          : id === losse
            ? /4 detecciones FIRMS.*3 de confianza baja/s
            : id === archive
              ? /Un perímetro/
              : id === 'effis-281119'
                ? /sin detecciones en la ventana/
                : /Sin cobertura FIRMS completa/
      await page.waitForFunction((s) => new RegExp(s, 's').test(document.querySelector('.ev-summary')?.innerText), expected.source, {
        timeout: 2500,
      })
      rec.after = await snap(page)
      assert.ok(rec.after.map)
      if (id === archive) assert.ok(rec.after.geometry)
      if (id === days) assert.match(rec.after.brief, /1[.]767 con fecha.*4[.]228 detecciones/s)
      assert.deepEqual(env.errors, [])
      if (partial) {
        const other = id === losse ? archive : losse
        await move(page, link(other))
        await page.waitForFunction(
          (s) => document.querySelector('.ev-summary')?.innerText.includes(s),
          other === archive ? 'Un perímetro' : '4 detecciones',
        )
        assert.equal((await snap(page)).notice, undefined)
      }
    } catch (e) {
      rec.failure = e.message.slice(0, 320)
      rec.dom = (await page.locator('body').innerText()).slice(0, 620)
    }
    reports.push(rec)
    console.log(id, fault, rec.failure?.slice(0, 85) || 'OK')
    writeFileSync(out + '/recovery.json', JSON.stringify(reports, null, 2))
    await page.close()
  }
} finally {
  await browser.close()
}
assert.equal(reports.filter((x) => x.failure).length, 0)
