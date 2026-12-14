// Test delayed first frame separately from slow transport.
import assert from 'node:assert/strict'
import {launch,site,session,link} from './mirror.mjs'
const browser=await launch()
try {
 const {page,errors}=await session(browser,{width:1366,tiles:true})
 await page.addInitScript(()=>{
  const waiting=new Map(),raf=requestAnimationFrame.bind(window),caf=cancelAnimationFrame.bind(window)
  let i=0
  window.requestAnimationFrame=cb=>{waiting.set(++i,cb);return i}
  window.cancelAnimationFrame=k=>waiting.delete(k)
  window.resumePaint=()=>{
    window.requestAnimationFrame=raf
    window.cancelAnimationFrame=caf
    for(const cb of waiting.values())raf(cb)
    waiting.clear()
  }
 })
 await page.goto(site+link('pt-004',undefined,'en'))
 await page.waitForFunction(()=>document.title.includes('Préstimo'),null,{polling:70,timeout:4500})
 const ready=await page.waitForFunction(()=>document.querySelector('.fa-banner[data-record="pt-004"]'),null,{polling:70,timeout:3200}).then(()=>true,()=>false)
 console.log('ready before first frame:',ready,await page.evaluate(()=>document.body.innerText.slice(0,97)))
 await page.evaluate(()=>window.resumePaint())
 await page.locator('.fa-banner[data-record="pt-004"]').waitFor({timeout:7000})
 await page.waitForFunction(()=>window.__atlas.map.getPitch()>10,null,{timeout:5000})
 assert.deepEqual(errors,[])
 assert.ok(ready,'Record required a paint before it could load')
} finally {await browser.close()}
