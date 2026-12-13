import { useEffect, useMemo, useState } from 'react'
import { enrich, loadDossier } from './storage'
import { EFFIS_COVER, json } from '../../atlas/data'
import { ATLAS_VERSION, evidence, SECTIONS, type CaseToolsProps, type Dossier, type Fact, type SectionId } from '../../contracts/atlasV2'

type Base = Pick<CaseToolsProps,'entry'|'steps'|'context'|'analysis'|'spectral'|'profile'|'hotspots'>
type Footprint = {minM:number; meanM:number; maxM:number; centres:number; pitchM:number; zoom:number}
interface Evidence {
  elevation?: Footprint
  icnf?: {id:string; source:string; url:string; status:string; start:string|null; end:string|null; review:string|null; iou:number; area:number; count:number}
  reports?: {id:string; name:string; credit:string; status:string; count:number}
  review?: {code:string; verdict:string; step:number|null; ref:string; evidence:string}[]
}
let catalogue: Promise<Record<string,Evidence>> | undefined
let footprint: Promise<Record<string,Footprint>> | undefined
async function supplement(id:string): Promise<Evidence | undefined> {
  if (/^(es-)?effis-/.test(id)) {
    footprint ??= json<Record<string,Footprint>>('case-evidence/terrain.json')
      .catch(e=>{footprint=undefined;throw e})
    return { elevation:(await footprint)[id.replace(/^es-/, '')] }
  }
  return (await loadLinks())[id]
}
const hasSupplement=(id:string)=>/^(pt-|medeu-|gofer-|(?:es-)?effis-)/.test(id)
function loadLinks() {
  catalogue ??= json<Record<string,Evidence>>('case-evidence/catalogue.json').catch(e=>{catalogue=undefined;throw e})
  return catalogue
}
export function useDossier(base:Base, enabled:boolean) {
  const {id, year}=base.entry
  const key=JSON.stringify([id,year])
  const [attempt,retry]=useState(0)
  type Result<T> = {key:string; attempt:number; value?:T; failed?:true}
  const [remote,setRemote]=useState<Result<Dossier>>()
  const [extra,setExtra]=useState<Result<Evidence>>()
  useEffect(()=>{
    if(!enabled) return
    const ctrl=new AbortController()
    const ok=()=>!ctrl.signal.aborted
    loadDossier(id,year,ctrl.signal).then(value=>{if(ok())setRemote({key,attempt,value})},
      ()=>{if(ok())setRemote({key,attempt,failed:true})})
    if(hasSupplement(id)) supplement(id).then(value=>{if(ok())setExtra({key,attempt,value})},
      ()=>{if(ok())setExtra({key,attempt,failed:true})})
    return ()=>ctrl.abort()
  },[id,year,key,enabled,attempt])
  const row=remote?.key===key ? remote : undefined
  const supplementRow=extra?.key===key ? extra : undefined
  const pending=row?.attempt!==attempt || (hasSupplement(id) && supplementRow?.attempt!==attempt)
  const state=evidence('available', !enabled?'idle':pending?'pending':row?.failed?'error':supplementRow?.failed?'partial':'available')
  const dossier=useMemo(()=>{
    if(!enabled) return
    const local=record(base,supplementRow?.value)
    const result=row?.value ? enrich(row.value,local) : local
    // Preserve source quality annotations. Partial exports carry an explicit notice.
    if(state.status!=='available') {
      const q=result.sections.quality
      const notice=state.status==='pending'?'Source retrieval in progress.':state.status==='partial'?'Supplementary source unavailable.':'Full case file unavailable. Local observations only.'
      result.sections.quality={...q,status:'partial',reason:[q.reason,notice].filter(Boolean).join(' ')}
    }
    return result
  },[enabled,base,row,supplementRow,state.status])
  return {dossier,dossierState:state.status,retry:()=>retry(n=>n+1)}
}

export function record({entry:e,context,steps,analysis,profile,spectral,hotspots}:Base, extra?:Evidence):Dossier {
  const sections = Object.fromEntries(SECTIONS.map(id=>[id,{facts:[] as Fact[],status:'unavailable' as const}])) as Dossier['sections']
  const d:Dossier={schema:ATLAS_VERSION,id:e.id,sections,links:[],sources:[
    {id:'record',title:e.source,url:e.url || './methods.html#atlas',license:e.license},
    {id:'atlas',title:'Fireline Atlas',url:'./methods.html#lab',version:ATLAS_VERSION},
  ]}
  const add=(part:SectionId,key:string,value:Fact['value']|undefined,unit?:string,source='record',kind:Fact['kind']='reported',uncertainty?:string)=>{
    if(value==null || value==='' || (typeof value==='number' && !Number.isFinite(value))) return
    sections[part].facts.push({key,value,source,kind,unit,uncertainty})
    sections[part].status='partial'
  }
  const derived=(part:SectionId,key:string,value:Fact['value']|undefined,unit?:string)=>add(part,key,value,unit,'atlas','derived')
  add('identity','name',e.name)
  add('identity','register',e.source)
  add('identity','identifier',e.id)
  add('identity','country',e.country)
  add('identity','location',e.location)
  if(Number.isFinite(e.lat) && Number.isFinite(e.lon)) add('identity','representative_point',[e.lat,e.lon].map(x=>x.toFixed(5)).join(', '),'°')
  sections.identity.status='available'
  const chron=e.chronicle
  const effis=e.collection==='effis'
  add('timeline',effis?'first_mapping':'start',profile?.first ?? e.start)
  add('timeline',effis?'last_mapping':'end',profile?.last ?? e.end)
  add('timeline','last_update',profile?.updated)
  if(effis) sections.timeline.reason='EFFIS mapping timestamps have no published time zone.'
  if(steps.length>1){
    derived('timeline','dated_steps',steps.length)
    const gaps=steps.slice(1).map((s,i)=>(Date.parse(s.time)-Date.parse(steps[i].time))/3600000)
    derived('timeline','largest_gap',Math.max(...gaps),'h')
    const delays=steps.flatMap(s=>s.delivered?[(Date.parse(s.delivered)-Date.parse(s.time))/3600000]:[])
    if(delays.length) {
      derived('timeline','deliveries',delays.length)
      derived('timeline','max_delivery_lag',Math.max(...delays),'h')
    }
    const deltas=steps.slice(1).map((s,i)=>s.ha-steps[i].ha)
    const peak=Math.max(...deltas)
    if(peak>0){
      const idx=deltas.indexOf(peak)
      derived('behaviour','largest_mapped_gain',peak,'ha')
      derived('behaviour','interval_start',steps[idx].time)
      derived('behaviour','interval_end',steps[idx+1].time)
      derived('behaviour','interval',gaps[idx],'h')
    }
    derived('behaviour','downward_revisions',deltas.filter(v=>v<0).length)
  }
  add('geometry','catalogue_area',e.reportedHa ?? e.ha,'ha')
  if(e.reportedHa!=null && e.ha!==e.reportedHa) derived('geometry','mapped_area',e.ha,'ha')
  derived('geometry','area_epsg3035',profile?.areaHa,'ha')
  derived('geometry','perimeter',profile?.perimeterM,'m')
  derived('geometry','components',profile?.components)
  const last=analysis?.steps.at(-1)
  derived('geometry','last_mapped_perimeter',last?.perimeterKm,'km')
  const terrain=analysis?.terrain ?? context?.terrain
  derived('terrain','minimum_elevation',terrain?.minM,'m')
  derived('terrain','maximum_elevation',terrain?.maxM,'m')
  derived('terrain','mean_slope',analysis?.terrain?.meanSlopeDeg ?? last?.meanSlopeDeg,'°')
  if(extra?.elevation) {
    const z=extra.elevation
    d.sources.push({id:'dem',title:'Terrarium · EFFIS footprint',url:'./methods.html#terrain-sample'})
    for(const [key,value] of [['footprintMin',z.minM],['footprintMean',z.meanM],['footprintMax',z.maxM],['gridSpacing',z.pitchM]] as const)
      add('terrain',key,value,'m','dem','derived')
    add('terrain','gridCentres',z.centres,undefined,'dem','derived')
    add('terrain','terrariumZoom',z.zoom,undefined,'dem','derived')
  }
  const w=context?.weather
  if(w?.rows.length){
    d.sources.push({id:'weather',title:'ERA5 · Open-Meteo',url:w.url || './methods.html#lab'})
    add('weather','hourly_rows',w.rows.length,'h','weather','derived')
    add('weather','first_hour',w.start,undefined,'weather','reported')
    const columns=w.fields ?? ['temperature_2m','relative_humidity_2m','wind_speed_10m','wind_direction_10m','precipitation']
    for (const [field,key,unit] of [['temperature_2m','max_temperature','°C'],['relative_humidity_2m','min_humidity','%'],['wind_speed_10m','max_wind','km/h']]){
      const n=columns.indexOf(field)
      const x=w.rows.map(row=>row[n]).filter((v):v is number=>v!=null && Number.isFinite(v))
      if(x.length) add('weather',key,field.startsWith('relative')?Math.min(...x):Math.max(...x),unit,'weather','derived')
    }
  }
  for(const [i,v] of (profile?.cover??[]).entries()) add('vegetation',EFFIS_COVER[i],v,'%')
  for(const [k,v] of Object.entries(last?.coverPct??{})) derived('vegetation',k,v,'%')
  const natura=profile?.naturaPct
  add('exposure','natura_2000',natura,'%','record','reported',natura!=null && (natura>100||natura<0)?'Outside 0–100% in the source':undefined)
  const count=profile?.firms?.reduce((a,r)=>a+r[1],0) ?? e.signals?.reduce((a,r)=>a+r[4],0) ?? (hotspots.length || analysis?.thermal?.length)
  if(count!=null){
    d.sources.push({id:'firms',title:'NASA FIRMS',url:'https://firms.modaps.eosdis.nasa.gov/'})
    add('thermal','matched_detections',count,undefined,'firms','derived')
    if(profile?.firms) add('thermal','prior_to_mapping',profile.firms.filter(r=>r[0]<e.start.slice(0,10)).reduce((a,r)=>a+r[1],0),undefined,'firms','derived')
  }
  derived('impact','median_dNBR',spectral?.medianDNBR)
  derived('impact','valid_pixels',spectral?.validPixels)
  derived('impact','mapped_pixels',spectral?.mappedPixels)
  if(e.report){d.sources.push({id:'report',title:'Official report',url:e.report});add('documents','report',e.report,undefined,'report')}
  add('documents','source',e.url)
  add('documents','attribution',e.credit)
  add('quality','source_quality',e.quality)
  add('quality','dated_area',e.knownPct,'%')
  add('quality','notes',e.notes)
  if(chron){
    let conflicts=0,missing=0
    for(const x of chron.d){ if(x===254) conflicts++; if(x===255) missing++ }
    derived('geometry','cells',chron.d.length)
    derived('quality','unique_date',chron.d.length-conflicts-missing)
    derived('quality','conflicting_dates',conflicts)
    derived('quality','missing_date',missing)
    derived('quality','median_uncertainty',e.dateQA?.median,'d')
    derived('quality','p95_uncertainty',e.dateQA?.p95,'d')
    derived('quality','max_uncertainty',e.dateQA?.max,'d')
  }
  for(const id of e.related ?? []) d.links.push({id,source:'record',relation:'candidate',basis:'Cross-register comparison'})
  if(extra?.icnf){
    const s=extra.icnf
    d.sources.push({id:'icnf',title:'ICNF · '+s.source,url:s.url})
    d.links.push({id:s.id,source:'icnf',relation:s.status.includes('conflict')?'conflict':'candidate',iou:s.iou,basis:s.status})
    add('geometry','ICNF_area',s.area,'ha','icnf','derived')
    add('timeline','ICNF_start',s.start,undefined,'icnf')
    add('timeline','ICNF_end',s.end,undefined,'icnf')
    add('quality','ICNF_date_flags',s.review,undefined,'icnf','derived')
    add('quality','ICNF_intersections',s.count,undefined,'icnf','derived')
  }
  if(extra?.reports){
    const r=extra.reports
    d.sources.push({id:'ics',title:'ICS-209-PLUS v3',url:'https://doi.org/10.6084/m9.figshare.19858927.v3',license:r.credit})
    d.links.push({id:r.id,source:'ics',relation:'candidate',basis:r.status})
    add('response','situation_reports',r.count,undefined,'ics','derived')
    add('response','report_name',r.name,undefined,'ics')
  }
  if(extra?.review?.length){
    d.sources.push({id:'audit',title:'Source reconciliation',url:'https://github.com/aleetreny/fireline-atlas/blob/main/docs/SOURCE_RECONCILIATION.md'})
    for(const r of extra.review) add('quality',r.code+(r.step?' · '+r.step:''),r.evidence,undefined,'audit','derived',r.verdict)
  }
  return d
}
