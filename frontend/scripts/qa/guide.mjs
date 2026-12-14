import assert from 'node:assert/strict'
import { launch, session, site, out, link } from './mirror.mjs'

const browser = await launch()
try {
  for (const [lang, width] of [['es', 320], ['pt', 390], ['en', 768], ['es', 1440]]) {
    const { page, errors } = await session(browser, { width, tiles: true })
    await page.goto(site + link('pt-081', undefined, lang) + '&step=3')
    await page.locator('.fa-banner').waitFor()
    const button = page.locator('.fa-top a[href*="methods"]')
    assert.ok((await button.innerText()).trim())
    assert.ok(await page.locator('.fa-top').evaluate(el=>el.scrollWidth<=innerWidth))
    await button.click()
    await page.waitForSelector('.guide')
    assert.equal(await page.locator('.guide').getAttribute('lang'), lang)
    assert.equal(await page.locator('.guide nav a').count(), 8)
    const questions = page.locator('.guide summary')
    assert.ok(await questions.count() >= 27)
    await questions.first().focus()
    await page.keyboard.press('Enter')
    await page.locator('.guide details[open] ol').waitFor()
    await page.evaluate(()=>document.fonts.ready)
    await page.screenshot({ path: out + '/guide-' + width + '.png' })
    assert.ok(await page.evaluate(()=> {
      for(const item of document.querySelectorAll('.guide details')) item.open=true
      return document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('.guide details')].every(el=>el.querySelector('p')?.innerText && el.querySelectorAll('li').length >= 1) &&
        [...document.querySelectorAll('.guide a')].every(a=>a.hash ? document.getElementById(a.hash.slice(1)) : new URL(a.href).searchParams.get('lang') === document.querySelector('.guide').lang)
    }))
    const examples = await page.locator('.guide details a').evaluateAll(links=>links.map(a=>a.href))
    await page.locator('.mh a[href="#methods"]').click()
    await page.locator('.toc a[href="#lab"]').click()
    assert.equal(new URL(page.url()).hash, '#lab')
    await page.locator('.mh .back').click()
    await page.locator('.fa-banner').waitFor()
    assert.equal(new URL(page.url()).searchParams.get('step'),'3')
    if (width === 1440) {
      const targets = ['.fa-search input','.fa-banner','.fa-banner','.fa-banner','.tc-v2','.fd',
        '[data-survey="instrument"]','.cv-pick','.an-v2','.ev-scale','.ft-nav','.fa-banner','.fa-vision','.prediction-lab']
      assert.equal(examples.length, targets.length)
      for (const [i, href] of examples.entries()) {
        console.log(href, targets[i])
        await page.goto(href)
        await page.locator(targets[i]).first().waitFor({ timeout: 15000 })
      }
    }
    assert.deepEqual(errors, [])
    await page.close()
    console.log(lang, width, 'PASS')
  }
} finally { await browser.close() }
