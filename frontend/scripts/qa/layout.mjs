import { launch, session, site, link, move, out } from './mirror.mjs'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
const widths = (process.env.QA_WIDTHS || '320,390,768,1024,1440').split(',').map(Number)
const dir = out + '/layout'
mkdirSync(dir, { recursive: true })
const browser = await launch(),
  runs = [],
  failed = []
try {
  for (const width of widths) {
    const env = await session(browser, { width, height: width === 1440 ? 900 : width < 700 ? 844 : 825, tiles: false })
    const { page } = env
    const snap = async (tag) => {
      await page.waitForTimeout(400)
      const result = await page.evaluate(() => {
        const issues = []
        const el = (s) => document.querySelector(s)
        const rect = (s) => el(s)?.getBoundingClientRect()
        const overlap = (a, b) => {
          const x = rect(a),
            y = rect(b)
          if (
            x &&
            y &&
            Math.min(x.right, y.right) > Math.max(x.left, y.left) + 1 &&
            Math.min(x.bottom, y.bottom) > Math.max(x.top, y.top) + 1
          )
            issues.push(a + ' intersects ' + b)
        }
        if (document.documentElement.scrollWidth > innerWidth) issues.push('body overflow')
        const stage = rect('.fa-map')
        const canvas = rect('.fa-map canvas')
        if (stage && canvas && (Math.abs(canvas.width - stage.width) > 1 || Math.abs(canvas.height - stage.height) > 1))
          issues.push('stale canvas')
        if (el('.in-world')) {
          for (const selector of ['.fa-panel', '.fa-key', '.fa-years', '.fa-sheet']) overlap('.fa-map', selector)
          if ((rect('.fa-country')?.width || 200) < 100) issues.push('country filter clipped')
          const yearLabels = [...document.querySelectorAll('.fa-bars span')].filter((s) => s.offsetWidth)
          for (const [i, node] of yearLabels.entries()) {
            const a = node.getBoundingClientRect()
            for (const other of yearLabels.slice(i + 1)) {
              const b = other.getBoundingClientRect()
              if (Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top))
                issues.push('year labels ' + node.textContent + ' ' + other.textContent)
            }
          }
        }
        if (el('.in-case')) {
          for (const a of ['.fa-offline', '.fa-banner', '.fa-cmp-pill', '.fa-rortho-status']) {
            if (a !== '.fa-banner') overlap(a, '.fa-banner')
            overlap(a, '.fa-legend')
          }
          overlap('.fa-rortho-status', '.fa-offline')
          overlap('.fa-rortho-status', '.fa-fx-note')
          overlap('.fa-fx-note', '.fa-banner')
          overlap('.fa-legend', '.fa-ctl')
          for (const a of ['.fa-credits', '.fa-rortho-credit']) overlap(a, '.fa-ctl')
          const labels = [...document.querySelectorAll('.fa-tl .ticks .tick')].filter((s) => s.offsetWidth)
          if (labels.some((s, i) => i && s.getBoundingClientRect().left < labels[i - 1].getBoundingClientRect().right))
            issues.push('clock labels')
        }
        for (const s of [
          '.fa-ctl',
          '.fa-banner',
          '.fa-legend',
          '.fa-sheet',
          '.fa-psheet',
          '.fa-panel',
          '.fa-key',
          '.fa-top',
          '.fa-right',
          '.fa-stage',
          '.fa-years',
        ]) {
          if (!el(s)) continue
          if (rect(s).left < -1 || rect(s).right > innerWidth + 1 || el(s).scrollWidth > el(s).clientWidth + 2)
            issues.push('overflow ' + s)
        }
        return { issues, view: [stage.width, stage.height] }
      })
      const record = { width, tag, ...result }
      console.log(record)
      runs.push(record)
      if (result.issues.length) failed.push(record)
      await page.screenshot({ path: dir + '/' + width + '-' + tag + '.jpg', quality: 85 })
    }
    await page.goto(site + '?lang=es')
    await page.locator('.fa-row').first().waitFor()
    await page.waitForTimeout(850)
    await snap('world')
    if (width < 700) await page.locator('.fa-sheet-h').click()
    await move(page, '?pick=effis-14935&lang=es')
    await page.locator('.fa-selected h2').waitFor()
    await page.waitForFunction(() => !window.__atlas.map.isMoving())
    await snap('pick')
    for (const [id, year, locale] of [
      ['21391187', 2025, 'es'],
      ['pt-081', undefined, 'pt'],
      ['effis-14935', undefined, 'en'],
    ]) {
      await move(page, link(id, year, locale) + '&fx=1')
      await page.waitForSelector('.fa-banner[data-record="' + id + '"]')
      await page.waitForTimeout(800)
      await snap(id)
    }
    assert.deepEqual(env.errors, [])
    await page.context().close()
  }
} finally {
  await browser.close()
  writeFileSync(dir + '/layout.json', JSON.stringify(runs, null, 2))
}
assert.deepEqual(failed, [])
