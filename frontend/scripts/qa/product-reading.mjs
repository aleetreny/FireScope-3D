// Repeat the two independently reproducible readings from the first-visit exercise.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {launch,session,site,link,out} from './mirror.mjs'
const browser=await launch()
try{
 for(const width of [390,1366,320,768,1440]){
  const {page,errors}=await session(browser,{width,tiles:true})
  page.setDefaultTimeout(11000)
  const click=(name)=>page.getByRole('button',{name,exact:true}).click()
  const save=async name=>{
    const pending=page.waitForEvent('download')
    await click(name)
    const result=await pending
    const body=readFileSync(await result.path(),'utf8')
    writeFileSync(out+'/'+width+'-'+result.suggestedFilename(),body)
    return body
  }
  const fit=async node=>assert.ok(await page.locator(node).evaluate(e=>{
    const b=e.getBoundingClientRect()
    return b.width>10&&b.x>=0&&b.right<=innerWidth+1&&document.documentElement.scrollWidth<=innerWidth+1
  }),width+' '+node)
  await page.goto(site+link('pt-081')+'&tool=proTools')
  await click('Exportar')
  const pair=page.locator('summary').filter({hasText:'Comparación incluida'})
  await pair.click()
  await fit('details[open] summary:has-text("Comparación incluida")')
  assert.match(await pair.evaluate(e=>e.parentElement.textContent),/27\.126 \/ 39\.411.*68,83/)
  const csv=await save('Descargar la comparación · CSV')
  assert.match(csv,/"2022-08-02","2022-08-27",27126,39411,0\.68828499\d+,0\.5351,0\.2544,0\.8247,"SCL 4,5"/)
  const series=await save('CSV')
  assert.equal(series.trim().split('\n').length,41)
  assert.equal(series.split('27126,39411').length,2)
  await page.goto(site+link('pt-081')+'&tool=proTools&step=3')
  await click('Exportar')
  assert.equal(await pair.count(),0)
  const early=await save('CSV')
  assert.equal(early.trim().split('\n').length,4)
  assert.ok(!early.includes('pair_median_dnbr'))
  await page.goto(site+link('ourense',undefined,'en')+'&tool=twoClocks&clock=delivery&time=2025-08-26T22:30:00Z')
  await page.locator('.tc-scope').waitFor()
  assert.match(await page.locator('.tc-scope').innerText(),/37,840\.5 ha/)
  assert.match(await page.locator('.tc-v2').innerText(),/55,248\.48/)
  await page.screenshot({path:out+'/scope-'+width+'.png'})
  await page.locator('.fa-tool-bar select').first().selectOption('proTools')
  await click('Export')
  const orders=async()=> (await save('CSV')).trim().split('\n').slice(1).map(row=>{
    assert.match(row,/,"delivery",/)
    return +row.split(',')[1]
  })
  assert.deepEqual(await orders(),[1,2,3,8])
  const picker=page.locator('.fa-by-time:visible')
  if(await picker.count()){
    await fit('.fa-by-time:visible')
    await picker.selectOption('4')
    await page.waitForURL(/step=4(&|$)/)
    assert.deepEqual(await orders(),[1,2,3,8,4])
    await picker.selectOption('3')
    await page.waitForURL(/step=8(&|$)/)
    assert.deepEqual(await orders(),[1,2,3,8])
  }else assert.ok(width<768)
  assert.deepEqual(errors,[])
  console.log('reading', width, 'OK')
  await page.close()
 }
}finally{await browser.close()}
