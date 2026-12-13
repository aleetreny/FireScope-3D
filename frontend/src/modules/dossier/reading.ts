// Retrospective only. Calendar overlap is not a match of individual observations.
import type { Dossier, Fact, SectionId } from '../../contracts/atlasV2'
import type { EffisProfile, Entry, Step } from '../../atlas/data'
import { dailySeries } from '../../atlas/daily.ts'

export interface WindowCounts {
  month: string
  centres: number
  valid: number
  before: number
  during: number
  after: number
}
type Bin = {time:string; value:number; detections?:number; step?:number}
export type Reading = {
  kind:'effis'|'modis'|'maps'
  bins:Bin[]
  peak:number
  priorDays:number
  thermalDays:number
  datedDays:number
  sharedDays:number
  detections:number
  priorCount:number
  peakHeat:number
  declines:number
}
export const findFact=(d:Dossier,section:SectionId,key:string)=>d.sections[section].facts.find(f=>f.key===key)
export const numeric=(d:Dossier,section:SectionId,key:string)=>{
  const n=findFact(d,section,key)?.value
  return typeof n==='number' && Number.isFinite(n) ? n : undefined
}

export function calendarConflict(d:Dossier) {
  const [start,end,from,to]=['start','end','catalogueStart','catalogueEnd']
    .map(k=>String(findFact(d,'timeline',k)?.value).slice(0,10))
  if(![start,end,from,to].every(s=>/^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)))) return
  if(from>to || end<from || start>to) return {start,end,from,to}
}

// Check the restored histogram against the *same* record, product month,
// time support and QA-screened monthly count, including the no-land case.
export function burnWindows(d:Dossier, registry:Record<string,unknown>):WindowCounts[] {
  const row=registry[d.id]
  if(!Array.isArray(row)) return []
  const [start,end,months]=row
  if(!Array.isArray(months) || start!==String(findFact(d,'timeline','start')?.value).slice(0,10)
      || end!==String(findFact(d,'timeline','end')?.value).slice(0,10)) return []
  const evidence=(f:Fact)=>f.source==='VNP64A1'
  const support=d.sections.quality.facts.filter(f=>evidence(f)&&f.key==='viirsCentres')
  const measured=d.sections.behaviour.facts.filter(f=>evidence(f)&&f.key==='viirsBurnCells')
  if(support.length!==months.length || measured.length!==months.filter((m:number[])=>m[2]>0).length) return []
  const out:WindowCounts[]=[]
  for(const [month,centres,valid,before,during,after] of months) {
    const inMonth=(f:Fact)=>f.uncertainty?.startsWith(month)
    if(![centres,valid,before,during,after].every(v=>Number.isSafeInteger(v)&&v>=0)
        || out.some(v=>v.month===month) || before+during+after>valid || valid>centres
        || support.find(inMonth)?.value!==centres
        || measured.find(inMonth)?.value!==(valid ? before+during+after : undefined)) return []
    out.push({month,centres,valid,before,during,after})
  }
  return out
}

const DAY=86400000
export function seriesFor(e:Entry,steps:Step[],profile?:EffisProfile):Reading|undefined {
  let kind:Reading['kind']
  let bins:Bin[]
  let priorDays=0
  if(e.collection==='world'){
    const daily=dailySeries(e)
    if(!daily?.cells || !e.chronicle?.d.length) return
    kind='modis'
    const stepFor=new Map(steps.map((s,i)=>[s.time.slice(0,10),i]))
    bins=daily.rows.map(row=>{
      const time=String(row[2])
      return {time,value:Number(row[4]),detections:daily.detections?Number(row[9]):undefined,
        step:steps.length>1 && row[4] ? stepFor.get(time) : undefined}
    })
  } else if(e.collection==='effis') {
    if(!profile?.firms) return
    kind='effis'
    priorDays=7
    const first=Date.parse(e.start.slice(0,10)+'T00:00:00Z')-priorDays*DAY
    const last=Date.parse(e.end.slice(0,10)+'T00:00:00Z')
    if(!Number.isFinite(first+last) || last<first+priorDays*DAY) return
    const byDay=new Map(profile.firms.map(([day,n])=>[day,n]))
    bins=Array.from({length:1+(last-first)/DAY},(_,i)=>{
      const time=new Date(first+i*DAY).toISOString().slice(0,10)
      return {time,value:byDay.get(time)??0,detections:byDay.get(time)??0}
    })
    if(bins.reduce((n,b)=>n+b.value,0)!==profile.firms.reduce((n,b)=>n+b[1],0))return
  } else {
    if(steps.length<2 || steps.some(s=>!Number.isFinite(s.ha)||s.ha<0||!Number.isFinite(Date.parse(s.time)))) return
    kind='maps'
    bins=steps.map((s,step)=>({time:s.time,value:s.ha,step}))
  }
  let peak=0, peakHeat=0, thermalDays=0, datedDays=0, sharedDays=0, detections=0, priorCount=0, declines=0
  for (const [i,bin] of bins.entries()){
    const n=bin.detections??0
    if(bin.value>bins[peak].value) peak=i
    if(n>(bins[peakHeat].detections??0)) peakHeat=i
    if(n>0) thermalDays++
    if(kind==='modis' && bin.value>0) {
      datedDays++
      if(n>0) sharedDays++
    }
    if(i<priorDays) priorCount+=n
    if(i && kind==='maps' && bin.value<bins[i-1].value) declines++
    detections+=n
  }
  return {kind,bins,peak,peakHeat,priorDays,thermalDays,datedDays,sharedDays,detections,priorCount,declines}
}

// Same numbers in the plot and the two case-file downloads. Never add the
// calendar buckets if the monthly QA denominator does not support them.
export function withReading(d:Dossier, series:Reading|undefined, windows:WindowCounts[]) {
  const facts:Fact[]=[]
  const add=(key:string,value:number,unit:string,uncertainty:string,time?:string)=>{
    facts.push({key,value,unit,source:'atlasCalendar',kind:'derived',uncertainty,time})
  }
  if(series?.kind==='modis' && series.bins[0]?.detections!==undefined && series.datedDays) {
    const note='MODIS MCD64A1 and NASA FIRMS within the GlobFire record. UTC dates only. Same day does not imply the same cell or ignition time.'
    add('modisAndFirmsDays',series.sharedDays,'d',note)
    add('modisOnlyDays',series.datedDays-series.sharedDays,'d',note)
    add('firmsOnlyDays',series.thermalDays-series.sharedDays,'d',note)
  }
  for(const w of windows) {
    const note='VIIRS VNP64A1 monthly product. Valid land centres inside the footprint, split by published calendar dates inclusive. No event attribution. Do not pool months.'
    add('viirsValidCentres',w.valid,'cells',note,w.month)
    if(w.valid){
      add('viirsBefore',w.before,'cells',note,w.month)
      add('viirsWithin',w.during,'cells',note,w.month)
      add('viirsAfter',w.after,'cells',note,w.month)
    }
  }
  if(!facts.length && series?.kind!=='effis') return d
  const sections={...d.sections}
  const append=(key:SectionId,values:Fact[])=>{
    const section=d.sections[key]
    sections[key]={...section,status:section.status==='available'?'available':'partial',
      facts:[...section.facts,...values],reason:section.facts.length?section.reason:undefined}
  }
  if(facts.length) append('behaviour',facts)
  if(series?.kind==='effis') {
    const uncertainty='NASA FIRMS centres within the EFFIS perimeter. Seven preceding calendar days through the last mapping date. EFFIS has no published time zone.'
    const metric=(key:string,value:number):Fact=>({key,value,unit:'d',source:'atlasCalendar',kind:'derived',uncertainty})
    append('thermal',[metric('firmsActiveDays',series.thermalDays),metric('firmsWindowDays',series.bins.length)])
  }
  return {...d,sections,sources:[...d.sources,{id:'atlasCalendar',url:'./methods.html#observation-calendar',title:'Fireline Atlas · MODIS / FIRMS / VIIRS',version:'1'}]}
}

export function areaGroup(d:Dossier, index:Record<string,number[]>) {
  const fact=findFact(d,'geometry','areaHa')
  const ha=fact?.value
  const country=findFact(d,'identity','country')?.value
  const year=numeric(d,'identity','registerYear')
  if(!year || !country || !fact || typeof ha!=='number' || !Number.isFinite(ha) || ha<=0) return
  const source=fact.source
  const row=index[[source,country,year].join('/')]
  if(!row)return
  const [count,q1,median,q3]=row
  if(count>=30 && !(q1>0 && q1<=median && median<=q3))return
  return {source,country,year,ha,count,quartiles:count>=30?{q1,median,q3}:undefined}
}
export type AreaGroup=NonNullable<ReturnType<typeof areaGroup>>

export function withArea(d:Dossier,g:AreaGroup|undefined):Dossier {
  if(!g)return d
  const geometry=d.sections.geometry
  const note=g.source+' / '+g.country+' / '+g.year+'. Positive areaHa in the same register, country and year, including this record. Observed quartiles for n ≥ 30. Records can refer to the same event.'
  const stats:Fact[]=[]
  const add=(key:string,value:number,unit:string)=>stats.push({key,value,unit,source:'atlasArea',kind:'derived',uncertainty:note})
  add('areaGroupN',g.count,'records')
  if(g.quartiles){
    add('areaGroupQ1',g.quartiles.q1,'ha')
    add('areaGroupMedian',g.quartiles.median,'ha')
    add('areaGroupQ3',g.quartiles.q3,'ha')
  }
  return {...d,sections:{...d.sections,geometry:{...geometry,facts:[...geometry.facts,...stats]}},
    sources:[...d.sources,{id:'atlasArea',title:'Fireline Atlas · '+g.source,url:'./methods.html#area-reference',version:'1'}]}
}

// Source keys from lab.analysis.COVER. The independent native window and the
// display grid have different supports. Never substitute one for the other.
export const vegetationKeys:Record<number,string>={
  10:'Trees',20:'Shrubland',30:'Grassland',40:'Cropland',50:'Built-up',60:'Bare or sparse',
  70:'Snow and ice',80:'Water',90:'Wetland',95:'Mangroves',100:'Moss and lichen',
}

export function landSample(d:Dossier,scope:'footprint'|'window') {
  const denominator=scope==='window'?findFact(d,'quality','wcValid'):findFact(d,'vegetation','knownPixels')
  const n=denominator?.value
  if(denominator?.source!=='worldcover'||typeof n!=='number'||!Number.isSafeInteger(n)||n<=0)return
  const shares=new Map<string,number>()
  let total=0
  for(const [code,name] of Object.entries(vegetationKeys)) {
    const metric=findFact(d,'vegetation',scope==='window'?'wcWindow_'+code:name)
    if(!metric) continue
    const v=metric.value
    if(metric.source!=='worldcover'||metric.unit!=='%'||typeof v!=='number'||!Number.isFinite(v)||v<0||v>100)return
    shares.set(name,v)
    total+=v
  }
  // Allow two-decimal rounding across eleven classes, never re-normalise.
  if(Math.abs(100-total)>.06)return
  return {n,shares}
}
