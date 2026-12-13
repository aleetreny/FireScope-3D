import {launch,session,site,link,move,out} from './mirror.mjs'
import assert from 'node:assert/strict'
const browser=await launch()
try {
 const env=await session(browser,{tiles:true})
 const {page}=env
 page.on("pageerror",e=>console.log(e.stack?.slice(0,580)))
 const ready=async id=>{
   await page.waitForFunction(id=>{
     const a=window.__atlas,m=a?.map
     return m&&m.getPitch()>5&&!m.isMoving()&&m.isSourceLoaded('case')&&m.isSourceLoaded('dem')&&
       document.querySelector('[data-record]')?.dataset.record===id
   },id)
   await page.waitForTimeout(480)
 }
 const one='effis-288821',two='effis-19922'
 await page.goto(site+link(one))
 await ready(one)
 const check=async()=>{
   const info=await page.evaluate(()=>{
     const m=window.__atlas.map
     const w=m.getCanvas().clientWidth,h=m.getCanvas().clientHeight
     const coords=[]
     const add=p=>Array.isArray(p[0])?p.forEach(add):coords.push(m.project(p))
     return m.getSource('case').getData().then(d=>{
       for(const f of d.features)add(f.geometry.coordinates)
       const hits=m.queryRenderedFeatures({layers:['case-scar','case-front']}).length
       const outside=coords.filter(p=>p.x<0||p.x>w||p.y<0||p.y>h).length
       return {w,h,hits,outside,zoom:m.getZoom(),pos:m.getCenter().toArray()}
     })
   })
   console.log(info)
   assert(info.hits>0)
   assert.equal(info.outside,0)
   return info
 }
 await check()
 if(!process.env.QA_CONTEXT_ONLY)await page.setViewportSize({width:320,height:650})
 await ready(one)
 await check()
 await move(page,link(two))
 await ready(two)
 await check()
 const pose=()=>page.evaluate(()=>{const m=window.__atlas.map;return [m.getZoom(),m.getBearing(),m.getPitch(),...m.getCenter().toArray()]})
 await page.mouse.move(115,170)
 await page.mouse.down()
 await page.mouse.move(151,184,{steps:6})
 await page.mouse.up()
 await page.waitForTimeout(900)
 const moved=await pose()
 await page.waitForTimeout(900)
 assert.deepEqual(await pose(),moved)
 const lost=await page.evaluate(()=>{
   const canvas=window.__atlas.map.getCanvas()
   const ext=canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')
   if(!ext)return false
   window.loss=ext
   ext.loseContext()
   return true
 })
 assert(lost)
 await page.waitForTimeout(350)
 const notice=await page.locator('[data-context-lost]').count()
 await page.evaluate(()=>window.loss.restoreContext())
 await page.waitForTimeout(1400)
 console.log(await page.evaluate(()=>[location.search,document.body.innerText.slice(0,128),window.__atlas.status,window.__atlas.map.getPitch()]))
 await ready(two)
 await page.waitForTimeout(400)
 await page.screenshot({path:out+'/restored.jpg'})
 assert.equal(await page.locator('[data-context-lost]').count(),0)
 assert.deepEqual(env.errors,[])
 console.log('loss notice',notice,'pose before / after',moved,await pose())
 assert.equal(notice,1)
 const recovered=await pose()
 assert(moved.every((n,i)=>Math.abs(n-recovered[i])<0.0005))
 await move(page,link(one))
 await ready(one)
 await check()
}finally{await browser.close()}
