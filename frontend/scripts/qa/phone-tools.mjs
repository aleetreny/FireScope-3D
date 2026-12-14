// Reproduce a wheel and a finger movement, without mutating scrollTop. The
// overlay used to cover the controls, leaving their buttons in the tab order.
import { strict as assert } from 'node:assert'
import { launch, session, site, link, out } from './mirror.mjs'
const browser = await launch()
try {
  for (const [width,id] of [[390,'effis-18764'],[320,'pt-044'],[390,'gofer-2020-glass']]) {
    const {page, errors} = await session(browser,{width,tiles:true})
    page.setDefaultTimeout(10000)
    const two = page.locator('.fa-ctl button').filter({hasText:/^2D$/})
    const panel = page.locator('.fa-psheet > .scroll')
    const onTop = async () => {
      await page.waitForFunction(() => {
        const stage=document.querySelector('.fa-stage').getBoundingClientRect()
        const sheet=document.querySelector('.fa-psheet').getBoundingClientRect()
        return stage.bottom<=sheet.top+1 && sheet.bottom<=innerHeight+1
      },null,{timeout:3000})
      assert.ok(await two.evaluate(el=>{
        const b=el.getBoundingClientRect()
        return b.width>0 && el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
      }))
    }
    try {
      await page.goto(site+link(id)+'&tool=twin3d')
      await page.locator('[data-survey=instrument]').waitFor()
      await onTop()
      await two.tap()
      await page.waitForFunction(()=>window.__atlas.map.getPitch()<1)
      const b = await panel.boundingBox()
      const x = Math.floor(width*.67), y = Math.floor(b.y+b.height*.72)
      await page.mouse.move(x,y)
      await page.mouse.wheel(0,130)
      await page.waitForFunction(()=>document.querySelector('.fa-psheet > .scroll').scrollTop>35)
      await page.mouse.wheel(0,-600)
      await page.waitForFunction(()=>document.querySelector('.fa-psheet > .scroll').scrollTop===0)
      const cdp=await page.context().newCDPSession(page)
      const send=(type,dy)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y:y-dy}]})
      await send('touchStart',0)
      for(let delta=10;delta<120;delta+=10)await send('touchMove',delta)
      await send('touchEnd')
      await page.waitForFunction(()=>document.querySelector('.fa-psheet > .scroll').scrollTop>30)
      await cdp.detach()
      const expand=page.locator('.fa-psheet-h [aria-expanded]')
      await expand.tap()
      await page.locator('.fa-psheet.expanded').waitFor()
      await onTop()
      await expand.tap()
      await page.locator('.fa-psheet:not(.expanded)').waitFor()
      await onTop()
      if(id==='effis-18764'){
        await page.locator('.fs-views button').last().tap()
        const option=page.locator('.cv-pick option[value="s2-2018"]').first()
        await option.waitFor({state:'attached'})
        assert.match(await option.textContent(),/30.*2018/)
        await onTop()
      }
      await page.screenshot({path:out+'/'+id+'-touch.png'})
      assert.deepEqual(errors,[])
      console.log('wheel, touch, 2D and sheet bounds verified',id,width)
    } finally {await page.close()}
  }
} finally {await browser.close()}
