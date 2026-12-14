// Reproduce a wheel and a finger movement, without mutating scrollTop. The
// overlay used to cover the controls, leaving their buttons in the tab order.
import { strict as assert } from 'node:assert'
import { launch, session, site, link, out } from './mirror.mjs'
const browser = await launch()
try {
  // Check the real hit target at the position seen before the photographs
  // arrive. Looking up the button again after the tiles load hid this bug.
  for(const width of [1440,390]){
    const env=await session(browser,{width,tiles:true})
    const {page,errors}=env
    env.fault=host=>['tiles.maps.eox.at','cartografia.dgterritorio.gov.pt','www.ign.es'].includes(host)?{ms:1800}:null
    try{
      await page.goto(site+link('pt-010'))
      if(width===390)await page.locator('.fa-ptabs button').filter({hasText:'Capas'}).tap()
      const dates=page.locator('.fa-shelf [data-dates]')
      await dates.waitFor()
      await dates.scrollIntoViewIfNeeded()
      const b=await dates.boundingBox()
      assert.equal(await page.locator('.fa-ref-note').count(),0)
      await page.locator('.fa-ref-note').waitFor()
      const [x,y]=[b.x+b.width/2,b.y+b.height/2]
      if(width===390)await page.touchscreen.tap(x,y)
      else await page.mouse.click(x,y)
      assert.equal(await page.locator('.fs-views button').last().getAttribute('aria-pressed'),'true')
      await page.locator('.cv-pick').first().waitFor()
      await page.locator('.fa-tool-bar .back').click()
      await page.waitForFunction(()=>document.activeElement?.hasAttribute('data-dates'))
      assert.deepEqual(errors,[])
      console.log('stable first click and focus after late imagery',width)
    }finally{await page.close()}
  }
  for(const width of [320,390]){
    const {page,errors}=await session(browser,{width,tiles:true})
    try{
      await page.goto(site+link('gofer-2020-bobcat',undefined,'en')+'&step=29')
      await page.getByRole('tab',{name:'Key events',exact:true}).tap()
      const last=await page.locator('.fa-psheet .ev').last().boundingBox()
      const shelf=await page.locator('.fa-psheet .fa-shelf-h').boundingBox()
      assert.ok(last.y+last.height<=shelf.y,'last event must clear the tools')
      assert.equal(await page.locator('.fa-step-choice span').first().textContent(),'Hour 29 / 433')
      assert.ok(await page.locator('.fa-step-choice').evaluate(el=>el.scrollWidth<=el.clientWidth))
      await page.screenshot({path:out+'/events-'+width+'.png'})
      assert.deepEqual(errors,[])
    }finally{await page.close()}
  }
  {
    const {page,errors}=await session(browser,{width:390,tiles:true})
    try{
      await page.goto(site+link('effis-245115'))
      await page.getByRole('button',{name:'Créditos del mapa'}).tap()
      await page.locator('.fa-credits-pop .fa-active-photo').waitFor()
      assert.match(await page.locator('.fa-credits-pop').innerText(),/jun–oct 2023.*DROTe.*[\s\S]*Mosaico inferior.*EOX/)
      await page.screenshot({path:out+'/madeira-credits.png'})
      assert.deepEqual(errors,[])
    }finally{await page.close()}
  }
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
