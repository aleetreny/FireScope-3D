import type {CaseToolsProps, Locale} from '../../contracts/atlasV2'
import type {Point} from '../../atlas/data'
import { translate } from '../../i18n/field.ts'
import {invalid} from './geometry.ts'

export const modes = {
  profile:'line', point:'point', length:'line', area:'polygon', zone:'polygon',
  sectors:'polygon', dates:'polygon', near:'point', surface:'polygon', sight:'point',
} as const
export type Instrument = keyof typeof modes
export function instruments(locale:Locale): Record<Instrument,string>{
  const t=translate(locale)
  return {
    profile:t('Pendiente y perfil','Slope and profile','Declive e perfil'),
    point:t('¿Qué hay aquí?','What is here?','O que há aqui?'),
    length:t('Distancia por el terreno','Ground distance','Distância no terreno'),
    area:t('Área y perímetro','Area and perimeter','Área e perímetro'),
    zone:t('Estudiar una zona','Study an area','Estudar uma zona'),
    sectors:t('Comparar dos zonas','Compare two areas','Comparar duas zonas'),
    dates:t('Cambio entre mapas','Change between maps','Mudança entre mapas'),
    near:t('Distancias a lugares','Nearby features','Distâncias a locais'),
    surface:t('Superficie en ladera','Sloping surface','Superfície na encosta'),
    sight:t('¿Qué se ve desde aquí?','What is visible here?','O que se vê daqui?')
  }
}
export type Drawing = {
  mode:Instrument; points:Point[]; second:Point[]
  height:number; target:number; radius:number; start:number; end:number
}
export type Measurement=Drawing & {uid:string;name:string;created:string;result:unknown}
export function recordKey({entry}:Pick<CaseToolsProps,'entry'>){
  return [entry.collection,entry.year,entry.id].join('/')
}
export function draft(mode:Instrument='profile'):Drawing {
  return {mode,points:[],second:[],height:1.7,target:0,radius:500,start:-1,end:-1}
}
// Preserve the editor's continuous, date-line crossing path in memory, but
// serialize coordinates in conventional EPSG:4326 ranges for interchange.
export function canonical(d:Drawing):Drawing {
  const path=(vertices:Point[])=>vertices.map(([x,y]):Point=>[Math.abs(x)<=180?x:x-360*Math.floor((x+180)/360),y])
  return {...d,points:path(d.points),second:path(d.second)}
}
export function validDrawing(d:Drawing){
  if(!d || !Object.prototype.hasOwnProperty.call(modes,d.mode) || ![d.height,d.target,d.radius,d.start,d.end].every(Number.isFinite))return false
  if(d.height<0||d.target<0||d.height>10000||d.target>10000||d.radius<1||d.radius>25000||!Number.isInteger(d.start)||!Number.isInteger(d.end))return false
  return [d.points,d.second].every((path,index)=>{
    if(!Array.isArray(path)||path.length>512)return false
    if(index===1&&d.mode!=='sectors')return !path.length
    if(!path.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90))return false
    return modes[d.mode]==='point'?path.length===1:!invalid(path,modes[d.mode]==='polygon')
  })
}
const prefix='fireline.measure.v1/'
export function readSaved(id:string):Measurement[]{
  const list=JSON.parse(localStorage.getItem(prefix+id)??'[]')
  if(!Array.isArray(list)||list.some(m=>!validDrawing(m)||typeof m.uid!=='string'||typeof m.name!=='string'))throw Error('Invalid measurements')
  return list
}
export function writeSaved(id:string,list:Measurement[]){
  if(list.some(d=>!validDrawing(d)))throw Error('Invalid measurements')
  localStorage.setItem(prefix+id,JSON.stringify(list))
}

// Private navigation within this tab. Never put a local id or coordinates in a URL.
let recalled:{key:string;measurement:Measurement}|undefined
export function openSaved(key:string,measurement:Measurement){ recalled={key,measurement} }
export function selectedMeasurement(key:string){return recalled?.key===key?recalled.measurement:undefined}
export function clearSelection(){recalled=undefined}
