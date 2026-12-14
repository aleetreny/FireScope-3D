// Geometries remain private to the current tab. Reuse the draft on both maps,
// but never derive a geometry from a URL or from another record.
import {canonical, modes, validDrawing, type Drawing} from './measurements.ts'
import {local} from './geometry.ts'

export type Draft = Drawing & {name?:string}
const active=new Map<string,Draft>()
const byMode=new Map<string,Draft>()
function remember(slot:Map<string,Draft>, key:string, next:Draft) {
  slot.delete(key)
  if(slot.size>=64)slot.delete(slot.keys().next().value!)
  slot.set(key,next)
}
export function setDraft(key:string, next:Draft){
  remember(active,key,next)
  remember(byMode,key+'/'+next.mode,next)
}
export function getDraft(key:string,mode?:Drawing['mode']){
  return mode ? byMode.get(key+'/'+mode) : active.get(key)
}
export function selection(key:string){
  const item=getDraft(key)
  if(!item)return
  const {mode,points,second,height,target,radius,start,end}=canonical(item)
  const drawing={mode,points,second,height,target,radius,start,end}
  return validDrawing(drawing) ? drawing : undefined
}
export function sketch(d?:Drawing):GeoJSON.Feature[]{
  if(!d)return []
  return [d.points,d.second].filter(path=>path.length).map((path,i)=>{
    const line=local(path)
    const geometry:GeoJSON.Geometry=modes[d.mode]==='point'?{type:'Point',coordinates:line[0]}:
      {type:'LineString',coordinates:modes[d.mode]==='polygon'?[...line,line[0]]:line}
    return {type:'Feature',geometry,properties:{sector:i}}
  })
}
