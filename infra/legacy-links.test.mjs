import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const legacy = 'https://aleetreny.github.io/fireline-atlas/'
const current = 'https://fireline-atlas.pages.dev/'
const html = await readFile(new URL('./legacy-links/index.html', import.meta.url), 'utf8')
const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const [from, to, saved] of [
    ['', ''],
    ['index.html?lang=es&case=pt-029&time=2017-08-09T23%3A00Z', '?lang=es&case=pt-029&time=2017-08-09T23%3A00Z'],
    ['?incident=pinhao&lang=pt#notes', '?incident=pinhao&lang=pt#notes'],
    ['methods.html?lang=en&case=ourense#lab', 'methods?lang=en&case=ourense#lab'],
    ['?lang=es&case=pt-010', '?lang=es&case=pt-010', true],
  ]) {
    const page = await browser.newPage()
    const requests = []
    await page.route('**/*', route => {
      const url = route.request().url()
      requests.push(url)
      return route.fulfill({ contentType: 'text/html', body: url.startsWith(legacy) ? html : 'Atlas' })
    })
    await page.addInitScript(saved => {
      if (location.hostname !== 'aleetreny.github.io') return
      localStorage.setItem('other-project','private')
      if (saved) localStorage.setItem('fireline.field.v1','private note')
    }, saved)
    await page.goto(legacy + from, {waitUntil:'commit'})
    if (saved) {
      const download = page.waitForEvent('download')
      await page.locator('[download]').click()
      assert.deepEqual(JSON.parse(await readFile(await (await download).path(),'utf8')), {'fireline.field.v1':'private note'})
      assert.equal(page.url(), legacy + from)
      await page.locator('#open').click()
    }
    await page.waitForURL(current + to)
    assert.equal(page.url(), current + to)
    assert.deepEqual(requests, [legacy + from.split('#')[0], current + to.split('#')[0]])
    await page.close()
    console.log('OK', from || '/')
  }
} finally {
  await browser.close()
}
