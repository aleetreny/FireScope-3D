import {selection,setDraft} from '../survey/session.ts'
// A work file is separate from the public record, its URL and its scientific export.
// Only explicit, typed view state crosses the trust boundary. Never open an imported URL.
import type {CaseToolsProps} from '../../contracts/atlasV2'
import {importAreas, key as libraryKey, readLibrary, type Note, type Imported, type Library} from './records.ts'
import {readSaved, validDrawing, writeSaved, type Measurement, type Drawing} from '../survey/measurements.ts'

export const projectSchema='fireline/workspace/2'
export const projectKey='fireline.workspace.v2/'
export type View={
  camera:{lon:number;lat:number;bearing:number;pitch:number;zoom:number}
  base:'map'|'satellite';exaggeration:number
  basis:'capture'|'delivery';time:number|null;step:number;timestamp:string|null
  layers:CaseToolsProps['layers']
  reference?:CaseToolsProps['reference']
  reliefLayers?:CaseToolsProps['reliefLayers']
  comparison?:string
  dateView?:Record<string,string>
}
export type Project={
  schema:typeof projectSchema
  id:string; name:string; edition:string; source:string; created:string
  view:View; selection?:Drawing; notes:Note[]; collections:string[]; measurements:Measurement[]; file?:Imported
}
export const maxSize=24*1024*1024
const finite=(n:number,a:number,b:number)=>Number.isFinite(n)&&n>=a&&n<=b
const text=(s:string,n=4096)=>typeof s==='string'&&s.length>0&&s.length<=n
const point=(p:number[])=>Array.isArray(p)&&p.length===2&&finite(p[0],-180,180)&&finite(p[1],-90,90)
function verify(condition:unknown):asserts condition{if(!condition)throw Error('Invalid project')}
const timestamp=(s:string|null)=>s===null||(text(s,40)&&Number.isFinite(Date.parse(s)))
function check(p:Project){
  verify(p?.schema===projectSchema&&text(p.id)&&text(p.edition)&&text(p.name,500)&&text(p.source)&&text(p.created)&&timestamp(p.created))
  const v=p.view, c=v?.camera
  verify(c&&finite(c.lon,-180,180)&&finite(c.lat,-85.052,85.052)&&finite(c.zoom,0,24)&&finite(c.pitch,0,85)&&finite(c.bearing,-360,360))
  verify(['map','satellite'].includes(v.base)&&finite(v.exaggeration,.1,10)&&['delivery','capture'].includes(v.basis))
  verify((v.time===null||finite(v.time,-8640000000000000,8640000000000000))&&Number.isSafeInteger(v.step)&&v.step>=-1&&timestamp(v.timestamp))
  verify(v.comparison==null||text(v.comparison,500))
  verify(v.layers && Object.keys(v.layers).length>0&&Object.entries(v.layers).every(([k,l])=>/^[a-z][a-z0-9]{0,24}$/.test(k)&&typeof l?.on==='boolean'&&finite(l.opacity,0,1)))
  if(v.reference)verify(typeof v.reference.on==='boolean'&&finite(v.reference.opacity,0,1))
  if(v.reliefLayers)verify(Object.entries(v.reliefLayers).every(([k,l])=>['height','aspect','slope','contours','shade'].includes(k)&&typeof l?.on==='boolean'&&finite(l.opacity,0,1)))
  if(v.dateView)verify(Object.entries(v.dateView).every(([k,x])=>/^cv[abxdkf]?$/.test(k)&&text(x,600)&&!/[\\?&#]/.test(x)))
  verify(Array.isArray(p.notes)&&p.notes.every(n=>text(n.id)&&text(n.body,50000)&&point(n.point)&&timestamp(n.at)&&text(n.created)&&timestamp(n.created)))
  verify(Array.isArray(p.collections)&&p.collections.every(b=>text(b,500)))
  verify(Array.isArray(p.measurements)&&p.measurements.every(m=>validDrawing(m)&&text(m.uid,160)&&text(m.name,500)&&text(m.created)&&timestamp(m.created)&&m.result!=null&&typeof m.result==='object'))
  if(p.selection)verify(validDrawing(p.selection))
  for (const m of p.measurements) {
    const r=m.result as {caseId?:string;collection?:string;year?:number}
    if(r.caseId!=null || r.collection!=null)verify([r.collection,r.year,r.caseId].join('/')===p.id)
  }
  if(p.file){
    verify(text(p.file.name,500)&&Array.isArray(p.file.areas))
    p.file=importAreas(p.file.name,JSON.stringify({type:'FeatureCollection',features:p.file.areas}))
  }
  return p
}
async function digest(body:string){
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body))
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}
export async function encodeProject(project:Project){
  const body=JSON.stringify(check(project))
  const encoded=JSON.stringify({project,sha256:await digest(body)})
  verify(new TextEncoder().encode(encoded).length<=maxSize)
  return encoded
}
export async function decodeProject(raw:string){
  verify(raw.length<=maxSize&&new TextEncoder().encode(raw).length<=maxSize)
  const {project,sha256}=JSON.parse(raw)
  verify(text(sha256,64)&&await digest(JSON.stringify(project))===sha256)
  return check(project as Project)
}

// Preserve existing ids when identical. Give divergent revisions independent
// identities and never overwrite an existing note, collection or calculation.
function union<T>(current:T[],incoming:T[],id:'uid'|'id'){
  const result=current.slice()
  for(const item of incoming){
    const identity=item[id as keyof T]
    const twin=result.find(r=>r[id as keyof T]===identity)
    if(!twin)result.push(item)
    else if(JSON.stringify(twin)!==JSON.stringify(item)){
      const recipient=result.some(r=>JSON.stringify({...r,[id]:identity})===JSON.stringify(item))
      if(!recipient)result.push({...item,[id]:crypto.randomUUID()})
    }
  }
  return result
}
export function attach(project:Project,id:string,href:string){
  verify(project.id===id&&href.startsWith('?'))
  const lib=readLibrary(), measurements=readSaved(id)
  const before=localStorage.getItem(libraryKey)
  const notes=union(lib.notes[id]??[],project.notes,'id')
  const books=structuredClone(lib.books)
  for(const name of project.collections){
    let book=books.find(b=>b.name===name)
    if(!book){book={name,items:[]};books.push(book)}
    if(!book.items.some(i=>i.id===id))book.items.push({id,href,title:project.name})
  }
  const next:Library={notes:{...lib.notes,[id]:notes},books}
  const readings=union(measurements,project.measurements,'uid')
  localStorage.setItem(libraryKey,JSON.stringify(next))
  try {writeSaved(id,readings)}
  catch(err){
    if(before===null)localStorage.removeItem(libraryKey)
    else localStorage.setItem(libraryKey,before)
    throw err
  }
  if(project.selection)setDraft(id,project.selection)
  return next
}

export function edition(p:CaseToolsProps){return p.assetUrl('atlas/open/manifest.json.gz')}
export function capture(p:CaseToolsProps,id:string,file?:Imported):Project {
  const map=p.engine.map
  const {lng:lon,lat}=map.getCenter().wrap()
  const lib=readLibrary()
  const query=new URLSearchParams(location.search)
  const dateView=p.dateView?.()
  return check({
    id,name:p.entry.name||p.entry.id,schema:projectSchema,edition:edition(p),source:p.entry.source,
    created:new Date().toISOString(),
    view:{camera:{lon,lat,bearing:map.getBearing(),zoom:map.getZoom(),pitch:map.getPitch()},
     layers:structuredClone(p.layers),reference:p.reference,reliefLayers:p.reliefLayers,exaggeration:p.exaggeration??1.6,base:query.get('base')==='map'?'map':'satellite',
     basis:p.clockBasis??'capture',time:p.steps.length>1&&Number.isFinite(p.clockMs)?p.clockMs:null,
     step:p.step,timestamp:p.steps[p.step]?.time||null,comparison:query.get('against')||undefined,dateView},
    notes:lib.notes[id]??[],collections:lib.books.filter(b=>b.items.some(i=>i.id===id)).map(b=>b.name),
    measurements:readSaved(id),selection:selection(id),file,
  })
}
