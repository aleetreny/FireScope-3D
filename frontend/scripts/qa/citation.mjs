import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {launch,session,site,out,link} from './mirror.mjs'
const software=JSON.parse(readFileSync(new URL('../../../reproducibility/software.json',import.meta.url)))
const browser=await launch()
try{
 for(const [width,query,target,expected] of [
  [320,'?lang=es','.fa-top',/Fireline Atlas/],
  [320,link('effis-216098'),'.fa-banner',/Camacha/],
  [390,link('pt-081',null,'pt')+'&step=3','.fa-banner',/pt-081/],
  [768,link('ourense',null,'en')+'&tool=twoClocks&cutoff=2025-08-26T22:30:00Z','.tc-v2 select[title*="EMSR837"]',/EMSR837_AOI01_DEL_MONIT07_v1/],
  [1440,link('pt-029')+'&tool=twin3d&cv=swipe','.cv-pick',/S2B_29SND_20170808_0_L2A/],
  [1440,link('pt-081')+'&tool=twin3d&step=3','select[data-survey]',/Fireline survey v1/],
  [1440,'?incident=pinhao-2019-03-01&lang=pt&nointro','.right .tabs button',/Pinhão/],
  [320,'?tool=vision&lang=es','.fa-vision',/vision/],
  [390,'?tool=lab&lang=en','.pl-selects select',/Brier/],
 ]){
 const {page,errors}=await session(browser,{width,tiles:true})
 page.setDefaultTimeout(13000)
 try{
  await page.goto(site+query)
  if(query.includes('incident=')){
   await page.waitForFunction(()=>window.__store?.getState().loaded && !window.__store.getState().loadMsg,null,{timeout:40000})
   await page.locator('.tabs button').nth(3).click()
  }else await page.locator(target).first().waitFor()
  if(query.includes('pt-029')){
   await page.getByText('Comparar fotos de antes y después').first().click()
   await page.locator('.cv').getByText(/15.307|15 307|15307/).first().waitFor()
  }
  if(target==='select[data-survey]'){
   await page.waitForFunction(()=>window.__atlas?.map?.getSource('first-sector')&&!window.__atlas.map.isMoving())
   await page.locator(target).selectOption('point')
   await page.locator('[data-vertices] .ft-main').click()
   await page.locator('.maplibregl-canvas').first().click()
   await page.locator('.fa-vx-actions button.primary').click()
   await page.locator('.fs-result').waitFor()
  }
  if(query.includes('tool=lab'))await page.locator(target).nth(1).selectOption('cnn')
  await page.evaluate(()=>document.fonts.ready)
  if(!query.includes('incident='))assert.ok(await page.locator('.fa-top').evaluate(el=>el.scrollWidth<=innerWidth+1),query+' header overflow')
  const cite=page.locator('[data-cite]').first()
  await cite.click()
  const d=page.locator('.fl-cite'), text=d.locator('textarea')
  const apa=await text.inputValue()
  assert.match(apa,expected)
  assert.ok(apa.includes(software.doi || 'releases/tag/v'+software.version))
  assert.ok(apa.includes('aff568257dcc9856'))
  if(query.includes('pt-029')){
   assert.match(apa,/15307 \/ 35535/)
   await page.context().grantPermissions(['clipboard-read','clipboard-write'])
   await d.getByText('Copiar cita').click()
   await d.getByText('Cita copiada').waitFor()
   assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),apa)
  }
  if(target==='select[data-survey]'){
   assert.doesNotMatch(apa,/EPSG:4326/)
   await d.getByRole('checkbox').first().uncheck()
   assert.doesNotMatch(await text.inputValue(),/pt-081|Fireline survey/)
   await d.getByRole('checkbox').first().check()
   await d.getByRole('checkbox').nth(1).check()
   assert.match(await text.inputValue(),/EPSG:4326/)
  }
  await page.screenshot({path:out+'/cite-'+width+'-'+(new URL(page.url()).searchParams.get('case')||'home')+'.png'})
  for(const style of ['APA','Harvard','BibTeX','RIS']){
   await d.getByRole('button',{name:style,exact:true}).click()
   assert.ok(await d.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
   const content=await text.inputValue()
   if(software.doi){
    assert.ok(content.includes('https://doi.org/'+software.doi))
    assert.ok(!software.concept || !content.includes(software.concept))
    assert.equal(await d.locator('footer a').first().getAttribute('href'),'https://doi.org/'+software.doi)
    if(style==='BibTeX') assert.ok(content.includes('doi = {'+software.doi+'}'))
    if(style==='RIS') assert.ok(content.includes('DO  - '+software.doi))
   }
   assert.match(style==='BibTeX'?content.replaceAll('\\_','_'):content,expected)
   if(query.includes('pt-029')){
    const save=page.waitForEvent('download')
    await d.getByText('Descargar').click()
    const download=await save
    const path=out+'/'+download.suggestedFilename()
    await download.saveAs(path)
    assert.equal(readFileSync(path,'utf8').replaceAll('\r',''),content)
   }
  }
  await page.keyboard.press('Escape')
  await d.waitFor({state:'detached'})
  assert.ok(await cite.evaluate(el=>document.activeElement===el))
  if(query.includes('tool=lab')){
   const url=apa.split('\n').find(x=>x.startsWith(software.site))
   await page.goto(site+new URL(url).search)
   assert.equal(await page.locator(target).nth(1).inputValue(),'cnn')
  }
  assert.deepEqual(errors,[])
  console.log('OK',width,query)
 }catch(e){
  console.error('FAIL',query,e.message.slice(0,470))
  await page.screenshot({path:out+'/error-'+width+'.png'})
  process.exitCode=1
 }finally{await page.context().close()}
 }
}finally{await browser.close()}
