import { useState,useEffect } from 'react'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import { labUrl, type Box, type Point } from '../../atlas/data'
import { COVER } from '../../atlas/map/raster'
import type { Pixels } from './analysis'
import {completeSequence} from './support'
import { nearest } from './analysis'
import { inside } from '../../atlas/map/geo'

async function field(url:string, box:Box, cover:boolean, signal:AbortSignal):Promise<Pixels>{
  const res=await fetch(url,{signal})
  if(!res.ok)throw Error('Missing raster')
  const bitmap=await createImageBitmap(await res.blob(),{colorSpaceConversion:'none',premultiplyAlpha:'none'})
  const cols=bitmap.width,rows=bitmap.height
  try {
    const canvas=document.createElement('canvas')
    canvas.width=cols;canvas.height=rows
    const ctx=canvas.getContext('2d')!
    ctx.drawImage(bitmap,0,0)
    const pixels=ctx.getImageData(0,0,cols,rows).data
    const data=new Uint8Array(cols*rows)
    for(let j=0;j<data.length;j++){
      const i=j*4
      if(pixels[i+3]===255&&(!cover||COVER[pixels[i]]))data[j]=pixels[i]
    }
    return {data,box,rows,cols}
  } finally {bitmap.close()}
}

type Fields={cover?:Pixels;spectral?:Pixels;failed?:boolean}
const empty:Fields={}
export function useFields(p:CaseToolsProps, active:boolean){
  const [data,set]=useState<{key:string;value:Fields}>()
  const id=p.entry.id, box=p.context?.bbox
  const land=active&&!!p.images?.land
  const dnbr=active&&!!p.images?.dnbr&&completeSequence(p)
  const key=id+'/'+land+'/'+dnbr
  useEffect(()=>{
    if(!box||!(land||dnbr))return
    const c=new AbortController()
    const value:Fields={}
    Promise.all((['cover','spectral'] as const).map(async name=>{
      const cover=name==='cover'
      if(!(cover?land:dnbr))return
      try {value[name]=await field(labUrl(id,cover?'landcover.png':'dnbr.png'),box,cover,c.signal)}
      catch {value.failed=true}
    })).then(()=>{if(!c.signal.aborted)set({key,value})})
    return ()=>c.abort()
  },[key,id,box,land,dnbr])
  return !box||!(land||dnbr)?empty:data?.key===key?data.value:undefined
}

export function proximity(p:CaseToolsProps,point:Point){
  const map=p.engine.map
  return (['transportation','waterway','building','place'] as const).map(key=>{
    let closest:ReturnType<typeof nearest>=null,name=''
    if(map.getSource('omt'))for(const f of map.querySourceFeatures('omt',{sourceLayer:key})){
      const kind=f.properties?.class
      if(key==='transportation'&&!['motorway','trunk','primary','secondary','tertiary','minor','service','residential','unclassified','track'].includes(kind))continue
      if(key==='place'&&!['city','town','village','hamlet'].includes(kind))continue
      const g=f.geometry
      if(g.type==='GeometryCollection')continue
      const paths=(g.type==='MultiPolygon'?g.coordinates.flat():g.type==='Point'?[[g.coordinates]]:
        g.type==='LineString'?[g.coordinates]:g.type==='MultiPoint'?g.coordinates.map(q=>[q]):g.coordinates) as Point[][]
      const candidate=key==='building'&&inside(point,paths)?{point,metres:0}:nearest(point,paths)
      if(candidate&&(!closest||candidate.metres<closest.metres)){
        closest=candidate
        name=String(f.properties?.name || f.properties?.ref || '')
      }
    }
    return {key,closest,name}
  })
}
