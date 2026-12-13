import { launch, session, site, link, move, out } from './mirror.mjs'
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js')
const browser = await launch(),
  reports = []
const filter = (process.env.QA_VIEWS || '').split(',').filter(Boolean)
const wants = (id) => !filter.length || filter.includes(id)
const { page, errors } = await session(browser, { tiles: false })
async function audit(id, path, wait, token, selector, options = {}) {
  if (!wants(id)) return
  if (path) await page.goto(site + path)
  await page.waitForSelector(wait, { timeout: 30000 })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(600)
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ path: axe })
  const result = await page.evaluate(
    async ({ id, token, selector, options }) => {
      const paint = () => getComputedStyle(document.querySelector(selector)).backgroundColor
      const r = document.documentElement
      const start = paint()
      r.style.setProperty(token, '#324860')
      await new Promise((f) => setTimeout(f, 80))
      const probe = paint()
      r.style.removeProperty(token)
      await new Promise((f) => setTimeout(f, 80))
      const restored = paint()
      const { incomplete, violations, passes } = await window.axe.run({
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        ...options,
      })
      return {
        id,
        start,
        probe,
        restored,
        lang: r.lang,
        passes: passes.length,
        manual: incomplete.map((x) => x.id),
        violations: violations.map((v) => ({
          rule: v.id,
          nodes: v.nodes.map((n) => [n.target.join(' '), n.html.slice(0, 180), n.failureSummary]),
        })),
      }
    },
    { id, token, selector, options },
  )
  reports.push(result)
  console.log(
    id,
    result.lang,
    result.passes,
    'checks',
    result.violations.map((x) => x.rule + ' ×' + x.nodes.length).join(', '),
    result.probe,
  )
  writeFileSync(out + '/access.json', JSON.stringify(reports, null, 1))
  await page.screenshot({ path: out + '/access-' + id + '.jpg', quality: 82 })
}
try {
  await audit('world', '?lang=es', '.fa-row', '--panel', '.fa-panel')
  await audit('pick', '?pick=effis-14935&lang=en', '.fa-selected h2', '--panel', '.fa-key')
  await audit('effis', link('effis-14935'), '.fa-banner', '--panel', '.fa-tool-bar')
  await audit('worldday', link('21391187', 2025, 'pt'), '.charts svg[role=img]', '--panel', '.fa-tool-bar')
  await audit('maps', link('pt-081'), '.charts svg[role=img]', '--panel', '.fa-tool-bar')
  await audit('hourly', link('gofer-2020-zogg', undefined, 'en'), '.charts svg[role=img]', '--panel', '.fa-tool-bar')
  for (const id of ['dossier', 'analyst', 'vision', 'proTools', 'lab', 'twin3d', 'compare', 'twoClocks']) {
    if (!wants(id)) continue
    if (id==='vision' || id==='lab') {
      await audit(id, '?lang=es&tool='+id, id==='vision'?'.fa-vision':'.pl-growth-audit','--panel','.fa-top')
      continue
    }
    const href = link('ourense') + '&tool=' + id
    if (await page.evaluate(() => !!window.__atlas?.map)) await move(page, href)
    else await page.goto(site + href)
    await audit(id, null, '.fa-tool-body[data-tool=' + id + '] > :not([role=status]):visible', '--panel', '.fa-tool-bar')
  }
  await audit('archive', '?lang=es&tool=twoClocks', '.tc-v2 [data-coverage=catalogue]', '--panel', '.fa-top')
  await audit('unlocated', link('1999_AZ-PHD-Y760_SHIRTTAIL'), '.fd-unlocated .fd[data-rich=true]', '--panel', '.fa-top')
  await audit('methods', 'methods.html', '.mh', '--bg', 'body')
  await audit('larouco', '?incident=larouco-2025-08&t=280000&nointro', '.topbar', '--panel', '.topbar')
  await audit('pinhao', '?incident=pinhao-2019-03-01&t=240&nointro', '.topbar', '--panel', '.topbar')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
for (const test of reports) {
  assert.equal(test.probe, 'rgb(50, 72, 96)', test.id)
  assert.notEqual(test.probe, test.start)
  assert.equal(test.restored, test.start)
  assert.deepEqual(test.violations, [], test.id)
  assert(!test.manual.includes('bypass'), test.id + ' has no landmark or heading')
  assert(!test.manual.includes('aria-prohibited-attr'), test.id + ' has an unsupported accessible name')
}
