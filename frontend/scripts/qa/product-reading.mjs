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
  {
    await fit('.fa-by-time:visible')
    await picker.selectOption('4')
    await page.waitForURL(/step=4(&|$)/)
    assert.deepEqual(await orders(),[1,2,3,8,4])
    await picker.selectOption('3')
    await page.waitForURL(/step=8(&|$)/)
    assert.deepEqual(await orders(),[1,2,3,8])
  }
  await page.goto(site+link('pt-047',undefined,'en'))
  await picker.selectOption('cut')
  await fit('.fa-time-dialog[open]')
  await page.locator('.fa-time-dialog[open] input').fill('2018-08-05T12:00')
  await click('Go to date')
  await page.waitForURL(/time=2018-08-05T12%3A00/)
  assert.ok((await page.locator('.fa-banner').innerText()).includes('3'))
  await page.reload()
  await picker.waitFor()
  assert.equal(await picker.inputValue(),'2')
  await page.screenshot({path:out+'/noon-'+width+'.png'})
  if(width===390 || width===1440){
    if(width===1440){
      for(const [id,sensor] of [['pt-018','USGS Landsat 8'],['pt-081','Copernicus Sentinel-2']]){
        await page.goto(site+link(id)+'&tab=evidence')
        const scenes=page.locator('.fa-scene-card')
        await scenes.nth(1).waitFor()
        assert.equal(await scenes.count(),2)
        for(const row of await scenes.all())assert.ok((await row.innerText()).includes(sensor))
        // Each row carries the original source. A fixed subtitle used to contradict Landsat.
        assert.equal(await page.getByText('(Sentinel-2 L2A)',{exact:true}).count(),0)
      }
    }
    await page.goto(site+link('pt-002'))
    if(width===390)await page.locator('.fa-details, .fa-ptabs button:nth-child(3)').first().click()
    const layers=page.locator('label.layer')
    assert.match(await layers.filter({hasText:'Cambio dNBR'}).getAttribute('title'),/Landsat 8/)
    assert.match(await layers.filter({hasText:'Antes ·'}).first().getAttribute('title'),/Landsat 8/)
    await page.locator('.fa-shelf button[data-dates]').click()
    await click('Comparar fotos de antes y después')
    await page.locator('.cv-support').waitFor()
    assert.match(await page.locator('.cv-support').innerText(),/48\.759 \/ 48\.791.*512/)
    assert.match(await page.locator('.fa-tool-bar select').first().locator('option:checked').innerText(),/Comparar fechas/)
    const facts=await page.locator('.cv-facts').innerText()
    assert.match(facts,/Landsat 8/)
    assert.doesNotMatch(facts,/Sentinel/)
    assert.equal(await page.locator('.fa-legend:visible').count(),0)
    const compass=await page.locator('.fa-compass').boundingBox()
    const tag=await page.locator('.cv-tag[data-side=a]').boundingBox()
    assert.ok(compass && tag && tag.y >= compass.y + compass.height + 4, 'the first date must clear the compass at '+width)
    const landsat=await save('Descargar la comparación · CSV')
    assert.match(landsat,/48759,48791,0\.999344.*QA_PIXEL & 191 = 0.*NIR > 0 AND SWIR > 0.*512.*4326.*LC08_L2SP_203032_20150619_02_T1.*LC08_L2SP_203032_20150806_02_T1/)
    assert.match(landsat,/"\[-7\.988733,39\.916379,-7\.909478,39\.97714\]"/)
    assert.match(landsat,/atlas\/lab\/pt-002\/dnbr\.png.*atlas\/euro-atlas\/cases\/pt-002\.json/)
    await page.screenshot({path:out+'/landsat-'+width+'.png'})
    if(width===390){
      await click('Compartir esta vista')
      await page.locator('.fa-copy-status').waitFor()
      await fit('.fa-copy-status')
      assert.ok(await page.locator('.fa-copy-status').evaluate(e=>{
        const r=e.getBoundingClientRect()
        return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
      }),'visible receipt')
    }
    await page.goto(site+link('effis-216098'))
    await page.waitForFunction(()=>{
      const m=window.__atlas?.map
      return m?.getLayer('case-fire') && !m.isMoving() && m.queryRenderedFeatures({layers:['case-fire']}).length>0
    })
    const target=await page.evaluate(()=>{
      const m=window.__atlas.map
      const {lon,lat}=m.queryRenderedFeatures({layers:['case-fire']})[0].properties
      const q=m.project([lon,lat]), b=m.getCanvas().getBoundingClientRect()
      return [q.x+b.x,q.y+b.y]
    })
    await page.mouse.click(...target)
    await page.locator('.fg-reading').waitFor()
    assert.match(await page.locator('.fg-reading').innerText(),/NOAA-20.*9[,.]83 MW/)
    await fit('.fg-reading')
    await page.screenshot({path:out+'/pixel-'+width+'.png'})
    await page.locator('.fg-reading button').click()
    assert.equal(await page.locator('.fg-reading').count(),0)
    const date=site+link('21391187',2025,'en')+'&render=measured&time=2025-08-23T'
    await page.goto(date+'02:00:00Z')
    await page.locator('.fa-banner').getByText(/no new map/).waitFor()
    assert.doesNotMatch(await page.locator('.fa-banner').innerText(),/FIRMS 3/)
    await page.goto(date+'06:40:39.669421Z')
    await page.locator('.fa-banner').getByText(/no new map.*FIRMS 3/).waitFor()
    await page.screenshot({path:out+'/gap-'+width+'.png'})
    await page.reload()
    await page.locator('.fa-banner').getByText(/no new map.*FIRMS 3/).waitFor()
  }
  assert.deepEqual(errors,[])
  console.log('reading', width, 'OK')
  await page.close()
 }
}finally{await browser.close()}
