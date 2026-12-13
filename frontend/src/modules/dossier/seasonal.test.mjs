import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { siteFor, decodeCell, compareSeason, dayRows, withSeason } from './seasonal.ts'

const day=s=>Date.parse(s+'T00:00Z')/86400000
const make=(start='2018-02-26',end=start,lat=44.0586691,lon=-.0097489)=>({
  id:'effis-14935',sources:[],sections:{
    geometry:{facts:[{key:'lat',value:lat},{key:'lon',value:lon}]},
    timeline:{facts:[{key:'start',value:start},{key:'end',value:end}]},
    weather:{status:'unavailable',facts:[],reason:'No measurements.'},
  },
})
const makeHistory=()=>({
  cell:siteFor(make()).cell,first:day('1990-01-01'),
  tmax:new Int16Array(13500).fill(800),precip:new Uint16Array(13500).fill(0),
})
test('same native CPC cell on either side of the date line, no invented points or days',()=>{
  assert.deepEqual(siteFor(make()),{lat:44.25,lon:-.25,cell:91*720+719,start:'2018-02-26',end:'2018-02-26'})
  assert.equal(siteFor(make('2024',null,-30,180)).cell,siteFor(make('2024',null,-30,-180)).cell)
  assert.equal(siteFor(make('2024',null)).start,undefined)
  assert.equal(siteFor(make('2024-02-30')).start,undefined)
  assert.equal(siteFor(make('2018','2018',null)),undefined)
  assert.equal(siteFor(make('2018','2018',91)),undefined)
})
test('windows exclude both anchor days, preserve zero and omit the matching reference year',()=>{
  const h=makeHistory(),start='2018-01-01',end='2018-01-04'
  const site=siteFor(make(start,end))
  h.tmax.fill(1500,day(start)-h.first-30,day(start)-h.first)
  h.tmax.fill(3900,day(start)-h.first,day(end)-h.first+1)
  h.precip.fill(50,day(end)-h.first+1,day(end)-h.first+91)
  const a=compareSeason(h,site,'before',30,1991)
  assert.deepEqual([a.obs.from,a.obs.to,a.tmax.value,a.tmax.delta,a.precip.value,a.precip.delta],['2017-12-02','2017-12-31',15,7,0,0])
  assert.equal(a.ref.length,29)
  assert.ok(!a.ref.some(x=>x.anchor.startsWith('2018')))
  const b=compareSeason(h,site,'after',90,2001)
  assert.deepEqual([b.obs.from,b.obs.to,b.precip.value,b.tmax.delta,b.tmax.n],['2018-01-05','2018-04-04',90,0,19])
  assert.equal(dayRows(b,h,'test').length,1800)
  assert.equal(compareSeason(h,{...site,cell:42},'before',90,2001),undefined)
  assert.equal(compareSeason(h,{...site,end:'2017-12-31'},'before',30,1991),undefined)
})
test('leap anchor maps to Feb 28 only in non-leap years and a missing day invalidates just its variable',()=>{
  const h=makeHistory()
  const site=siteFor(make('2024-02-29T15:36Z'))
  h.precip[day('2024-02-28')-h.first]=65535
  const c=compareSeason(h,site,'before',30,1991)
  assert.equal(c.obs.to,'2024-02-28')
  assert.equal(c.ref.find(r=>r.anchor.startsWith('2000')).to,'2000-02-28')
  assert.equal(c.ref.find(r=>r.anchor.startsWith('2001')).to,'2001-02-27')
  assert.deepEqual([c.precip.value,c.precip.delta,c.tmax.delta,c.obs.pDays],[null,null,0,29])
  const rows=dayRows(c,h,'test')
  assert.deepEqual(rows[29].slice(6,10),[8,null,1,0])
  assert.equal(rows[30][0],'reference')
})
test('reference threshold and period sensitivity, missing days outside archive, exports match comparison',()=>{
  const h=makeHistory(),d=make('2025-01-31'),site=siteFor(d)
  h.tmax.fill(-32768,0,day('1998-01-01')-h.first)
  const a=compareSeason(h,site,'before',30,1991)
  assert.equal(a.tmax.n,23)
  assert.equal(a.tmax.median,null)
  assert.equal(a.tmax.delta,null)
  assert.equal(a.precip.n,30)
  const b=compareSeason(h,site,'before',30,2001)
  assert.equal(b.tmax.median,8)
  const out=withSeason(d,b,'edition')
  assert.equal(out.sections.weather.facts.length,10)
  assert.equal(out.sections.weather.facts.find(f=>f.key==='cpc_precip_window').value,0)
  assert.equal(out.sections.weather.facts.find(f=>f.key==='cpc_tmax_median').value,8)
  assert.match(out.sections.weather.facts[0].uncertainty,/2001–2020/)
  assert.equal(out.sources.length,2)
  assert.equal(d.sections.weather.facts.length,0)
  assert.equal(compareSeason(h,siteFor(make('1990-01-02')),'before',30,1991).precip.value,null)
})
test('CPC1 signed temperatures, rain planes, proof, truncation, position and tampering',async()=>{
  const cell=12345, blob=Buffer.alloc(12+8+18*32)
  blob.write('CPC1')
  blob.writeUInt32LE(cell,4)
  blob.writeUInt32LE(2,8)
  blob.set([0xff,0,0xff,0x80,0xc8,0xff,1,0xff],12)
  const digest=b=>createHash('sha256').update(b).digest()
  let h=digest(blob.subarray(0,20))
  for(let j=0;j<18;j++){
    const sibling=digest(String(j))
    blob.set(sibling,20+j*32)
    h=digest(Buffer.concat((cell>>j)&1?[sibling,h]:[h,sibling]))
  }
  const pin={first:'2024-01-01',last:'2024-01-02',root:h.toString('hex')}
  const out=await decodeCell(blob.buffer,cell,pin)
  assert.deepEqual([...out.tmax],[-1,-32768])
  assert.deepEqual([...out.precip],[456,65535])
  await assert.rejects(decodeCell(blob.buffer,cell-1,pin))
  await assert.rejects(decodeCell(blob.buffer.slice(1),cell,pin))
  blob[12]^=1
  await assert.rejects(decodeCell(blob.buffer,cell,pin),/proof/)
})
