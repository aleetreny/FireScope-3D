// A DOM-visible speed can still be hidden under the map. Verify actual pointer
// targets, scrolling, keyboard control and menu state in both timeline shells.
import assert from 'node:assert/strict'
import { launch, session, site, out } from './mirror.mjs'

const browser = await launch()
try {
  for (const [url, width, height, count] of [
    ['case=pt-081', 1402, 900, 11],
    ['case=pt-081', 320, 645, 11],
    ['case=ourense', 1024, 455, 11],
    ['case=21391187&gy=2025', 390, 844, 11],
    ['case=gofer-2020-zogg', 1280, 760, 11],
    ['incident=larouco-2025-08&nointro', 1440, 900, 5],
    ['incident=pinhao-2019-03-01&nointro', 390, 844, 5],
  ]) {
    const {page, errors} = await session(browser, {width, height, tiles:true})
    await page.goto(site + '?lang=es&' + url)
    const button = page.locator('.speed:visible').first()
    await button.click({timeout:20000})
    const menu = page.locator('[role=menu]:visible')
    const rows = menu.getByRole('menuitemradio')
    assert.equal(await rows.count(), count, url)
    await page.screenshot({path: out + '/play-' + width + '.jpg'})
    for (let i=0; i<count; i++) {
      const row = rows.nth(i)
      await row.scrollIntoViewIfNeeded()
      const hit = await row.evaluate(b => {
        const r=b.getBoundingClientRect()
        return [.15,.5,.85].every(x => b.contains(document.elementFromPoint(r.left+r.width*x,r.top+r.height/2)))
      })
      assert.ok(hit, url+' '+width+' covered option '+i)
      const label = await row.evaluate(b=>b.firstChild.textContent.trim())
      if (width<600) await row.tap()
      else await row.click()
      assert.equal(await button.getAttribute('aria-expanded'), 'false')
      assert.equal((await button.textContent()).trim(), label)
      await button.click()
      assert.equal(await row.getAttribute('aria-checked'), 'true')
      assert.ok(await row.evaluate(b => b===document.activeElement))
    }
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowUp')
    assert.ok(await rows.last().evaluate(b => b===document.activeElement))
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.equal(await button.getAttribute('aria-expanded'), 'false')
    await page.keyboard.press('Space')
    await page.keyboard.press('End')
    await page.keyboard.press('Escape')
    assert.equal(await button.getAttribute('aria-expanded'), 'false')
    assert.ok(await button.evaluate(b => b===document.activeElement))
    await button.click()
    await page.setViewportSize({width, height:height-75})
    await page.waitForFunction(()=>{const r=document.querySelector('[role=menu]')?.getBoundingClientRect()
      return r && r.x>=0 && r.y>=0 && r.right<=innerWidth && r.bottom<=innerHeight})
    await page.mouse.click(2,2)
    assert.equal(await button.getAttribute('aria-expanded'), 'false')
    assert.deepEqual(errors,[])
    console.log(url,width,height,count,'OK')
    await page.context().close()
  }
} finally { await browser.close() }
