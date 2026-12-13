// Calendar-day context at a register's own representative point. Never use
// the map camera, a linked fire or the browser's local time as a substitute.
import type { Dossier, Fact } from '../../contracts/atlasV2'
import { findFact, numeric } from './reading.ts'

const DAY=86400000
const day=(date:string)=>Date.parse(date+'T00:00:00Z')/DAY
const iso=(n:number)=>new Date(n*DAY).toISOString().slice(0,10)

export type Side='before'|'after'
export type WindowDays=30|90
export type Reference=1991|2001
export type Metric='tmax'|'precip'
export type Site={cell:number; lat:number; lon:number; start?:string; end?:string}
export type Edition={first:string; last:string; root:string; edition:string}
export type History={cell:number; first:number; tmax:Int16Array; precip:Uint16Array}
export const sources={
  tmax:'https://psl.noaa.gov/data/gridded/data.cpc.globaltemp.html',
  precip:'https://psl.noaa.gov/data/gridded/data.cpc.globalprecip.html',
}

function calendarDay(v:unknown) {
  const value=typeof v==='string' ? v.slice(0,10) : ''
  if(/^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(day(value)) && iso(day(value))===value)return value
}

export function siteFor(d?:Dossier):Site|undefined {
  if(!d)return
  const lon=numeric(d,'geometry','lon'),lat=numeric(d,'geometry','lat')
  if(lat==null||lon==null||Math.abs(lat)>90||Math.abs(lon)>180)return
  const col=(Math.floor(lon*2)+720)%720, row=Math.min(359,Math.floor(180-lat*2))
  const start=calendarDay(findFact(d,'timeline','start')?.value)
  const end=calendarDay(findFact(d,'timeline','end')?.value)
  return {cell:row*720+col,lon:(col>=360?col-720:col)/2+.25,lat:89.75-row/2,start,end}
}

// A different grid, edition, or even an adjacent cell invalidates this proof.
export async function decodeCell(buffer:ArrayBuffer,cell:number,pin:Edition):Promise<History> {
  const first=day(pin.first),n=day(pin.last)-first+1
  const size=12+4*n
  const header=new DataView(buffer)
  if(cell<0 || cell>=720*360 || buffer.byteLength!==size+18*32 ||
    header.getUint32(0)!==0x43504331 || header.getUint32(4,true)!==cell ||
    header.getUint32(8,true)!==n)throw Error('Invalid CPC1 block')
  const hash=(b:Uint8Array<ArrayBuffer>)=>crypto.subtle.digest('SHA-256',b)
  let h=await hash(new Uint8Array(buffer,0,size))
  const pair=new Uint8Array(64)
  for(let k=0;k<18;k++){
    const right=(cell>>k)&1
    pair.set(new Uint8Array(h),right*32)
    pair.set(new Uint8Array(buffer,size+k*32,32),(1-right)*32)
    h=await hash(pair)
  }
  if(Array.from(new Uint8Array(h),x=>x.toString(16).padStart(2,'0')).join('')!==pin.root)
    throw Error('CPC1 proof failed')
  const u=new Uint8Array(buffer,12,4*n)
  const tmax=new Int16Array(n),precip=new Uint16Array(n)
  for(let i=0;i<n;i++){
    tmax[i]=u[i] | (u[i+n]<<8)
    precip[i]=u[i+2*n] | (u[i+3*n]<<8)
  }
  return {first,cell,tmax,precip}
}

function sample(h:History,k:number) {
  const t=h.tmax[k],p=h.precip[k]
  return {tmax:t==null||t===-32768 ? null : t/100,precip:p==null||p===65535 ? null : p/50}
}

function interval(h:History,anchor:string,side:Side,length:WindowDays) {
  const from=day(anchor)+(side==='before'?-length:1)
  let hot=0,wet=0,tDays=0,pDays=0
  for(let i=0;i<length;i++){
    const x=sample(h,from+i-h.first)
    if(x.tmax!=null){hot+=x.tmax;tDays++}
    if(x.precip!=null){wet+=x.precip;pDays++}
  }
  return {anchor,from:iso(from),to:iso(from+length-1),tDays,pDays,
    tmax:tDays===length ? hot/length : null,precip:pDays===length ? wet : null}
}

export type Period=ReturnType<typeof interval>
export type Summary={value:number|null; n:number; median:number|null; delta:number|null; values:number[]}
function summarize(obs:Period,ref:Period[],metric:Metric):Summary {
  const values=ref.map(r=>r[metric]).filter(v=>v!=null).sort((a,b)=>a-b)
  const n=values.length
  const median=n>=Math.ceil(ref.length*.8) ? (values[Math.floor((n-1)/2)]+values[Math.floor(n/2)])/2 : null
  const value=obs[metric]
  return {value,n,median,values,delta:value!=null && median!=null ? value-median : null}
}

export function compareSeason(h:History,site:Site,side:Side,length:WindowDays,base:Reference) {
  const anchor=side==='before' ? site.start : site.end
  if(!anchor || site.cell!==h.cell || (site.start && site.end && site.start>site.end))return
  const obs=interval(h,anchor,side,length)
  const ref:Period[]=[]
  for(let y=base;y<=2020;y++) {
    if(y===Number(anchor.slice(0,4)))continue
    const date=calendarDay(y+anchor.slice(4)) ?? y+'-02-28' // only a 29 February anchor can miss
    ref.push(interval(h,date,side,length))
  }
  return {site,side,length,base,obs,ref,tmax:summarize(obs,ref,'tmax'),precip:summarize(obs,ref,'precip')}
}
export type Comparison=NonNullable<ReturnType<typeof compareSeason>>

export function dayRows(c:Comparison,h:History,edition:string) {
  return [c.obs,...c.ref].flatMap((r,i)=>Array.from({length:c.length},(_,j)=>{
    const date=day(r.from)+j
    const x=sample(h,date-h.first)
    return [i?'reference':'record',r.anchor,c.side,iso(date),c.site.lat,c.site.lon,x.tmax,x.precip,
      r.tDays===c.length?1:0,r.pDays===c.length?1:0,edition]
  }))
}

export function withSeason(d:Dossier,c:Comparison|undefined,edition:string):Dossier {
  if(!c)return d
  const weather=d.sections.weather
  const facts:Fact[]=[]
  const {obs,base,site}=c
  const version='CPC1 · '+edition
  const note=obs.from+' / '+obs.to+' · '+c.side+' '+obs.anchor+' · 0.5° cell '+site.lat+', '+site.lon+
    ' · '+base+'–2020, excluding the anchor year. Complete windows only.'
  const extra=(['tmax','precip'] as const).map(k=>{
    const source='cpc_'+k, tmp=k==='tmax',unit=tmp?'°C':'mm'
    const add=(suffix:string,value:number|null,u:string)=>facts.push({source,key:source+'_'+suffix,unit:u,
      value:value==null?null:Number(value.toFixed(3)),time:obs.from,kind:'derived',uncertainty:note})
    add('days',tmp?obs.tDays:obs.pDays,'days')
    add('window',c[k].value,unit)
    add('years',c[k].n,'years')
    add('median',c[k].median,unit)
    add('change',c[k].delta,unit)
    return {id:source,title:'NOAA CPC · '+(tmp?'Global Unified Temperature':'Gauge-Based Daily Precipitation'),
      version,url:sources[k],license:'NOAA PSL · Boulder, Colorado, USA'}
  })
  const status=weather.status==='available' && c.precip.delta!=null && c.tmax.delta!=null?'available':'partial'
  return {...d,sources:[...d.sources,...extra],sections:{...d.sections,weather:{
    ...weather,status,reason:weather.facts.length?weather.reason:undefined,facts:[...weather.facts,...facts]}}}
}
