import {strict as assert} from 'node:assert'
import {readFileSync,writeFileSync} from 'node:fs'
import {launch, session, out, site, link} from './mirror.mjs'
import {decodeProject} from '../../src/modules/proTools/project.ts'
const browser=await launch()
const secret='TRAZADO PRIVADO 2629'
const recorded=[]
let page
const clean=async(width)=>{
 const q=await session(browser,{width,tiles:true})
 q.page.on('request',r=>recorded.push(decodeURIComponent(r.url())+' '+(r.postData()||'')))
 return q
}
try{
for(const width of [1440,390]){
 const primary=await clean(width)
 page=primary.page
 const select=(tool)=>page.locator('.fa-tool-bar select').first().selectOption(tool)
 const click=name=>page.getByRole('button',{name,exact:true}).click()
 const read=async name=>{
  const pending=page.waitForEvent('download')
  await click(name)
  return readFileSync(await (await pending).path(),'utf8')
 }
 await page.goto(site+link('pt-081')+'&step=3&tool=twin3d')
 await page.locator('.fs-views').waitFor()
 await page.waitForFunction(()=>!window.__atlas.map.isMoving())
 await click('Trazar línea')
 const map=await page.locator('.maplibregl-canvas').boundingBox()
 for(const fraction of [.39,.56])await page.mouse.click(map.x+map.width*fraction,map.y+map.height*.4)
 await click('Terminar')
 await page.locator('.fs-save input').fill(secret)
 const drawn=JSON.parse(await read('Descargar · JSON'))
 await click('Guardar aquí')
 assert.match(await page.locator('.fs-save [role=status]').innerText(),/2629/)
 const afterSave=JSON.parse(await read('Descargar · JSON'))
 assert.equal(afterSave.name,secret,'Saving must retain the measurement name in the download')
 assert.deepEqual(afterSave.result,drawn.result)
 await select('dossier')
 await page.locator('.fd[data-rich="true"]').waitFor()
 assert.equal(await page.locator('.fd-questions details').count(),6)
 for(let j=0;j<5;j++){
  const item=page.locator('.fd-questions details').nth(j)
  await item.locator('summary').click()
  await item.locator('button').first().click()
  assert.ok(await page.locator('details[data-section][open]').count())
 }
 await page.locator('.fd-questions summary').last().click()
 const copy=page.waitForEvent('download')
 await page.locator('.fd-questions button').last().click()
 assert.deepEqual(JSON.parse(readFileSync(await (await copy).path(),'utf8')),afterSave)
 await click('Recalcular en el mapa')
 assert.deepEqual(JSON.parse(await read('Descargar · JSON')).result,drawn.result)
 await click('Comparar fechas')
 await page.waitForFunction(()=>['cv-a-selection','cv-b-selection'].every((key,i)=>{
  const map=i?document.querySelector('.cv-second')?.cvMap:window.__atlas.map
  return map?.getSource(key)
 }))
 await page.locator('.cv-range input').fill('32')
 await page.waitForURL(/cvx=32/)
 await select('proTools')
 await page.locator('.ft textarea').fill(secret)
 await click('Centro')
 await click('Guardar')
 await page.getByPlaceholder('Nombre de colección').fill('Carpeta 2629')
 await click('Crear')
 await click('+ Este caso')
 await page.locator('.ft-file').setInputFiles({name:'privado.geojson',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({type:'Polygon',coordinates:[[[-7.6,40.3],[-7.5,40.3],[-7.55,40.35],[-7.6,40.3]]]}))})
 await page.locator('.fp-project > summary').click()
 await page.locator('.fp-project details summary').click()
 const title=page.locator('.fp-project input[type=text]')
 await title.fill(secret)
 await click('Guardar otra copia')
 await title.fill(secret)
 await click('Guardar otra copia')
 await page.locator('.fp-project [role=status]').filter({hasText:'Elige otro'}).waitFor()
 await page.locator('.fp-project').getByRole('button',{name:secret,exact:true}).click()
 await click('Cancelar')
 const raw=await read('Descargar proyecto privado')
 const project=await decodeProject(raw)
 assert.equal(project.notes[0].body,secret)
 assert.equal(project.measurements.length,1)
 assert.deepEqual(project.selection.points,drawn.points)
 assert.equal(project.collections[0],'Carpeta 2629')
 assert.equal(project.view.step,2)
 assert.equal(project.view.dateView?.cvx,'32')
 assert.equal(project.file.areas.length,1)
 assert.ok(!new URL(page.url()).searchParams.has('cv'))
 assert.deepEqual(primary.errors,[])
 await page.close()
 const next=await clean(width)
 page=next.page
 await page.goto(site+link('pt-081')+'&tool=proTools')
 await page.locator('.fp-project > summary').click()
 await page.waitForFunction(()=>!window.__atlas.map.isMoving())
 const send=raw=>page.locator('.fp-project input[type=file]').setInputFiles({name:'case.fireline.json',mimeType:'application/json',buffer:Buffer.from(raw)})
 await send(raw.slice(0,-40))
 await page.locator('.fp-project [role=status]').filter({hasText:/dañado/}).waitFor()
 assert.equal(await page.locator('.ft-note').count(),0)
 await send(raw)
 await click('Restaurar y combinar')
 await page.getByText(secret,{exact:true}).waitFor()
 assert.ok(!(await page.url()).includes('2629'))
 assert.equal(new URL(page.url()).searchParams.get('step'),'3')
 const reopened=await decodeProject(await read('Descargar proyecto privado'))
 for(const key of ['measurements','notes','collections','file','selection'])assert.deepEqual(reopened[key],project[key])
 for(const key of ['layers','time','basis','step','dateView'])assert.deepEqual(reopened.view[key],project.view[key])
 for(const [k,v] of Object.entries(project.view.camera))assert.ok(Math.abs(reopened.view.camera[k]-v)<.00001,k+' '+v+' vs '+reopened.view.camera[k])
 await page.screenshot({path:out+'/restored-'+width+'.png'})
 await select('twin3d')
 await click('Comparar fechas')
 await page.waitForURL(/cvx=32/)
 assert.equal(await page.locator('.cv-range input').inputValue(),'32')
 assert.deepEqual(next.errors,[])
 await page.close()
 console.log('Reopened in a clean profile',width,project.view.camera)
}
assert.ok(!recorded.some(s=>s.includes('2629')||s.includes('privado.geojson')))
writeFileSync(out+'/project-test.json',JSON.stringify({requests:recorded.length,privateStrings:0}))
} catch(e){
 if(page&&!page.isClosed()){
   console.log(page.url(),(await page.locator('body').innerText()).slice(0,300))
   await page.screenshot({path:out+'/failure.png'})
 }
 throw e
} finally {await browser.close()}
