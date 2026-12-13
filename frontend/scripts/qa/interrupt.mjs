// Events settle out of order. A resource belongs to its request, never just to the canvas.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { launch, session, site, link, move, out } from './mirror.mjs'

const cases = [
  ['au-v4-20253', 'corrections/', 'outline'],
  ['21391187', 'atlas/days/', 'days'],
  ['21391187', 'atlas/shapes/', 'outline'],
  ['effis-14935', 'atlas/effis-profiles/350.json', 'profile'],
  ['effis-281119', 'atlas/effis-scenes/281119/', 'scene'],
  ['pt-081', 'atlas/lab/pt-081/analysis', 'analysis'],
  ['gofer-2020-zogg', '/thermal.json.gz', 'thermal'],
]
const results = []
const browser = await launch()
try {
  for (const [id, pattern, key] of cases) {
    for (const action of ['late', 'failure']) {
      const env = await session(browser, { tiles: true })
      const { page } = env
      const row = { id, key, action, errors: env.errors }
      try {
        let held = 0
        const failure = [{ status: 404 }, { status: 429 }, { truncate: true }, { abort: true }, { status: 503 }][
          cases.findIndex((c) => c[0] === id && c[1] === pattern) % 5
        ]
        env.fault = (path) => {
          if (id === '21391187' && path.startsWith('atlas/globfire-lookup/')) return { status: 503 }
          if (path.includes(pattern)) {
            held++
            return action === 'late' ? { ms: 1400, ...failure } : failure
          }
        }
        await page.goto(site + link(id, id === '21391187' ? 2025 : undefined), { waitUntil: 'domcontentloaded' })
        const end = Date.now() + 6000
        while (!held && Date.now() < end) await page.waitForTimeout(20)
        assert.ok(held, pattern + ' never requested')
        await page.waitForFunction(() => window.__atlas?.map)
        if (action === 'late') {
          await move(page, link('effis-19922'))
          await page.locator('.ev-summary').waitFor()
          await page.waitForTimeout(1700)
          const result = await page.evaluate(() => ({
            same: window.originalMap === window.__atlas.map,
            title: document.querySelector('.fa-case-title')?.innerText,
            load: document.querySelector('[data-load-issue],.fa-case-error,.fa-opening')?.innerText,
            visible: window.__atlas.map.queryRenderedFeatures({ layers: ['case-scar', 'case-front'] }).length,
            query: location.search,
          }))
          row.state = result
          assert.ok(result.same && result.visible && result.query.includes('effis-19922') && !result.load)
        } else {
          const notice = page.locator('[data-load-issue~="' + key + '"]')
          await notice.waitFor()
          row.before = await notice.innerText()
          await page.evaluate(() => {
            window.originalMap = window.__atlas.map
          })
          env.fault = (p) => (id === '21391187' && p.startsWith('atlas/globfire-lookup/') ? { status: 503 } : null)
          await notice.getByRole('button').click()
          await notice.waitFor({ state: 'detached' })
          await page.locator('.ev-summary').waitFor()
          await page.waitForTimeout(500)
          assert.equal(await page.locator('[data-load-issue],.fa-case-error').count(), 0)
          assert.ok(await page.evaluate(() => window.originalMap === window.__atlas.map))
          assert.ok(env.requests.some((r) => r.path.includes(pattern) && r.status === 200 && !r.hit))
          row.after = await page.locator('.ev-summary').innerText()
        }
        assert.deepEqual(env.errors, [])
      } catch (error) {
        row.error = error.message.slice(0, 240)
        row.dom = (await page.locator('body').innerText()).slice(0, 560)
      }
      results.push(row)
      console.log(id, key, action, row.error || 'OK')
      writeFileSync(out + '/interrupt.json', JSON.stringify(results, null, 2))
      await page.close()
    }
  }
} finally {
  await browser.close()
}
assert.equal(results.filter((r) => r.error).length, 0)
