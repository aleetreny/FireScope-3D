// A contiguous byte range from the pinned relief edition, only after both live DEMs fail.
import { assetUrl } from '../../lib/edition'

type Directory = {tiles:Record<string,[number,number,string]>}
let directory:Promise<Directory>|undefined
const tiles=new Map<string,Promise<Blob>>()
function load() {
  if(!directory) directory=fetch(assetUrl('atlas/v2/relief/index.json')).then(async r=>{
    if(!r.ok) throw new Error('Cannot load the relief directory')
    return await r.json() as Directory
  }).catch(e=>{directory=undefined;throw e})
  return directory
}
async function range([start,length,hash]:[number,number,string]) {
  const end=start+length-1
  const r=await fetch(assetUrl('atlas/v2/relief/tiles.bin'),{headers:{Range:'bytes='+start+'-'+end}})
  if(r.status!==206 || !r.headers.get('content-range')?.startsWith('bytes '+start+'-'+end+'/')){
    await r.body?.cancel()
    throw Error('Elevation range unavailable')
  }
  const data=await r.arrayBuffer()
  const digest=await crypto.subtle.digest('SHA-256',data)
  if(data.byteLength!==length || Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')!==hash) throw Error('Damaged elevation tile')
  return new Blob([data],{type:'image/png'})
}
export async function archived(x:number,y:number,z:number,signal:AbortSignal) {
  const {tiles:index}=await load()
  signal.throwIfAborted()
  // Never stretch a globe-scale tile into a local terrain model.
  for(let level=Math.min(14,z);level>=Math.max(0,z-5);level--){
    const scale=2**(z-level)
    const key=level+'/'+Math.floor(x/scale)+'/'+Math.floor(y/scale)
    if(!index[key]) continue
    let task=tiles.get(key)
    if(!task){
      if(tiles.size>=48) tiles.delete(tiles.keys().next().value!)
      task=range(index[key])
      tiles.set(key,task)
      task.catch(()=>{if(tiles.get(key)===task) tiles.delete(key)})
    }
    const blob=await task
    signal.throwIfAborted()
    const bitmap=await createImageBitmap(blob,{colorSpaceConversion:'none',premultiplyAlpha:'none'})
    try {
      if(bitmap.width!==256||bitmap.height!==256) throw Error('Invalid relief encoding')
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=512
      const ctx=canvas.getContext('2d')!
      ctx.imageSmoothingEnabled=false
      const w=256/scale
      ctx.drawImage(bitmap,(x%scale)*w,(y%scale)*w,w,w,0,0,512,512)
      return await createImageBitmap(canvas,{colorSpaceConversion:'none'})
    } finally { bitmap.close() }
  }
  throw Error('No archived elevation for this location at this scale')
}
