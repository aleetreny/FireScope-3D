import {strict as assert} from 'node:assert'
import {readFileSync,writeFileSync} from 'node:fs'
import {launch, session, out, site, link} from './mirror.mjs'
import {geodesic,area} from '../../src/modules/survey/geometry.ts'
const browser=await launch(), results=[]
const cases=process.env.SURVEY_CASES?.split(',')??['pt-081','effis-216098','ourense','gofer-2020-zogg','21391187']
const widths=process.env.SURVEY_WIDTHS?.split(',').map(Number)??[1440,390]
try {
for(const width of widths)for(const [i,id] of cases.entries()){
 const locale=['es','pt','en'][i%3]
 const {page,errors,requests}=await session(browser,{width,tiles:true})
 try{
  const phone=width<600
  await page.goto(site+link(id,id==='21391187'?2025:undefined,locale)+'&tool=twin3d'+(id==='effis-216098'?'':'&step=3'))
  const tool=page.locator('[data-vertices]')
  const select=tool.locator('select[data-survey]')
  await select.waitFor()
  await page.waitForFunction(()=>window.__atlas?.map?.getSource('first-sector')&&!window.__atlas.map.isMoving())
  await page.waitForTimeout(550)
  const cutoff=new URL(page.url()).searchParams.get('step')
  const box=await page.locator('.maplibregl-canvas').boundingBox()
  const draw=async (points)=>{
    for(const [u,v] of points) {
      const x=box.x+box.width*u,y=box.y+box.height*v
      await (phone?page.touchscreen.tap(x,y):page.mouse.click(x,y))
    }
  }
  const finish=()=>tool.locator('.fa-vx-actions button.primary').click()
  const clear=async()=>{
   const b=tool.getByRole('button',{name:/^(Borrar|Clear|Limpar)$/})
   if(await b.count())await b.click()
  }
  for(const mode of ['profile','length','area','point','zone','sectors','dates','near','surface','sight']){
   if(!await select.locator('option[value="'+mode+'"]').count()){assert.equal(mode,'dates');continue}
   await select.selectOption(mode)
   if(mode==='dates'&&await tool.locator('select').count()===1)throw Error('no second date '+page.url())
   await clear()
   await tool.locator('.ft-main').click()
   const path=['point','near','sight'].includes(mode)?[[.5,.46]]:['profile','length'].includes(mode)?[[.41,.41],[.58,.5]]:[[.38,.40],[.54,.4],[.52,.56]]
   await draw(path)
   if(mode==='profile'){
    await tool.locator('.ft-chart').waitFor()
    const count=()=>tool.getAttribute('data-vertices')
    assert.equal(await count(),'2')
    await tool.locator('.fa-vx-actions button').first().click()
    assert.equal(await count(),'1')
    await tool.locator('.fa-vx-actions button').nth(1).click()
    assert.equal(await count(),'2')
   }
   await finish()
   if(mode==='sectors'){
    await draw([[.57,.42],[.72,.44],[.61,.61]])
    await finish()
    // Reopening A must restore A's history, not B's last edit.
    await tool.locator('.ft-main').click()
    await tool.locator('.fa-vx-actions button').first().click()
    assert.equal(await tool.getAttribute('data-vertices'),'2')
    await tool.locator('.fa-vx-actions button').nth(1).click()
    assert.equal(await tool.getAttribute('data-vertices'),'3')
    await finish()
   }
   await tool.locator('.fs-save').waitFor()
   const title=id+' '+mode
   await tool.locator('.fs-save input').fill(title)
   const wait=page.waitForEvent('download')
   await tool.locator('.fs-save button').last().click()
   const m=JSON.parse(readFileSync(await (await wait).path(),'utf8'))
   const {result:r}=m
   assert.equal(m.name,title);assert.equal(m.mode,mode);assert.equal(m.points.length,path.length)
   assert.equal(r.caseId,id)
   assert.equal(new URL(page.url()).searchParams.get('step'),cutoff,'Map interaction changed the clock')
   if(['profile','length'].includes(mode))assert.ok(Math.abs(r.line.plan-geodesic(...m.points))<.001)
   if(mode==='area')assert.ok(r.horizontal>0&&Math.abs(r.horizontal-area(m.points))<.001)
   if(mode==='point')assert.ok(r.info.height!==null)
   if(mode==='near')assert.equal(r.nearby.length,4)
   if(mode==='sight')assert.ok(r.visibility?.rays===180)
   if(mode==='sectors')assert.equal(r.zones.length,2)
   if(mode==='dates')assert.ok(r.dates.every(s=>s?.time)&&r.zones[0]?.comparison)
   if(mode==='zone'||mode==='surface')assert.ok(r.zones[0].samples>0)
   if(mode==='profile'||mode==='sectors'){
    await tool.locator('.fs-save button').first().click()
    await tool.getByRole('button',{name:title,exact:true}).waitFor()
    assert.equal(await tool.locator('.fs-save input').inputValue(),title)
    await page.screenshot({path:out+'/'+id+'-'+width+'-'+mode+'.png'})
   }
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   assert.deepEqual(errors,[])
   results.push({width,id,mode,m})
   console.log(width,id,mode, r.dem?.provider)
  }
  assert.ok(!requests.some(r=>r.path?.includes('v2/dossier/records.bin')))
 }catch(e){
  await page.screenshot({path:out+'/failure.png'})
  console.log(page.url(),errors,(await page.locator('.ft').innerText({timeout:500}).catch(()=>'' )).slice(0,800))
  throw e
 }finally{await page.close()}
}
}finally{
 writeFileSync(out+'/survey.json',JSON.stringify(results))
 await browser.close()
}
