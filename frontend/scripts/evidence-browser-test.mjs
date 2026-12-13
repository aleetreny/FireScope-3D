// Run after npm run build. Chrome reads the pinned archive through local fixtures.
// EVIDENCE_LIVE=1 additionally checks public imagery and terrain for six cold pages per width.
import { chromium } from 'playwright'
import { mkdirSync, readFileSync, readdirSync, statSync, openSync, readSync, closeSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const root = resolve(import.meta.dirname, '..')
const dist = resolve(process.env.ATLAS_DIST ?? resolve(root, 'dist'))
const data = resolve(process.env.EVIDENCE_ATLAS ?? resolve(root, 'public/atlas'))
const out = resolve(root, '../data/cache/evidence-v1')
mkdirSync(out, { recursive: true })
const site = 'https://app.invalid/atlas-demo/'
const base = JSON.parse(readFileSync(resolve(dist,'data-base.json'))).base + 'atlas/'
const effisOptical = new Set(['effis-209585'])
for (const name of ['landsat','strict']) {
  const [header,...rows]=readFileSync(resolve(dist, 'evidence',name+'.csv'),'utf8').trim().split('\n').map(x=>x.split(','))
  for (const row of rows) if(row[header.indexOf('source')]==='effis' && row[header.indexOf('status')]==='measured') {
    effisOptical.add(row[header.indexOf('record')])
  }
}
const [reviewFields,...reviews]=readFileSync(resolve(dist,'evidence/revisit.csv'),'utf8').trim().split('\n').map(line=>line.split(','))
const reviewCount=reviews.filter(r=>r[0]===r[1] && r[reviewFields.indexOf('status')]==='measured').length
const composites = readFileSync(resolve(dist,'evidence/composite.csv'),'utf8').trim().split('\n').slice(1)
const recovered=composites.filter(row=>row.split(',')[8]==='measured').length
const stack='case=7880480&gy=2010&reference=au-v4-109667&render=measured&contrast=composite'
const browser = await chromium.launch({
  channel: process.env.CHANNEL || 'chrome',
  args: ['--ignore-gpu-blocklist','--disable-features=BackForwardCache',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=swiftshader','--enable-unsafe-swiftshader'])],
})
const live = process.env.EVIDENCE_LIVE === '1'
const software = process.env.ATLAS_SOFTWARE_GL === '1'
const providers = new Set(['tiles.openfreemap.org', 'tiles.mapterhorn.com','s3.amazonaws.com','tiles.maps.eox.at','www.ign.es','data.geopf.fr','basemap.nationalmap.gov'])
const errors = []
async function test(width, height, lang, example) {
  const mobile = width < 600
  const context = await browser.newContext({viewport:{width,height}, deviceScaleFactor:software && !mobile ? 0.5 : 1,
    reducedMotion:'reduce', serviceWorkers:'block', acceptDownloads:true})
  const p = await context.newPage()
  p.setDefaultTimeout(software ? 90000 : process.env.CI ? 45000 : 16000)
  p.on('pageerror', err => errors.push(err.message))
  const seen = []
  const blocks = []
  p.on('request', r => {
    if (r.url().includes('/atlas/globfire-lookup/')) blocks.push(r.url())
  })
  let block = false
  let holdRelief, denyRelief=false
  await p.route('**/*', async route => {
    const url = route.request().url()
    const prefix = url.startsWith(site) ? site : url.startsWith(base) ? base : null
    if (example && url.startsWith(new URL(base).origin+'/') && /^\/[0-9a-f]{64}\/atlas\/(?:(passes|effis-lookup)\/\d+\.json\.gz|globfire-lookup\/\d{4}\/\d+\.bin)$/.test(new URL(url).pathname)) return route.continue()
    if (!prefix) return example && providers.has(new URL(url).hostname) ? route.continue() : route.abort()
    const file = new URL(url).pathname.slice(new URL(prefix).pathname.length) || 'index.html'
    seen.push(file)
    if(file==='v2/relief/index.json') {
      if(denyRelief) return route.abort()
      if(holdRelief) await holdRelief
    }
    if (block && file.startsWith('evidence/effis-')) return route.fulfill({status:503})
    const dir = prefix === site ? dist : data
    const path = resolve(dir, file)
    if (!path.startsWith(dir+sep)) return route.abort()
    const headers = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Range' }
    const range = route.request().headers().range?.match(/^bytes=(\d+)-(\d+)$/)
    const size = statSync(path, { throwIfNoEntry:false })?.size
    if (size == null) return route.fulfill({status:404,headers})
    if (range) {
      const start = +range[1], end = +range[2]
      if (start > end || end >= size) return route.fulfill({status:416,headers})
      const body = Buffer.alloc(end-start+1)
      const fd = openSync(path,'r')
      try { assert.equal(readSync(fd,body,0,body.length,start),body.length) } finally { closeSync(fd) }
      return route.fulfill({status:206, body, headers:{ ...headers, 'content-range':'bytes '+start+'-'+end+'/'+size }}).catch(()=>route.abort())
    }
    if (size > 30000000) throw Error('Unexpected full download of '+file)
    return route.fulfill({ path, headers }).catch(() => route.abort())
  })
  const shot = name => p.screenshot({path:resolve(out, width+'-'+name+'.jpg'), quality:85})
  const open = async params => {
    await p.goto(site+'?lang='+lang+'&'+params)
    await p.locator('.fa-banner .pill').first().waitFor({state:params.includes('contrast=') ? 'attached' : 'visible'})
  }
  const panel = async () => {
    if (mobile) await p.getByRole('button', {name:/Camadas e detalhes|Layers & details|Capas y detalles/}).click()
    await p.locator('.ev-pair').waitFor()
  }
  const checkViewport = async () => {
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    for (const b of await p.locator('.ev-row, .ev-pair, .ev-reference, .ev-summary, .ev-jump button').all()) {
      const rect = await b.boundingBox()
      if (rect) assert.ok(rect.x >= -1 && rect.x+rect.width <= width+1)
    }
  }
  const match = async id => {
    await p.locator('.ev-toggle').waitFor()
    assert.equal(new URL(p.url()).searchParams.get('reference'), id)
    await p.waitForFunction(() => window.__atlas.map.getSource('case-reference').getData().then(d=> d.features.length > 0))
  }
  const zones = async (capture) => {
    const button = p.locator('.ev-map-mode')
    await button.click()
    await p.locator('.ev-zones .ev-areas').waitFor()
    await p.waitForFunction(() => window.__atlas.map.getLayer('case-zones') &&
      window.__atlas.map.getLayoutProperty('case-mask','visibility') === 'none')
    const colour = await p.evaluate(() => {
      const c=window.__atlas.map.getSource('case-zones').getCanvas()
      const data = c.getContext('2d').getImageData(0,0,c.width,c.height).data
      const count = [0,0,0]
      for (let i=0;i<data.length;i+=4) {
        if (data[i+3]!==255) continue
        if (data[i]===243) count[0]++
        if (data[i]===86) count[1]++
        if (data[i]===255) count[2]++
      }
      return count
    })
    assert.ok(colour.every(n=>n>1000),String(colour))
    await checkViewport()
    await p.waitForTimeout(450)
    await shot(capture+'-areas')
    await p.locator('.ev-choices button').last().click()
    await p.locator('.ev-zones .ev-optical').waitFor()
    assert.equal(await p.locator('.ev-optical:visible a').count(),2)
    await p.waitForTimeout(450)
    await shot(capture+'-contrast')
    await button.click()
    await p.waitForFunction(()=>!window.__atlas.map.getLayer('case-zones') &&
      window.__atlas.map.getLayoutProperty('case-mask','visibility') !== 'none')
  }
  async function checkClearance(page) {
    await page.waitForFunction(()=>window.__atlas.map.queryRenderedFeatures({layers:['case-reference']}).length>0)
    const covered=await page.evaluate(()=>{
      const map=window.__atlas.map
      const mr=map.getContainer().getBoundingClientRect()
      const layers=['case-world-edge','case-reference','case-report'].filter(l=>map.getLayer(l))
      return ['.ev-zones','.fa-ctl'].flatMap(sel=>{
        const r=document.querySelector(sel).getBoundingClientRect()
        return map.queryRenderedFeatures([[r.left-mr.left,r.top-mr.top],[r.right-mr.left,r.bottom-mr.top]],{layers}).map(f=>sel+' / '+f.layer.id)
      })
    })
    assert.deepEqual(covered,[])
  }
  const coordinates = () => p.evaluate(async () => (await window.__atlas.map.getSource('case-reference').getData()).features.map(f=>f.geometry.coordinates))
  const progress = (step, total) => step + (lang === 'en' ? ' of ' : ' de ') + total
  async function brief(kind, single=false) {
    if (mobile) {
      if (single) await p.getByRole('button',{name:/Camadas e detalhes|Layers & details|Capas y detalles/}).click()
      else await p.locator('.fa-ptabs').getByRole('tab',{name:{pt:'Camadas',es:'Capas',en:'Layers'}[lang],exact:true}).click()
    }
    const box=p.locator('.ev-summary[data-focus="'+kind+'"]')
    await box.waitFor()
    await p.waitForTimeout(250)
    await checkViewport()
    return box
  }
  async function checkBriefs() {
    await open('case=21391187&gy=2025&render=measured')
    const daily=await brief('day')
    assert.match(await daily.innerText(),/677/)
    await shot('brief-modis')
    await daily.locator('.ev-jump button').click()
    await p.waitForFunction(()=>new URL(location.href).searchParams.get('step')==='5')
    await p.locator('.fa-banner').filter({hasText:{es:'Día ',pt:'Dia ',en:'Burn day '}[lang]+progress(5,12)}).waitFor()
    if (mobile) await p.locator('.fa-psheet').waitFor({state:'hidden'})
    if (!mobile) {
      for (const [id,step] of [['pt-081',34],['gofer-2020-bobcat',297]]) {
        await open('case='+id+'&render=measured')
        const maps=await brief('change')
        await shot('brief-'+id)
        for (const i of [0,1]) {
          await maps.locator('.ev-jump button').nth(i).click()
          await p.waitForFunction(x=>Number(new URL(location.href).searchParams.get('step'))===x,step-1+i)
        }
      }
      await open('case=ourense&clock=delivery&render=measured')
      const products=await brief('delivery')
      await shot('brief-ourense')
      await products.locator('.ev-jump button').first().click()
      await p.waitForFunction(()=>!new URL(location.href).searchParams.has('clock'))
      const step=new URL(p.url()).searchParams.get('step')
      await products.locator('.ev-jump button').last().click()
      await p.waitForFunction(()=>new URL(location.href).searchParams.get('clock')==='delivery')
      assert.equal(new URL(p.url()).searchParams.get('step'),step)
      await p.goto(site+'?case=ourense&tool=twoClocks')
      await p.locator('.fa-tool-body').waitFor()
      assert.equal(await p.locator('.ev-summary').count(),0)
    }
    await open('case=effis-281119')
    const scenes=await brief('scenes',true)
    await shot('brief-scenes')
    await scenes.locator('.ev-jump button').last().click()
    await p.waitForFunction(()=>window.__atlas.map.getLayer('case-after') && window.__atlas.map.getLayoutProperty('case-after','visibility')==='visible')
    await brief('scenes',true)
    await scenes.locator('.ev-jump button').first().click()
    await p.waitForFunction(()=>window.__atlas.map.getLayoutProperty('case-surface','visibility')==='visible' && window.__atlas.map.getLayoutProperty('case-after','visibility')==='none')
    await open('case=1999_AK-AIC-B251_MINTO')
    const point=await brief('point',true)
    await point.locator('.ev-jump button').click()
    await p.locator('.fd[data-rich=true]').waitFor()
    assert.equal(new URL(p.url()).searchParams.get('tool'),'dossier')
    console.log('Record highlights passed',width,lang)
  }
  try {
    if (process.env.ATLAS_BRIEF_ONLY==='1') return await checkBriefs()
    if (example) {
      const [name, params] = example
      await open(params)
      const openMs = await p.evaluate(() => Math.round(performance.now()))
      if (name==='losse' || name==='laza') await p.locator('section.fg-passes .fg-title').filter({hasText:'UTC'}).waitFor()
      if (name==='composite') await p.locator('.ev-zones .ev-composite').waitFor()
      if (name==='ukraine') await p.locator('.ev-zones .ev-optical').filter({hasText:'Sentinel-2'}).waitFor()
      if (name === 'timeline') await match('effis-209585')
      if (name === 'florida') await p.locator('.ev-zones .ev-report-label').waitFor()
      await p.waitForFunction(() => {
        const engine = window.__atlas
        return !engine.map.isMoving() && engine.map.getPitch() > 20 &&
          engine.status.terrain === 'ok' && engine.status.imagery === 'ok' &&
          !document.querySelector('.fa-rortho-status') && engine.map.areTilesLoaded()
      }, undefined, {timeout:26000}).catch(()=>{})
      const result = await p.evaluate(() => {
        const e = window.__atlas
        return { elapsed: Math.round(performance.now()), status:e.status, photo:e.photos.get(),
          provider:document.querySelector('.fa-rortho-credit')?.textContent, pitch:e.map.getPitch(),
          reference:e.map.queryRenderedFeatures({layers:['case-reference']}).length,
          message:document.querySelector('.fa-rortho-status')?.textContent }
      })
      console.log(JSON.stringify({ name, width, openMs, ...result }))
      await shot('live-'+name)
      if (/^case=\d+&gy=/.test(params)) {
        assert.equal(blocks.length, 1)
        assert.ok(!seen.some(f => /^(points|shapes|days|signals|event-quality)\//.test(f)), 'GlobFire used the annual files')
      }
      if (name==='losse' || name==='laza') {
        assert.ok(!seen.includes('effis/index.json') && !seen.includes('euro-atlas/index.json'), 'Direct EFFIS lookup unexpectedly used the full index')
        const box=await brief('passes',true)
        if (name==='losse') assert.match(await box.innerText(),/3 de confianza baja/)
        const time=(await box.locator('.ev-finding').innerText()).match(/\d\d:\d\d UTC/)[0]
        await shot('brief-'+name)
        await box.locator('.ev-jump button').first().click()
        await p.locator('.fg-passes .fg-title').filter({hasText:time}).waitFor()
        assert.ok(await p.locator('.fg-passes').evaluate(element=>document.activeElement===element))
        if (mobile) await p.locator('.fa-psheet').waitFor({state:'hidden'})
      }
      if (name === 'timeline') { assert.ok(result.reference > 0); await zones('live') }
      if (name === 'florida') {
        assert.equal(result.status.terrain,'ok')
        assert.ok(await p.evaluate(()=>window.__atlas.map.queryRenderedFeatures({layers:['case-report']}).length > 0))
        await p.locator('.ev-choices button').last().click()
        await p.locator('.ev-time-test').filter({hasText:'2023-02-01'}).waitFor()
        await p.locator('.ev-zones .ev-areas').waitFor()
        await p.waitForFunction(()=>!window.__atlas.map.getLayer('case-report'))
        await p.waitForTimeout(550)
        await checkViewport()
        await shot('live-other-year')
        await p.locator('.ev-time-test button').click()
        await p.locator('.ev-zones .ev-difference').filter({hasText:/0[,.]463/}).waitFor()
        await p.waitForTimeout(450)
        await checkViewport()
        await shot('live-other-image')
      }
      if (name === 'composite') {
        // Search a different year with the entire world layer switched off.
        const searchFrom = seen.length
        await p.goto(site+'?layers=replay&gy=2025&lang='+lang)
        if (mobile) await p.getByRole('button', { name:'Search fires', exact:true }).click()
        const search = p.locator('input[type=search]')
        await search.fill('#7880480')
        await p.locator('.fa-hit').first().filter({hasText:'GlobFire #7880480'}).waitFor()
        await search.press('Enter')
        await p.locator('.fa-selected').getByRole('button',{name:'Open in 3D'}).click()
        await p.waitForURL(u => u.searchParams.get('case') === '7880480' && u.searchParams.get('gy') === '2010')
        await p.locator('.fa-banner .pill').first().waitFor({state:'attached'})
        assert.equal(blocks.length,2,'search, pick and open share one block')
        assert.deepEqual(seen.slice(searchFrom).filter(f => f.startsWith('points/') || f.startsWith('v2/expanded/')), [])
        await checkViewport()
        console.log('Cross-year GlobFire search and open passed', width)
      }
      return
    }
    await p.goto(site+'?lang='+lang+'&layers=replay,scar')
    if (mobile) await p.locator('.fa-sheet-h').click()
    await p.locator('.ev-row select').waitFor()
    assert.ok(!seen.some(x=>x.startsWith('evidence/')))
    await p.locator('.ev-row select').selectOption('32')
    await p.waitForFunction(() => document.querySelector('.fa-inview b')?.textContent === '523')
    await checkViewport()
    await shot('filter')
    if (!mobile) {
      const search = p.locator('input[type=search]')
      await search.fill('effis-10165')
      await p.locator('.fa-hit').first().waitFor()
      await search.fill('effis-209585')
      await p.locator('.fa-hits').getByText('Sin resultados con estos filtros.').waitFor()
      await search.press('Escape')
    }
    await p.locator('.ev-reset').click()
    assert.ok(!new URL(p.url()).searchParams.has('evidence'))
    await p.locator('.ev-row select').selectOption('64')
    await p.waitForFunction(n => document.querySelector('.fa-inview b')?.textContent === String(n),effisOptical.size)
    assert.equal(new URL(p.url()).searchParams.get('evidence'), 'landsat')
    await p.locator('.ev-row select').selectOption('128')
    await p.waitForFunction(()=>document.querySelector('.fa-inview b')?.textContent.replace(/\D/g,'')==='1315')
    assert.equal(new URL(p.url()).searchParams.get('evidence'),'reports')
    await p.locator('.ev-row select').selectOption('256')
    await p.waitForFunction(()=>document.querySelector('.fa-inview b')?.textContent==='50')
    assert.equal(new URL(p.url()).searchParams.get('evidence'),'repeat')
    await p.locator('.ev-row select').selectOption('512')
    await p.waitForFunction(n=>document.querySelector('.fa-inview b')?.textContent===String(n),reviewCount)
    assert.equal(new URL(p.url()).searchParams.get('evidence'),'revisit')
    for (const [bit,tag,total] of [[1024,'composite',recovered],[2048,'covered',2518+recovered],[4096,'gaps',258-recovered]]) {
      await p.locator('.ev-row select').selectOption(String(bit))
      await p.waitForFunction(n=>Number(document.querySelector('.fa-inview b')?.textContent.replace(/\D/g,''))===n,total)
      assert.equal(new URL(p.url()).searchParams.get('evidence'),tag)
    }
    await checkViewport()
    await p.locator('.ev-reset').click()
    block = !mobile
    await open('case=effis-209585')
    await panel()
    if (block) {
      await p.locator('.ev-pair[role=status] button').waitFor()
      block = false
      await p.locator('.ev-pair[role=status] button').click()
    }
    await p.locator('.ev-actions button').waitFor()
    await checkViewport()
    await p.waitForFunction(()=> /FIRMS/.test(document.querySelector('.ev-summary')?.innerText))
    await shot('regional')
    await p.locator('.ev-actions button').click()
    await match('effis-209585')
    assert.equal(new URL(p.url()).searchParams.get('case'),'18871634')
    assert.match(await p.locator('.fa-banner .pill').first().innerText(), new RegExp(progress(1,7)))
    const before = await coordinates()
    await p.keyboard.press('ArrowRight')
    await p.waitForFunction(label=>document.querySelector('.fa-banner .pill').textContent.includes(label),progress(2,7))
    assert.deepEqual(await coordinates(),before)
    await p.locator('.ev-toggle').click()
    await p.waitForFunction(() => window.__atlas.map.getSource('case-reference').getData().then(d=> !d.features.length))
    await p.locator('.ev-toggle').click()
    await match('effis-209585')
    await checkViewport()
    await p.waitForFunction(()=>!window.__atlas.map.isMoving())
    await p.waitForFunction(() => window.__atlas.map.queryRenderedFeatures({layers:['case-reference']}).length > 0)
    await shot('pair')
    assert.ok(!seen.some(x=>x.includes('evidence/nbr-')))
    await zones('local')
    assert.match(await p.locator('.fa-banner .pill').first().innerText(), new RegExp(progress(2,7)))
    await p.locator('.ev-map-mode').click()
    await p.locator('.ev-zones .ev-areas').waitFor()
    await p.getByRole('button',{name:lang==='en'?'Previous map':'Mapa anterior'}).click()
    await p.waitForFunction(()=>!window.__atlas.map.getLayer('case-zones'))
    await p.getByRole('slider',{name:lang==='en'?'Replay time':lang==='es'?'Tiempo de reproducción':'Tempo de reprodução'}).press('Home')
    await p.keyboard.press('ArrowRight')
    await p.waitForFunction(label=>document.querySelector('.fa-banner .pill').textContent.includes(label),progress(2,7))
    await p.reload()
    await match('effis-209585')
    assert.match(await p.locator('.fa-banner .pill').first().innerText(), new RegExp(progress(2,7)))
    await p.locator('.ev-reference summary').click()
    await p.locator('.ev-reference details .ev-optical').waitFor()
    assert.ok(await p.locator('.ev-reference details > div').evaluate(el =>
      el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1 &&
      el.getBoundingClientRect().bottom < document.querySelector('.fa-ctl').getBoundingClientRect().top
    ), 'Landsat, download and return controls must fit above the map controls')
    await shot('details')
    const report=await p.locator('.ev-export').evaluate(e=>JSON.parse(decodeURIComponent(e.href.split(',')[1])))
    assert.equal(report.identityConfirmed,false)
    assert.equal(report.regional.id,'effis-209585')
    assert.equal(report.landsat.contrast,0.611202)
    assert.equal(report.optical.contrast,0.611202)
    assert.equal(report.areasHa.common.toFixed(1),'2841.1')
    await p.locator('.ev-reference details button').click()
    await panel()
    assert.equal(new URL(p.url()).searchParams.get('case'), 'effis-209585')
    assert.equal(new URL(p.url()).searchParams.has('reference'), false)
    assert.deepEqual(await coordinates(),[])
    await open('case=14392343&gy=2017&reference=mtbs-10010348&render=measured&contrast=areas')
    await p.locator('.ev-zones .ev-report-label').waitFor()
    await p.waitForFunction(()=>!!window.__atlas.map.getLayer('case-report'))
    const point=await p.evaluate(async ()=>(await window.__atlas.map.getSource('case-report').getData()).geometry.coordinates)
    assert.deepEqual(point,[-82.5369444,30.3386111])
    const primary=await coordinates()
    const primaryText=await p.locator('.ev-zones .ev-parts').innerText()
    assert.match(await p.locator('.ev-zones .ev-heat-label').innerText(),/78 FIRMS/)
    await shot('point')
    await p.locator('.ev-choices button').last().click()
    await p.locator('.ev-zones .ev-areas').waitFor()
    await p.locator('.ev-time-test').filter({hasText:'2023-02-01'}).waitFor()
    await p.waitForFunction(()=>!window.__atlas.map.getLayer('case-report'))
    assert.equal(new URL(p.url()).searchParams.get('contrast'),'control')
    assert.notDeepEqual(await coordinates(),primary)
    assert.notEqual(await p.locator('.ev-zones .ev-parts').innerText(),primaryText)
    await checkViewport()
    assert.match(await p.locator('.ev-zones .ev-heat-label').innerText(),/43 FIRMS/)
    await shot('other-year')
    await p.locator('.ev-toggle').click()
    await p.waitForFunction(()=>window.__atlas.map.getLayoutProperty('case-reference','visibility')==='none')
    assert.equal(new URL(p.url()).searchParams.get('contrast'),'control')
    await p.locator('.ev-toggle').click()
    await p.waitForFunction(()=>window.__atlas.map.getLayoutProperty('case-reference','visibility')==='visible')
    await p.locator('.ev-reference summary').click()
    const originalAndOther=await p.locator('.ev-export').evaluate(e=>JSON.parse(decodeURIComponent(e.href.split(',')[1])))
    assert.equal(originalAndOther.activeView,'control')
    assert.equal(originalAndOther.activeReference,originalAndOther.optical.alternate.record)
    assert.notEqual(originalAndOther.activeReference,originalAndOther.regional.id)
    await p.locator('.ev-reference summary').click()
    await p.reload()
    await p.locator('.ev-time-test').waitFor()
    await p.locator('.ev-zones .ev-areas').waitFor()
    await p.locator('.ev-choices button').first().click()
    await p.locator('.ev-zones .ev-report-label').waitFor()
    assert.deepEqual(await coordinates(),primary)
    await p.locator('.ev-reference summary').click()
    await p.locator('.ev-agency').filter({hasText:'FS-6801084'}).waitFor()
    const heat=p.locator('.ev-reference details .ev-heat')
    assert.equal(await heat.count(),2)
    assert.match(await heat.first().innerText(),/2017-03-18/)
    assert.match(await heat.last().innerText(),/2023-02-01/)
    const slider=heat.first().locator('input')
    await slider.focus()
    await slider.press('ArrowRight')
    assert.match(await heat.first().locator('output').innerText(),/2017-03-19 UTC · MODIS 5 · VIIRS 60/)
    assert.match(await heat.last().locator('output').innerText(),/2023-02-01 UTC/)
    await shot('report')
    if (!mobile) {
      // Chrome's native downloads bypass the mock origin. Verify that the case link
      // resolves under the subpath, then download the identical link from the built file.
      const link = p.locator('.ev-reference .ev-cross a[href$="strict.csv"]')
      const href = await link.getAttribute('href')
      assert.equal(await link.evaluate(el=>el.href),site+'evidence/strict.csv')
      const methods = await context.newPage()
      try {
        await methods.route('https://**/*',r=>r.abort())
        await methods.goto(pathToFileURL(resolve(dist,'methods.html')).href)
        const [csv] = await Promise.all([methods.waitForEvent('download'),
          methods.locator('#controls + p a[download]').click()])
        assert.equal(await methods.locator('#controls + p a[download]').getAttribute('href'),href)
        assert.equal(csv.suggestedFilename(),'strict.csv')
        assert.ok(readFileSync(await csv.path()).equals(readFileSync(resolve(dist,'evidence/strict.csv'))))
        await csv.delete()
        for(const file of ['timing.csv','revisit.csv']) {
          const selector='a[download][href$="'+file+'"]'
          const source=p.locator('.ev-cross '+selector)
          assert.equal(await source.evaluate(el=>el.href),site+'evidence/'+file)
          const [download]=await Promise.all([methods.waitForEvent('download'),methods.locator('#revisit + p '+selector).click()])
          assert.ok(readFileSync(await download.path()).equals(readFileSync(resolve(dist,'evidence',file))))
          await download.delete()
        }
        for(const file of ['composite.csv','acquisitions.csv','dates.csv','masks.csv']) {
          const [download]=await Promise.all([methods.waitForEvent('download'),methods.locator('#composite + p a[download][href$="'+file+'"]').click()])
          assert.ok(readFileSync(await download.path()).equals(readFileSync(resolve(dist,'evidence',file))))
          await download.delete()
        }
      } finally { await methods.close() }
    }
    await p.locator('.ev-reference summary').click()
    await p.locator('.ev-map-mode').click()
    await p.waitForFunction(()=>!window.__atlas.map.getLayer('case-report') && !window.__atlas.map.getLayer('case-zones'))
    // Exercise the earlier sensor family and reduced display grid with a real Canadian report.
    await open('case=7238249&gy=2009&reference=ca-NFDB_poly_1972to2020_20250630-11137&render=measured&contrast=optical')
    const older = p.locator('.ev-zones .ev-optical')
    await older.waitFor()
    const items = await older.locator('a').evaluateAll(nodes=>nodes.map(n=>n.href.split('/').at(-1)))
    assert.equal(items.length,2)
    assert.ok(items.every(item=>item.startsWith('LT05_')))
    await p.locator('.ev-zones .ev-report-label').filter({hasText:'NFDB'}).waitFor()
    await p.waitForFunction(()=>!!window.__atlas.map.getLayer('case-zones'))
    await checkViewport()
    await p.waitForTimeout(450)
    await shot('canada-2009')
    if (mobile) {
      const clearance = await p.evaluate(async () => {
        const map = window.__atlas.map
        const rings = (await map.getSource('case-world-edge').getData()).geometry.coordinates
        const top = map.getContainer().getBoundingClientRect().top
        const bottom = document.querySelector('.ev-zones').getBoundingClientRect().bottom
        return Math.min(...rings.flat().map(pt=>map.project(pt).y)) + top - bottom
      })
      assert.ok(clearance > 0, 'The Landsat legend covers the northern edge by '+(-clearance)+' px')
    }
    await open('case=ca-NFDB_poly_1972to2020_20250630-13988')
    await panel()
    await p.locator('.ev-pair .ev-gap .ev-scl strong').waitFor()
    assert.equal(await p.locator('.ev-composite-open').count(),0)
    await open('case=au-v4-116480')
    await panel()
    await p.locator('.ev-pair .ev-gap[data-reason="poor_coverage"]').waitFor()
    assert.equal(await p.locator('.ev-composite-open').count(),0)
    for (const query of ['case=16471824&gy=2019&reference=mtbs-10016079&render=measured&contrast=optical',
      'case=20372486&gy=2024&reference=nifc-db57ab7f-f5a7-44ca-beb4-1453a81f9239&render=measured&contrast=control']) {
      await open(query)
      await p.locator('.ev-zones .ev-areas,.ev-zones .ev-optical').first().waitFor()
      await checkClearance(p)
    }
    if (mobile) {
      // A high plateau can lift both outlines under the key on the first
      // terrain frame. Exercise a late DEM separately from the cached path.
      let release
      holdRelief=new Promise(resolve=>{release=resolve})
      try {
        await open('case=16471824&gy=2019&reference=mtbs-10016079&render=measured&contrast=optical')
        await p.locator('.ev-zones .ev-optical').waitFor()
        await checkClearance(p)
      } finally {
        release()
        holdRelief=undefined
      }
      await p.waitForFunction(()=>{
        const map=window.__atlas.map
        return map.terrain?.getDrawnElevationForLngLat(map.getCenter())>1000
      })
      await checkClearance(p)
    }
    await open('case=au-v4-109667')
    await panel()
    const sources=p.locator('.ev-scenes a')
    assert.equal(await sources.count(),8)
    await p.locator('.ev-composite-open').click()
    await p.locator('.ev-zones .ev-composite').waitFor()
    assert.equal(new URL(p.url()).searchParams.get('contrast'),'composite')
    await p.reload()
    await p.locator('.ev-zones .ev-composite').waitFor()
    await p.waitForFunction(()=>window.__atlas.map.getLayer('case-zones') && !window.__atlas.map.isMoving())
    await checkViewport()
    await shot('stack')
    await p.getByRole('button',{name:lang==='es'?'Centrar incendio':lang==='pt'?'Centrar incêndio':'Frame the fire',exact:true}).click()
    await p.waitForFunction(()=>!window.__atlas.map.isMoving())
    await checkClearance(p)
    await p.locator('.ev-reference summary').click()
    await sources.first().waitFor()
    assert.equal(await sources.count(),8)
    assert.equal(await p.locator('.ev-scenes').evaluateAll(nodes=>nodes.some(n=>n.scrollWidth>n.clientWidth+1)),false)
    await sources.first().scrollIntoViewIfNeeded()
    await shot('stack-sources')
    await p.locator('.ev-reference summary').click()
    await p.locator('.ev-choices button').first().click()
    await p.locator('.ev-zones .ev-areas').waitFor()
    await p.locator('.ev-choices button').filter({hasText:'dNBR'}).click()
    await p.locator('.ev-zones .ev-composite').waitFor()
    await open('case=18607601&gy=2022&reference=effis-182803&render=measured&contrast=revisit')
    const current=p.locator('.ev-zones .ev-optical')
    await current.filter({hasText:'Sentinel-2'}).waitFor()
    assert.equal(await current.locator('a[href*="sentinel-2-l2a/items/"]').count(),2)
    await checkViewport()
    assert.match(await current.locator('.ev-difference').innerText(),/[-−]0[,.]16/)
    await shot('ukraine')
    await p.locator('.ev-choices button').filter({hasText:'Landsat'}).click()
    await current.filter({hasText:'USGS'}).waitFor()
    await p.locator('.ev-choices button').filter({hasText:'Sentinel-2'}).click()
    await current.filter({hasText:'Sentinel-2'}).waitFor()
    assert.equal(new URL(p.url()).searchParams.get('contrast'),'revisit')
    await open('case=15300143&gy=2018&reference=mtbs-10015897&render=measured&contrast=other-image')
    await current.filter({hasText:'Sentinel-2'}).waitFor()
    await p.locator('.ev-time-test').filter({hasText:'2024-03-26'}).waitFor()
    assert.equal(await p.locator('.ev-zones .ev-report-label').count(),0)
    await checkViewport()
    await shot('other-image')
    await p.locator('.ev-time-test button').click()
    await p.locator('.ev-zones .ev-areas').waitFor()
    assert.equal(new URL(p.url()).searchParams.get('contrast'),'control')
    await p.locator('.ev-time-test button').click()
    await current.waitFor()
    await p.reload()
    await current.waitFor()
    assert.equal(new URL(p.url()).searchParams.get('contrast'),'other-image')
    if (!mobile) {
      const url='case=18871634&gy=2022&reference=effis-209585&render=measured&contrast=optical'
      await open(url)
      await p.locator('.ev-zones .ev-optical').waitFor()
      await p.reload()
      await p.locator('.ev-zones .ev-optical').waitFor()
      await open(url+'&step=1')
      await match('effis-209585')
      assert.equal(await p.locator('.ev-zones').count(),0)
      await open('case=effis-12400')
      await p.locator('.ev-pair').getByText(/menos de 20 píxeles válidos/).waitFor()
      await p.locator('.ev-revisit-open').click()
      await current.filter({hasText:'Sentinel-2'}).waitFor()
      assert.equal(new URL(p.url()).searchParams.get('reference'),'effis-12400')
      assert.equal(new URL(p.url()).searchParams.get('contrast'),'revisit')
      await p.locator('.ev-choices button').first().click()
      await p.locator('.ev-zones .ev-areas').waitFor()
      assert.equal(await p.locator('.ev-choices button').filter({hasText:'dNBR'}).count(),0)
      assert.equal(await p.locator('.ev-choices button').count(),3)
      await p.locator('.ev-choices button').filter({hasText:'Sentinel-2'}).click()
      await current.filter({hasText:'Sentinel-2'}).waitFor()
      await p.locator('.ev-reference summary').click()
      await p.locator('.ev-reference details').getByText(/menos de 20 píxeles válidos/).waitFor()
      await open('case=effis-281119')
      await p.locator('.ev-summary').getByText(/FIRMS sin detecciones/).waitFor()
      await open('case=effis-558947')
      await p.locator('.ev-summary').getByText(/Sin cobertura FIRMS completa/).waitFor()
      await open('case=effis-1000')
      await p.locator('.ev-pair select').selectOption('1')
      await p.locator('.ev-actions button').click()
      await match('effis-1000')
      assert.equal(new URL(p.url()).searchParams.get('case'),'13947855')
      await open('case=18871634&gy=2022&reference=effis-1000')
      await p.locator('.ev-reference [role=status]+button').first().waitFor()
      assert.deepEqual(await coordinates(),[])
      await p.locator('.ev-close').click()
      assert.ok(!new URL(p.url()).searchParams.has('reference'))
      for (const id of ['pt-icnf-ardida_2015-66482','au-v4-103541','ca-NFDB_poly_1972to2020_20250630-10',
        'nbac-2025_173-177','nifc-007b983f-5f75-469a-9cd8-9837cd078be6','mtbs-10000324']) {
        await open('case='+id)
        await p.locator('.ev-actions button').click()
        await match(id)
        console.log('Compared',id)
      }
      // The reduced Pages budget must preserve the actual WASM inference path.
      const runtime = () => seen.filter(f=>f.startsWith('assets/runtime.wasm-'))
      assert.equal(runtime().length,0)
      const worker = readdirSync(resolve(dist,'assets')).find(f=>/^vision\.worker-.*\.js$/.test(f))
      assert.ok(worker)
      const smoke = await p.evaluate(async ({worker,base})=>{
        const w=new Worker(new URL('assets/'+worker,location.href), {type:'module'})
        try {
          const frame=await createImageBitmap(await (await fetch(base+'v2/vision/evo-0.png')).blob())
          const ctx = new OffscreenCanvas(256,144).getContext('2d')
          ctx.drawImage(frame,0,0,256,144)
          frame.close()
          return await new Promise((resolve,reject)=>{
            const timeout=setTimeout(()=>reject(Error('Vision worker timeout')),30000)
            w.onerror=e=>reject(Error(e.message))
            w.onmessage=({data})=>{
              clearTimeout(timeout)
              if(data.error) reject(Error('Smoke inference failed'))
              else resolve({length:data.prob.length,valid:data.prob.every(v=>v>=0&&v<=1)})
            }
            w.postMessage({url:base+'v2/vision/smoke.onnx',pixels:ctx.getImageData(0,0,256,144).data,
              width:256,height:144,at:0,smooth:false,burn:false})
          })
        } finally { w.terminate() }
      },{worker,base})
      assert.deepEqual(smoke,{length:256*144,valid:true})
      assert.equal(runtime().length,1)
      console.log('Packed vision runtime passed')
      // No live services. Hold back the local relief index while two early
      // tiles fail, then require real elevation from the edition's byte ranges.
      let release
      holdRelief=new Promise(resolve=>{ release=resolve })
      try {
        await open('case=effis-281119')
        const status=await p.evaluate(()=>{
          const {map}=window.__atlas
          for(const sourceId of ['hs','dem','dem']) {
            map.fire('error',{sourceId,error:new Error('Unavailable tile')})
          }
          return window.__atlas.status.terrain
        })
        assert.equal(status,'loading')
      } finally {
        release()
        holdRelief=undefined
      }
      await p.waitForFunction(()=>window.__atlas.status.terrain==='ok' &&
        window.__atlas.map.terrain?.getDrawnElevationForLngLat(window.__atlas.map.getCenter())>100)
      assert.ok(seen.includes('v2/relief/tiles.bin'))
      denyRelief=true
      await open('case=effis-281119')
      await p.waitForFunction(()=>window.__atlas.status.terrain==='off' && !window.__atlas.map.terrain,
        undefined,{timeout:software ? 90000 : 22000})
      await p.locator('.ev-summary').waitFor()
      console.log('Delayed DEM recovery and no-DEM fallback passed')
    }
    denyRelief=false
    await checkBriefs()
    console.log('Chrome passed',width, lang)
  } catch (err) {
    await shot('failure')
    console.error(p.url(),await p.locator('body').innerText().then(s=>s.slice(0,420)))
    throw err
  } finally { await context.close() }
}
const watchdog = setTimeout(() => {
  console.error('Evidence browser checks timed out')
  process.exit(1)
}, Number(process.env.EVIDENCE_BUDGET) || (software ? 25 : 10) * 60 * 1000)
watchdog.unref()
let failure
try {
  if (live) {
    for (const example of [['composite',stack],['florida','case=14392343&gy=2017&reference=mtbs-10010348&render=measured&contrast=areas'],
      ['ukraine','case=18607601&gy=2022&reference=effis-182803&render=measured&contrast=revisit'],
      ['timeline','case=18871634&gy=2022&reference=effis-209585&step=5&render=measured'],
      ['losse','case=effis-14935'],['laza','case=effis-209585']]) {
      await test(1440,900,'es',example)
      await test(390,844,'es',example)
    }
  } else {
    await test(1440,900,'es')
    await test(390,844,'pt')
    await test(320,740,'en')
  }
  assert.deepEqual(errors,[])
} catch (error) {
  failure = error
} finally {
  await browser.close()
}
clearTimeout(watchdog)
if (failure) console.error(failure)
else console.log('Evidence browser checks passed')
// Chrome helpers can retain inherited pipes after a successful browser.close().
await Promise.all([process.stdout, process.stderr].map(stream=>new Promise(done=>stream.write('',done))))
process.exit(failure ? 1 : 0)
