import assert from 'node:assert/strict'
// Playwright 1.49 routes worker requests separately from page requests.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1'
const { launch, session, site, link } = await import('./mirror.mjs')
const browser = await launch()
try {
  const env = await session(browser, { serviceWorkers: 'allow' })
  const { page, requests, errors } = env
  const url = site + link('effis-14935') + '&tool=dossier'
  await page.goto(url)
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 5000 })
  await page.locator('[data-dossier-state=available]').waitFor({ state: 'attached' })
  // Repeat under an active controller. Wait until each CacheStorage write is complete.
  await page.reload()
  await page.locator('[data-dossier-state=available]').waitFor({ state: 'attached' })
  await page.waitForFunction(async () => {
    const keys = await caches.keys()
    const name = keys.find((x) => x.startsWith('fireline-atlas-app-'))
    if (!name) return false
    const rows = await (await caches.open(name)).keys()
    return (
      rows.some((r) => r.url.includes('dossier/records.bin?__fireline_range=')) &&
      rows.some((r) => r.url.includes('tiles.bin?__fireline_range='))
    )
  })
  const before = await page.locator('.fa-case-title b').innerText()
  assert.match(before, /Losse/)
  const network = requests.length
  env.fault = () => ({ abort: true })
  await page.reload()
  await page.locator('[data-dossier-state=available]').waitFor({ state: 'attached' })
  await page.locator('.fd[data-rich=true]').waitFor()
  assert.equal(await page.locator('.fa-case-title b').innerText(), before)
  await page.waitForFunction(() => window.__atlas.status.terrain === 'ok')
  assert.ok(requests.length > network)
  assert.deepEqual(errors, [])
  console.log('Cold → controlled → offline reload OK', before, requests.length - network)
} finally {
  await browser.close()
}
