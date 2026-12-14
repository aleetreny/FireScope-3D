// Select a measurement on the map, find it under the right record, download and recalculate.
// Check the WGS84 solution against an independent great-circle approximation (flattening <0.6%).
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {launch,session,site,link,out} from './mirror.mjs'

const rad=Math.PI/180
function distance([[a,b],[c,d]]){
  const x=Math.sin((d-b)*rad/2)**2+Math.cos(b*rad)*Math.cos(d*rad)*Math.sin((c-a)*rad/2)**2
  return 12742017.6*Math.asin(Math.sqrt(x))
}
const browser=await launch()
const records=['pt-081','effis-216098','ourense','gofer-2020-zogg','21391187','es-effis-871758','au-v4-74948','1999_AK-AIC-B251_MINTO','larouco-2025-08','pinhao-2019-03-01']
try{
 for(const [i,id] of records.entries()){
  const width=i%2?390:1440
  const {page,errors}=await session(browser,{width,tiles:true})
  page.setDefaultTimeout(15000)
  try{
   const button=name=>page.getByRole('button',{name,exact:true})
   const download=async target=>{
    const file=page.waitForEvent('download')
    await target.click()
    return JSON.parse(readFileSync(await (await file).path(),'utf8'))
   }
   await page.goto(site+link(id,id==='21391187'?2025:undefined)+'&tool=twin3d')
   await page.locator('[data-survey]').selectOption('length')
   await page.waitForFunction(()=>window.__atlas?.map.getSource('first-sector')&&!window.__atlas.map.isMoving())
   await page.locator('.fs-save,.ft-main').first().waitFor()
   await page.locator('.ft-main').click()
   const box=await page.locator('.maplibregl-canvas').first().boundingBox()
   for(const x of [.42,.54]){
    const device=width<600?page.touchscreen:page.mouse
    const a=box.x+box.width*x,b=box.y+box.height*.38
    if(width<600)await device.tap(a,b)
    else await device.click(a,b)
   }
   await page.locator('.fa-vx-actions button.primary').click()
   await page.locator('.fs-save input').fill('Tramo '+id)
   const file=await download(button('Descargar · JSON'))
   assert.equal(file.result.caseId,id)
   const expected=distance(file.points)
   assert.ok(expected>0 && Math.abs(file.result.line.plan/expected-1)<.006,id)
   await button('Guardar aquí').click()
   await page.locator('.fa-tool-bar select').first().selectOption('dossier')
   const questions=page.locator('.fd-questions details')
   await questions.nth(5).waitFor()
   for(let j=0;j<5;j++){
    const row=questions.nth(j)
    await row.locator('summary').click()
    assert.ok((await row.innerText()).length>30)
   }
   await questions.nth(5).locator('summary').click()
   const saved=await download(questions.nth(5).locator('button').last())
   assert.deepEqual(saved.result,file.result)
   await button('Recalcular en el mapa').click()
   const restored=await download(button('Descargar · JSON'))
   assert.deepEqual(restored.result.line,file.result.line)
   assert.deepEqual(errors,[])
   writeFileSync(out+'/'+id+'.json',JSON.stringify({expected,file,saved,restored}))
   console.log('trace',id,width,file.result.line.plan,expected)
  }finally{await page.close()}
 }
}finally{await browser.close()}
