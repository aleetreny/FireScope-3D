import type {Box} from '../../atlas/data'
import { terrainTile, regionalLimit } from '../../atlas/map/elevation'
import {reconstruct,studyWindow,tilePlan} from './window'
import type {Grid} from './terrain'

// Keep the exact same local grid when moving between profile, survey and export.
const cache = new Map<string, Grid>()
export async function localGrid(frame: Box, signal: AbortSignal) {
  const key=frame.join(',')
  const saved = cache.get(key)
  if(saved) return saved
  const box=studyWindow(frame)
  const max = regionalLimit((frame[0]+frame[2])/2,(frame[1]+frame[3])/2)
  for(const source of ['Mapterhorn','AWS Terrain Tiles'] as const){
    const size=source==='Mapterhorn'?512:256
    let ceiling=source==='Mapterhorn'?max:14
    while(ceiling>=0){
      signal.throwIfAborted()
      const plan=tilePlan(box,size,ceiling)
      const controller=new AbortController()
      const abort=()=>controller.abort()
      signal.addEventListener('abort',abort,{once:true})
      try {
        const grid=await reconstruct(plan,source,async(x,y,z)=>{
          const bitmap=await terrainTile(source,x,y,z,controller.signal)
          try{
            const c=document.createElement('canvas')
            c.width=c.height=size
            const g=c.getContext('2d')!
            g.drawImage(bitmap,0,0)
            return g.getImageData(0,0,size,size).data
          }finally{bitmap.close()}
        })
        signal.throwIfAborted()
        if(cache.size>=4)cache.delete(cache.keys().next().value!)
        cache.set(key,grid)
        return grid
      }catch(e){
        signal.throwIfAborted()
        if(!(e instanceof RangeError) || plan.zoom<=12) break
        ceiling=plan.zoom-1
      }finally{signal.removeEventListener('abort',abort);abort()}
    }
  }
  throw Error('No complete measurement window')
}
