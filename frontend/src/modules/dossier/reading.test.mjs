import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {areaGroup, burnWindows, calendarConflict, landSample, seriesFor, withArea, withReading} from './reading.ts'

const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url)))
const reference=read('area-reference.json')
const calendar=read('burn-window.json')
const world={id:'1',year:2024,collection:'world',start:'2024-02-28',end:'2024-03-01',chronicle:{d:[0,2,2,254,255]}}
const steps=[{time:world.start},{time:world.end}]
const fact=(key,value,more)=>({key,value,...more})
const dossier=(id,fields={})=>({id,sources:[],sections:Object.fromEntries(
  ['timeline','geometry','identity','behaviour','quality','thermal'].map(s=>[s,{facts:fields[s]??[]}]))})

test('MODIS and FIRMS are counted by calendar date, ignoring conflicting and undated cells',()=>{
  const s=seriesFor({...world,signals:[[1,1,4,7,5,0],[2,1,4,7,2,0]]},steps)
  assert.deepEqual(s.bins.map(r=>[r.time,r.value,r.detections,r.step]),[
    ['2024-02-28',1,0,0],['2024-02-29',0,5,undefined],['2024-03-01',2,2,1]])
  assert.equal(s.sharedDays,1)
  assert.equal(s.peak,2)
  assert.equal(s.peakHeat,1)
  const d=dossier('1')
  const stats=withReading(d,s,[]).sections.behaviour.facts
  assert.deepEqual(stats.map(f=>f.value),[1,1,1])
  assert.equal(withReading(d,seriesFor(world,steps),[]),d)
  assert.equal(withReading(d,seriesFor({...world,signals:[]},steps),[]).sections.behaviour.facts[0].value,0)
  assert.equal(d.sections.behaviour.facts.length,0)
})

test('EFFIS excludes the first mapping day from the prior week, including at year boundaries',()=>{
  const e={collection:'effis',start:'2020-01-01',end:'2020-01-01'}
  assert.equal(seriesFor(e,[],{firms:null}),undefined)
  const empty=seriesFor(e,[],{firms:[]})
  assert.equal(empty.thermalDays,0)
  assert.equal(empty.bins.length,8)
  const s=seriesFor(e,[],{firms:[['2019-12-25',7],['2020-01-01',9]]})
  assert.equal(s.priorCount,7)
  assert.equal(s.detections,16)
  assert.deepEqual(withReading(dossier('e'),s,[]).sections.thermal.facts.map(f=>f.value),[2,8])
  assert.equal(seriesFor(e,[],{firms:[['2019-12-24',7]]}),undefined)
})

test('capture order preserves shrinking outlines and conflicting catalogue dates',()=>{
  const s=seriesFor({},[{...steps[0],ha:20},{...steps[1],ha:14}])
  assert.equal(s.declines,1)
  assert.equal(s.bins[1].step,1)
  const d=dossier('pt-127',{timeline:[fact('start','2024-06-08T15:20Z'),fact('end','2024-06-08T16:40Z'),fact('catalogueStart','2024-08-06'),fact('catalogueEnd','2024-08-06')]})
  assert.equal(calendarConflict(d).from,'2024-08-06')
  d.sections.timeline.facts[2].value='2024-06-08'
  assert.equal(calendarConflict(d),undefined)
})

test('a monthly VIIRS split must reconcile to the same dates, QA and published counts',()=>{
  const id='EMSR656_AOI01_DEL_MONIT02_v1'
  const source={source:'VNP64A1',uncertainty:'2023-03 · monthly'}
  const d=dossier(id,{timeline:[fact('start','2023-03-28'),fact('end','2023-03-28')],
    quality:[fact('viirsCentres',213,source)],behaviour:[fact('viirsBurnCells',198,source)]})
  const windows=burnWindows(d,calendar)
  assert.deepEqual(windows,[{month:'2023-03',centres:213,valid:213,before:193,during:3,after:2}])
  assert.deepEqual(withReading(d,undefined,windows).sections.behaviour.facts.slice(1).map(f=>f.value),[213,193,3,2])
  d.sections.timeline.facts[0].value='2023-03-27'
  assert.deepEqual(burnWindows(d,calendar),[])
  d.sections.timeline.facts[0].value='2023-03-28'
  d.sections.behaviour.facts[0].value=197
  assert.deepEqual(burnWindows(d,calendar),[])
})

test('all VIIRS months have distinct outcomes for missing QA, zero, outside, mixed and within only',()=>{
  const stats=[0,0,0,0,0]
  assert.equal(Object.keys(calendar).length,774)
  for(const [,,months] of Object.values(calendar))for(const [,n,v,a,b,c] of months){
    assert.ok(a+b+c<=v && v<=n)
    stats[!v?0:!(a+b+c)?1:!b?2:a+c?3:4]++
  }
  assert.deepEqual(stats,[7,136,120,505,44])
})

test('reference is a same-source area distribution with no pooling for sparse years',()=>{
  const eligible=Object.values(reference).filter(a=>a.length>1)
  assert.equal(eligible.length,3131)
  assert.equal(eligible.reduce((n,g)=>n+g[0],0),13146327)
  const d=dossier('effis-209585',{identity:[fact('country','ES'),fact('registerYear',2022)],geometry:[fact('areaHa',3033,{source:'effis'})]})
  const g=areaGroup(d,reference)
  assert.deepEqual(g.quartiles,{q1:5,median:13,q3:45})
  assert.equal(g.count,1490)
  assert.equal(withArea(d,g).sections.geometry.facts.length,5)
  assert.equal(areaGroup(d,{'effis/ES/2022':[29]}).quartiles,undefined)
  assert.equal(areaGroup(d,{'effis/ES/2022':[30,3,5,7]}).quartiles.median,5)
  assert.equal(areaGroup(d,{'effis/ES/2022':[30,7,5,3]}),undefined)
  d.sections.geometry.facts[0].value=0
  assert.equal(areaGroup(d,reference),undefined)
})

test('two spatial supports retain separate denominators and never fill in an absent cover class',()=>{
  const wc={source:'worldcover',unit:'%'}
  const d=dossier('test',{quality:[fact('wcValid',100,wc)]})
  d.sections.vegetation={facts:[fact('knownPixels',500,wc),fact('Trees',55,wc),fact('Grassland',45,wc),
    fact('wcWindow_10',70,wc),fact('wcWindow_40',30,wc),fact('worldcover_10',15,wc)]}
  assert.equal(landSample(d,'footprint').n,500)
  assert.equal(landSample(d,'footprint').shares.get('Trees'),55)
  assert.equal(landSample(d,'window').n,100)
  assert.equal(landSample(d,'window').shares.get('Trees'),70)
  assert.equal(landSample(d,'window').shares.get('Grassland'),undefined)
  d.sections.vegetation.facts[3].value=20
  assert.equal(landSample(d,'window'),undefined)
  assert.equal(landSample(d,'footprint').n,500)
})
