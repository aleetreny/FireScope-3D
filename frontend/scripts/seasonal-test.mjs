// Run after npm run build. By default use only the locally staged GIS and NOAA data.
// Set SEASONAL_LIVE=1 for the same checks against the Cloudflare deployment.
import {chromium} from 'playwright'
import {resolve,join} from 'node:path'
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'

const root=resolve(import.meta.dirname,'../..')
const cache=join(root,'data/cache')
const report=join(cache,'clima-ficha/qa')
mkdirSync(report,{recursive:true})
const dist=resolve(process.env.ATLAS_DIST ?? join(root,'frontend/dist'))
const live=process.env.SEASONAL_LIVE==='1'
const base=JSON.parse(readFileSync(dist+'/data-base.json')).base
const url=live?'https://fireline-atlas.pages.dev/':'https://site.invalid/'
const pin=JSON.parse(readFileSync(join(root,'frontend/src/modules/dossier/seasonal.json')))
const gateway=new URL('../'+pin.edition+'/atlas/seasonal/',base).href
const b=await chromium.launch({channel:'chrome',args:['--disable-features=BackForwardCache',...(process.platform==='darwin'?['--use-angle=metal']:[])]})
const tests=[
 ['pt-081','es',1440],['effis-209585','es',390],['effis-14935','es',320],['21391187&gy=2025','en',1440],
 ['gofer-2020-zogg','pt',1024],['effis-281119','es',1366],['pt-127','pt',390],
 ['EMSR656_AOI01_DEL_MONIT02_v1','es',1440],['ourense','es',1440],['es-effis-871758','en',1440],
 ['pt-icnf-ardida_1975_1989-1','es',390],['1999_AZ-PHD-Y760_SHIRTTAIL','es',1440]
]
const errors=[]
const key=live?'live':'final'
try{
for(const [i,[id,lang,width]] of tests.entries()){
 const page=await b.newPage({viewport:{width,height:width>=900?900:844},reducedMotion:'reduce',serviceWorkers:'block',acceptDownloads:true})
 let n=0, fail=!live&&i===5
 const shots=report+'/'+key+'-'+id.split('&')[0]
 page.setDefaultTimeout(live?45000:18000)
 page.on('pageerror',e=>errors.push([id,e.message]))
 page.on('request',r=>{if(r.url().startsWith(gateway))n++})
 if(!live)await page.route('**/*',route=>{
  const u=route.request().url()
  if (u.startsWith(url)){
   const path=resolve(dist,new URL(u).pathname.slice(1)||'index.html')
   return route.fulfill({path})
  }
  if(u.startsWith(gateway)){
   if(fail){fail=false;return route.fulfill({status:503,headers:{'access-control-allow-origin':'*'}})}
   return route.fulfill({path:join(cache,'clima-ficha/public/atlas/seasonal',u.split('/').pop()),headers:{'access-control-allow-origin':'*'}})
  }
  if(u.startsWith(base)){
   const file=resolve(cache,'staged',u.slice(base.length))
   if(!existsSync(file))return route.fulfill({status:404})
   const r=route.request().headers().range?.match(/^bytes=(\d+)-(\d+)$/)
   const headers={'access-control-allow-origin':'*','access-control-expose-headers':'Content-Range'}
   if(r){
    const all=readFileSync(file)
    return route.fulfill({status:206,body:all.subarray(+r[1],+r[2]+1),headers:{...headers,'content-range':'bytes '+r[1]+'-'+r[2]+'/'+all.length}})
   }
   return route.fulfill({path:file,headers})
  }
  return route.abort()
 })
 try{
  await page.goto(url+'?case='+id+'&lang='+lang+'&tool=dossier&climate=before-30-1991',{waitUntil:'domcontentloaded'})
  const fd=page.locator('.fd[data-rich=true]'), panel=fd.locator('.fd-season')
  await fd.waitFor()
  if(i>=9){
   console.log(id,'without available start or point',await panel.allInnerTexts(),n)
   assert.equal(n,0)
   continue
  }
  if(!live&&i===5)await panel.locator('button',{hasText:'Reintentar'}).click()
  await panel.locator('svg').first().waitFor()
  await page.waitForTimeout(260)
  console.log(id,n, (await panel.innerText()).replaceAll('\n',' ').slice(0,224))
  assert.equal(await fd.locator('[data-section]').count(),14)
  assert.ok(await fd.evaluate(el=>el.scrollWidth<=el.clientWidth && document.documentElement.scrollWidth<=innerWidth))
  const rect=await panel.boundingBox()
  assert.ok(rect.y < (width>=900?900:844)-70,'deep link not visible '+JSON.stringify(rect))
  if(i<4||i===5)await page.screenshot({path:shots+'.jpg',quality:88,...(width>900?{clip:{x:width-356,y:0,width:356,height:900}}:{})})
  if(i>4)continue
  await panel.locator('[role=group]').first().getByRole('button').nth(1).click()
  await panel.getByRole('button',{name:'90 d'}).click()
  await panel.locator('select').selectOption('2001')
  assert.match(page.url(),/climate=after-90-2001/)
  assert.equal(await panel.getAttribute('data-window'),'after')
  assert.equal(n,1)
  const years=panel.locator('.fd-years')
  await years.locator('summary').click()
  const rows=years.locator('tbody tr')
  const first=(await rows.first().innerText()).split('\t')[0]
  assert.equal(await rows.count(),Number(first.slice(0,4))>=2001 && Number(first.slice(0,4))<=2020?20:21)
  assert.ok(await fd.evaluate(el=>el.scrollWidth<=el.clientWidth))
  await years.locator('summary').click()
  const save=async(btn)=>{
   const out=page.waitForEvent('download')
   await btn.click()
   const file=await out
   return readFileSync(await file.path(),'utf8')
  }
  const daily=(await save(panel.locator('button',{hasText:'CSV'}))).trim().split('\n')
  const json=JSON.parse(await save(fd.locator('.fd-exports button').first()))
  const csv=await save(fd.locator('.fd-exports button').nth(1))
  const facts=json.sections.weather.facts.filter(x=>x.key.startsWith('cpc_'))
  assert.equal(facts.length,10)
  assert.ok(facts.every(x=>x.uncertainty.includes('after')&&x.uncertainty.includes('2001–2020')&&csv.includes(x.key)))
  const vals=daily.slice(1,91).map(s=>s.split(','))
  assert.equal(vals.length,90)
  assert.ok(vals.every(a=>a[0]==='record'&&a[2]==='after'&&a[10]===pin.edition))
  for(const [k,col,div] of [['tmax',6,90],['precip',7,1]]){
   assert.ok(vals.every(r=>r[col]!==''))
   const v=vals.reduce((s,r)=>s+Number(r[col]),0)/div
   const fact=facts.find(f=>f.key==='cpc_'+k+'_window')
   assert.ok(Math.abs(fact.value-v)<.00051)
  }
  writeFileSync(shots+'.csv',daily.join('\n'))
  writeFileSync(shots+'.json',JSON.stringify(json))
  await page.reload({waitUntil:'domcontentloaded'})
  await panel.locator('svg').first().waitFor()
  assert.equal(await panel.getAttribute('data-window'),'after')
  assert.equal(await panel.locator('select').inputValue(),'2001')
  await page.locator('.fa-tool-bar button').first().click()
  assert.ok(!new URL(page.url()).searchParams.has('climate'))
 }catch(e){
  console.log((await page.locator('.fd-season').allInnerTexts()).slice(0,1))
  console.log('ERROR',id,e.message)
  errors.push([id,e.message])
  await page.screenshot({path:shots+'-error.jpg'})
  if(errors.length>=2)break
 }finally{await page.close()}
}
}finally{await b.close()}
console.log('errors',errors)
process.exit(errors.length?1:0)
