import { test } from 'node:test'
import assert from 'node:assert/strict'
import { highlight, busiestMinute } from './brief.ts'

const start='2025-08-13'
const t=Date.parse(start)
const h=3600000
const day=h*24
const series = { unit:'map', entry:{start}, dated:true, steps:[{ha:200},{ha:230},{ha:270}], times:[t,t+h,t+2*h] }
test('Actual MODIS codes include the first day, skip gaps, exclude conflicts and missing cells',()=>{
  const entry={start,chronicle:{d:new Uint8Array([254,254,254,255,0,0,3,3,5])}}
  const result=highlight({...series,unit:'day',entry,times:[t,t+3*day,t+5*day]})
  assert.deepEqual(result,{kind:'day',index:0,at:t,count:2,dated:5,total:9})
  assert.equal(highlight({...series,unit:'day',entry,times:[t+day,t+3*day,t+5*day]}),undefined)
})
test('A net increase excludes the first footprint, negative changes and missing areas',()=>{
  assert.deepEqual(highlight(series),{kind:'change',from:t+h,at:t+2*h,index:2,change:40})
  for (const areas of [[20,20,1],[25,null,60],[0,-1,4]]) {
    assert.equal(highlight({...series,steps:areas.map(ha=>({ha}))}),undefined)
  }
  assert.equal(highlight({...series,dated:false}),undefined)
})
test('No hourly gain across a gap and no rate inferred across a long map interval',()=>{
  const s={...series,times:[t,t+h,t+48*h]}
  assert.equal(highlight(s).change,40)
  assert.equal(highlight({...s,unit:'hour'}).change,30)
})
test('Capture and delivery remain paired even if products arrive out of order',()=>{
  const result=highlight({...series,delivered:[t+4*h,t+2*h,t+3*h]})
  assert.deepEqual(result,{kind:'delivery',index:0,at:t,delivered:t+4*h,delay:4*h})
  assert.equal(highlight({...series,delivered:[t-h,t,t]}),undefined)
})
test('FIRMS ranks by count, retaining shared, prior and low-confidence observations',()=>{
  const minute=(utc,n,low,shared,prior)=>({utc,pixels:Array(n),low,shared,prior})
  assert.deepEqual(busiestMinute([minute('a',4,3,1,true),minute('b',4,0,1,false)]),
    {position:0,time:'a',count:4,prior:true,size:2,total:8,low:3,shared:2})
  assert.equal(busiestMinute([]),undefined)
})
