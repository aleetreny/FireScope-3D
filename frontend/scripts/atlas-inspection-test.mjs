// Run from frontend. A fresh Chromium context for every visit. No server,
// waiting for a final map.idle, or substituting a low resolution photo.
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import assert from 'node:assert/strict'
const env = process.env
const base = process.argv[2] || 'https://client.invalid/atlas-test/'
const out = env.SCREENS || 'node_modules/.cache/atlas-inspection'
const dist = resolve(env.ATLAS_DIST || 'dist')
const before = env.BASELINE === '1'
const live = !!process.argv[2] || env.LIVE_TILES === '1'
const errors = [], results = []
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({channel:'chrome', args:['--ignore-gpu-blocklist', '--disable-features=BackForwardCache', ...(process.platform==='darwin'?['--use-angle=metal']:[])]})
const compare = env.COMPARE === '1'
const tests = compare ? [
  ['effis-14935', 1600,900], ['21391187&gy=2025&step=5',1600,900], ['effis-209585',1600,900],
  ['larouco',1600,900], ['effis-14935',390,844], ['effis-209585',390,844],
] : [
  ['effis-14935', 1440, 900], ['effis-14935', 390, 844],
  ['effis-16209', 1360, 845], ['effis-281119', 320, 685],
  ['pt-081', 1360, 845], ['gofer-2021-antelope', 390, 844],
  ['21391187&gy=2025',1360,845], ['1999_AK-AIC-B251_MINTO', 390, 844],
]
try {
  for (const [id,width,height] of tests.slice(0,Number(env.LIMIT) || tests.length)) {
    const tag = id.split('&')[0]+'-'+width
    const context = await browser.newContext({ viewport: {width,height},deviceScaleFactor:1,hasTouch:width<600,serviceWorkers:'block',reducedMotion:'no-preference' })
    try {
      const page = await context.newPage()
      page.setDefaultTimeout(45000)
      page.on('pageerror', e=>errors.push([tag,e.message]))
      if (!process.argv[2]) await page.route('**/*', async route=>{
        const u = route.request().url()
        const fromData = env.VITE_DATA_BASE && u.startsWith(env.VITE_DATA_BASE)
        const extra = u.includes('/atlas/passes/')
        const head = extra ? u.slice(0,u.indexOf('/atlas/passes/')+1) : fromData ? env.VITE_DATA_BASE : base
        if (!u.startsWith(head)) return live ? route.continue() : route.abort()
        const root = resolve(extra ? env.PASS_DIST || dist : fromData ? env.ATLAS_DATA || dist : dist)
        const path = resolve(root, decodeURIComponent(u.slice(head.length).split('?')[0]) || 'index.html')
        if (!path.startsWith(root+sep)) return route.abort()
        if (fromData && env.LATENCY) await new Promise(ok=>setTimeout(ok,Number(env.LATENCY)))
        return route.fulfill({path,headers:{'access-control-allow-origin':'*'}}).catch(()=>route.abort().catch(()=>{}))
      })
      if (id === 'larouco') {
        await page.goto(base+'?incident=larouco-2025-08&nointro&t=290000')
        await page.waitForFunction(()=>window.__scene?.ready && window.__store?.getState().loaded && !window.__store?.getState().loadMsg)
        await page.evaluate(()=>window.__scene.ringsReady)
        await page.waitForTimeout(1700)
        await page.screenshot({path:out+'/'+tag+'.jpg',quality:93})
        continue
      }
      page.on('console', m=>{
        if (m.type()==='error' && /style|paint|maplibre|source|shader|layer|GL_INVALID/i.test(m.text()))
          console.warn('renderer',tag,m.text().slice(0,170))
      })
      if (env.PHOTOS==='1') page.on('response', async r=>{
        if (r.status() >= 400) {
          const u = new URL(r.url())
          console.warn('HTTP', tag, r.status(), u.host, u.pathname.slice(0,100))
        }
        if (!r.url().includes('planetarycomputer.microsoft.com/api/data/v1/item/bbox/')) return
        const q = new URL(r.url()).searchParams
        console.log(r.status(),q.get('item'),q.get('assets'))
      })
      await page.goto(base+'?case='+id+(compare?'':'&lang=es'),{waitUntil:'domcontentloaded'})
      await page.locator('.fa-banner .pill').first().waitFor()
      const banner = await page.evaluate(()=>Math.round(performance.now()))
      await page.waitForFunction(()=>{
        const m=window.__atlas.map
        return !m.isMoving() && m.getPitch()>40 && m.getZoom()>4
      })
      const frame = await page.evaluate(()=>Math.round(performance.now()))
      if(id==='effis-14935') {
        await page.waitForFunction(()=>window.__atlas.fx?.field || window.__atlas.map.queryRenderedFeatures({layers:['case-scar']}).length>0)
        if (live) await page.waitForFunction(()=>window.__atlas.status.terrain==='ok')
        if (!before) {
          await page.waitForFunction(()=>window.__atlas.map.queryRenderedFeatures({layers:['case-fire']}).length>=4)
          const value=await page.locator('.fg-passes').innerText()
          assert.match(value,/12:44 UTC/)
          assert.match(value,/3 (de confianza baja|low confidence)/)
          assert.equal(await page.locator('.fg-controls').count(),0)
        }
      }
      if (!before && id==='effis-16209') {
        const slider = page.locator('.fg-controls input')
        await slider.waitFor()
        const last = await slider.getAttribute('aria-valuetext')
        await slider.press('Home')
        assert.notEqual(await slider.getAttribute('aria-valuetext'),last)
        await page.locator('.fg-controls button').click()
        await page.waitForFunction(()=>Number(document.querySelector('.fg-controls input').value)>0)
        await page.locator('.fg-controls button').click()
        await slider.press('End')
        assert.equal(await slider.getAttribute('aria-valuetext'),last)
      }
      const timed = id.startsWith('gofer-') || id.startsWith('21391187') || id === 'pt-081'
      if (live && !before) {
        await page.waitForFunction(timed => {
          const e = window.__atlas
          if (e.status.terrain !== 'ok') return false
          if (timed) return e.fx.enabled && e.fx.field && !e.fx.broken
          return !e.fx.enabled && (!document.querySelector('.fa-fx-btn') ||
            e.map.queryRenderedFeatures({layers:['case-scar']}).length > 0)
        }, timed)
      }
      if (id === 'effis-209585') {
        await page.locator('.fg-controls input').waitFor()
        await page.locator('.fg-controls input').press('Home')
        await page.locator('.fg-controls input').press('ArrowRight')
      }
      if (live) await page.waitForTimeout(compare ? 4500 : 1800)
      const geometry = await page.evaluate(()=> {
        const e=window.__atlas
        const m=e.map
        const box=s=>document.querySelector(s)?.getBoundingClientRect()
        const ctl = box('.fa-ctl.case'), stage = box('.fa-stage')
        const c=m.getCenter()
        return {lon:c.lng,lat:c.lat,zoom:m.getZoom(),terrain:e.status.terrain,width:document.documentElement.scrollWidth,stage:stage.height,
          controls:ctl.left>=stage.left-1 && ctl.right<=stage.right+1,
          cover:document.querySelector('.fg-trace')?.innerText,
          bytes:performance.getEntriesByType('resource').filter(r=>r.name.includes('/atlas/')).reduce((s,r)=>s+r.transferSize,0)}
      })
      results.push({tag,banner,frame,...geometry})
      console.log(tag, banner,frame, geometry.terrain,geometry.controls,geometry.cover)
      await page.screenshot({path:out+'/'+tag+'.jpg',quality:87})
      if (before) continue
      if (compare && width > 600 && id === 'effis-14935' && env.PHOTOS === '1') {
        for(const side of ['before','after']){
          await page.locator('[data-photo='+side+']').click()
          await page.waitForFunction(()=>window.__atlas.map.getLayer('inspection-scene') || /unavailable|No scene/.test(document.querySelector('.fa-history-info')?.innerText || ''))
          const imageInfo=await page.locator('.fa-history-info').innerText()
          console.log(side,imageInfo)
          if (imageInfo.includes('Sentinel-2')) {
            await page.waitForFunction(()=>window.__atlas.map.getPaintProperty('case-scar','fill-opacity')===0.05)
            assert.equal(await page.evaluate(()=>window.__atlas.map.queryRenderedFeatures({layers:['sel-fill']}).length),0)
          }
          await page.waitForTimeout(850)
          await page.screenshot({path:out+'/'+tag+'-'+side+'.jpg',quality:89})
          assert.match(imageInfo,/Sentinel-2|No scene with 80%/)
        }
        await page.locator('button.fa-scene-date,.fa-history-info button').first().click()
        await page.waitForFunction(()=>!window.__atlas.map.getLayer('inspection-scene') && !window.__atlas.fx.enabled)
        assert.equal(await page.evaluate(()=>window.__atlas.map.getPaintProperty('case-scar','fill-opacity')),0.3)
      }
      assert.ok(geometry.width<=width+1 && geometry.controls && geometry.stage>150,tag+' fits')
      assert.equal(await page.locator('a[href*="?incident="]').count(),0)
      const fly=page.getByRole('button',{name:compare?'Virtual 3D flight':'Vuelo virtual 3D',exact:true})
      await fly.click()
      await page.locator('.fa-flight').first().waitFor()
      if (id.includes('21391187') || id.includes('gofer')) await page.locator('.fa-flight canvas').waitFor()
      await page.waitForTimeout(1100)
      await page.screenshot({path:out+'/'+tag+'-flight.jpg',quality:82})
      await page.keyboard.press('Escape')
      await fly.waitFor()
      await page.waitForFunction(()=>!window.__atlas.map.isMoving())
      const delta=await page.evaluate(({lon,lat,zoom})=>{
        const m=window.__atlas.map,c=m.getCenter()
        return [Math.abs(c.lng-lon),Math.abs(c.lat-lat),Math.abs(m.getZoom()-zoom)]
      },geometry)
      assert.ok(Math.max(...delta)<0.02,tag+' restores view '+delta)
    } finally { await context.close() }
  }
  assert.deepEqual(errors,[])
  if (compare && (!env.LIMIT || Number(env.LIMIT) >= 4)) {
    const p = await browser.newPage({ viewport:{width: 3204,height:900} })
    const picture = name => '<img width="1600" src="data:image/jpeg;base64,'+readFileSync(out+'/'+name+'-1600.jpg').toString('base64')+'">'
    for(const id of ['effis-14935','21391187','effis-209585']){
      await p.setContent('<style>body{margin:0;display:flex;gap:4px;background:#16191d}</style>'+picture('larouco')+picture(id))
      await p.screenshot({path:out+'/larouco-vs-'+id+'.jpg',quality:93})
    }
    await p.close()
  }
} finally {
  writeFileSync(out+'/times.json',JSON.stringify({results,errors},null,2))
  await browser.close()
}
// Some native Chrome helpers retain stdout after browser.close().
await Promise.all([process.stdout,process.stderr].map(s=>new Promise(done=>s.write('',done))))
process.exit(0)
