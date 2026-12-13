// Synthetic transport, real client incl. WebGL. "warm" reuses the URL + range
// set via the interceptor. Playwright routing would disable the HTTP cache.
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { launch, session, site, link, out, pin } from './mirror.mjs'
const cases = [['effis-14935'], ['21391187', 2025], ['au-v4-20253'], ['pt-081']]
const results = [],
  browser = await launch()
function watch() {
  const frames = []
  const state = (window.measure = { frames })
  let last = 0
  function frame(t) {
    if (last > 0 && t > last) frames.push(t - last)
    last = t
    const m = window.__atlas?.map
    const now = Math.round(performance.now())
    if (m && !document.querySelector('.fa-opening') && document.querySelector('.fa-banner')) {
      state.useful ??= now
      if (!state.geometry && m.getPitch() > 10 && m.getLayer('case-scar')) {
        const features = m.queryRenderedFeatures({ layers: ['case-scar', 'case-front', 'case-iso'] })
        const mask =
          m.getLayer('case-mask') &&
          m.getLayoutProperty('case-mask', 'visibility') !== 'none' &&
          m.getSource('case-mask') &&
          m.isSourceLoaded('case-mask')
        if (features.length || mask) state.geometry = now
      }
      if (
        state.geometry &&
        !m.isMoving() &&
        window.__atlas.status.terrain === 'ok' &&
        m.isSourceLoaded('dem') &&
        window.__atlas.status.imagery === 'ok' &&
        !document.querySelector('.fa-rortho-status:is([data-status=loading],[data-status=refining])')
      ) {
        state.stable ??= now
        if (now - state.stable >= 300) state.detail = state.stable
      } else state.stable = undefined
    }
    if (!state.detail) requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
const q = (a, f) => a.sort((a, b) => a - b)[Math.ceil(a.length * f) - 1]
try {
  for (let i = 0; i < +(process.env.QA_RUNS || 5); i++)
    for (const [id, year] of cases) {
      const env = await session(browser, { tiles: true, latency: 40 })
      const { page } = env
      await page.addInitScript(watch)
      for (const warm of [false, true]) {
        env.warm = warm
        env.requests.length = 0
        await page.goto(site + link(id, year), { waitUntil: 'domcontentloaded' })
        try {
          await page.waitForFunction(() => window.measure?.detail)
        } catch (e) {
          console.log(
            await page.evaluate(() => ({
              ...window.measure,
              frames: undefined,
              body: document.body.innerText.slice(0, 200),
              state: window.__atlas?.status,
            })),
            env.requests.filter((r) => r.status >= 400).slice(0, 5),
            env.errors,
          )
          throw e
        }
        const { frames, useful, geometry, detail, heap } = await page.evaluate(() => ({
          ...window.measure,
          heap: performance.memory.usedJSHeapSize,
        }))
        const req = env.requests.filter((r) => r.status && !r.hit)
        const row = {
          id,
          i,
          warm,
          useful,
          geometry,
          detail,
          heap,
          frame95: q(frames, 0.95),
          requests: req.length,
          bytes: req.reduce((n, r) => n + r.bytes, 0),
          calls: env.requests.length,
        }
        assert.deepEqual(env.errors, [])
        if (!i && !warm) await page.screenshot({ path: out + '/' + id + '.jpg', quality: 90 })
        console.log(i, id, warm ? 'warm' : 'cold', useful, geometry, detail, req.length)
        results.push(row)
        writeFileSync(out + '/perf.json', JSON.stringify({ pin, chrome: browser.version(), results }, null, 2))
      }
      await page.close()
    }
  const summary = {}
  for (const warm of [false, true]) {
    const rows = results.filter((r) => r.warm === warm)
    summary[warm ? 'warm' : 'cold'] = Object.fromEntries(
      ['useful', 'geometry', 'detail', 'heap', 'frame95', 'requests', 'bytes', 'calls'].map((k) => [
        k,
        [0.5, 0.95].map((f) =>
          Math.round(
            q(
              rows.map((r) => r[k]),
              f,
            ),
          ),
        ),
      ]),
    )
  }
  writeFileSync(out + '/percentiles.json', JSON.stringify(summary, null, 2))
  console.log(summary)
} finally {
  await browser.close()
}
