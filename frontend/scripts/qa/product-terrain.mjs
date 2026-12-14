import { launch,session,link,site,out } from './mirror.mjs'
import { strict as assert } from 'node:assert'
import {writeFileSync} from 'node:fs'
const browser=await launch()
const results=[]
try{
 for(const [id,width] of [['effis-216098',1440],['effis-216098',390],['pt-081',1440],['effis-14935',390]]) {
  const {page,errors}=await session(browser,{width,tiles:true})
  if(process.env.SURVEY_LIVE==='1')await page.route(/https:\/\/(tiles\.mapterhorn\.com|s3\.amazonaws\.com)\//,r=>r.continue())
  await page.goto(site+link(id)+'&tool=twin3d')
  const source=page.locator('.ft-block small').filter({hasText:/malla del caso/})
  await source.waitFor({state:'attached',timeout:20000})
  const text=await source.innerText()
  if(id==='pt-081')assert.match(text,/AWS Terrain/)
  else assert.match(text,/Mapterhorn|AWS Terrain/)
  const layers=page.locator('.ft-layer').filter({hasText:/Elevación|Pendiente|Orientación|Bandas de cota|Sombra de la malla/})
  assert.equal(await layers.count(),5)
  for(let i=0;i<5;i++){
   const row=layers.nth(i).locator('input[type=checkbox]')
   await row.check()
   const key='twin-'+['height','slope','aspect','contours','shade'][i]
   await page.waitForFunction(k=>window.__atlas.map.getLayer(k),key)
   await row.uncheck()
   await page.waitForFunction(k=>!window.__atlas.map.getLayer(k),key)
  }
  await page.screenshot({path:out+'/'+id+'-'+width+'.png'})
  results.push({id,width,text,errors})
  assert.deepEqual(errors,[])
  console.log(results.at(-1))
  await page.close()
 }
}finally{
 writeFileSync(out+'/terrain.json',JSON.stringify(results,null,2))
 await browser.close()
}
