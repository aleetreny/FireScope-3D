import type { Box, Point } from '../data'
import type { Engine } from './engine'

/**
 * Fit both mapped shapes in the space between the comparison key and controls.
 * The basemap source, the outline and the final height of the key settle at
 * different times. Never chase a user gesture with an automatic camera move.
 */
export function frameComparison(engine: Engine, key: HTMLElement, bounds: Box, point?: Point) {
  const map=engine.map
  const container=map.getContainer()
  const stage=container.closest('.fa-stage')
  const controls=stage?.querySelector<HTMLElement>('.fa-ctl')
  const original=engine.insets
  const box:Box=[...bounds]
  // Some linked reports are more than 200 km away. Don't shrink the
  // comparison to a dot to include a distant report.
  if(point && point[0]>=box[0]-(box[2]-box[0]) && point[0]<=box[2]+(box[2]-box[0])
    && point[1]>=box[1]-(box[3]-box[1]) && point[1]<=box[3]+(box[3]-box[1])) {
    box[0]=Math.min(box[0],point[0])
    box[1]=Math.min(box[1],point[1])
    box[2]=Math.max(box[2],point[0])
    box[3]=Math.max(box[3],point[1])
  }
  let pending=0, userMoved=false, lastSize=''
  const adjust = () => {
    if(userMoved || map.isMoving() || !key.offsetHeight) return
    const {top,bottom}=engine.insets
    const width=container.clientWidth, height=container.clientHeight
    const lo=top+13, hi=height-bottom-13
    if(hi-lo<48 || width<64) return
    // At high pitch, screen space is not linear in either axis. Reproject
    // after each correction and after the DEM arrives, with a bounded loop.
    for(let i=0;i<5;i++) {
      let x0=Infinity, x1=-Infinity, y0=Infinity, y1=-Infinity
      for(let x=0;x<=6;x++) for(let y=0;y<=6;y++) {
        const p=map.project([box[0]+(box[2]-box[0])*x/6,box[1]+(box[3]-box[1])*y/6])
        x0=Math.min(x0,p.x); x1=Math.max(x1,p.x)
        y0=Math.min(y0,p.y); y1=Math.max(y1,p.y)
      }
      if(!Number.isFinite(x0+x1+y0+y1)) return
      const scale=Math.min((hi-lo)/Math.max(1,y1-y0),(width-32)/Math.max(1,x1-x0))
      if(scale<1) {
        map.jumpTo({zoom:map.getZoom()+Math.log2(Math.max(.45,scale*.93))})
        continue
      }
      const dx=(x0+x1-width)/2, dy=(y0+y1-lo-hi)/2
      if(Math.abs(dx)<3 && Math.abs(dy)<3) return
      map.panBy([dx,dy],{duration:0})
    }
  }
  // At a steep pitch the first DEM can lift a previously flat outline under
  // the key. Don't wait for imagery, labels and the rest of the map to idle.
  // A DEM tile becomes queryable before the next render. Reproject at the
  // data event so the first raised frame and the map key stay in sync.
  const onTerrain=({sourceId}:{sourceId?:string})=>{
    if(sourceId==='dem') firstElevation()
  }
  const stopWatching=()=>{
    map.off('sourcedata',onTerrain)
    map.off('render',firstElevation)
  }
  const firstElevation=()=>{
    if(userMoved || !map.terrain) {
      stopWatching()
      return
    }
    if(map.isMoving() || map.terrain.getDrawnElevationForLngLat(map.getCenter())===undefined) return
    stopWatching()
    adjust()
  }
  const fit = (force=false) => {
    if(!key.offsetHeight) return
    const area=container.getBoundingClientRect()
    const top=Math.ceil(key.getBoundingClientRect().bottom-area.top)
    const bottom=Math.max(original.bottom,controls ? Math.ceil(area.bottom-controls.getBoundingClientRect().top) : 0)
    const size=[area.width,area.height,top,bottom].join('/')
    if(!force && lastSize===size) return
    lastSize=size
    engine.setInsets({top,bottom,left:0,right:0})
    if(userMoved && !force) return
    userMoved=false
    engine.flyToBox(box,{extra:14,maxZoom:16,duration:0})
    adjust()
    stopWatching()
    if(map.terrain && map.terrain.getDrawnElevationForLngLat(map.getCenter())===undefined) {
      map.on('sourcedata',onTerrain)
      map.on('render',firstElevation)
    }
    map.off('idle',adjust)
    map.once('idle',adjust)
  }
  const gesture=()=>{userMoved=true}
  const resize=()=>{
    cancelAnimationFrame(pending)
    pending=requestAnimationFrame(()=>fit())
  }
  const observer=new ResizeObserver(resize)
  observer.observe(container)
  observer.observe(key)
  if(controls) observer.observe(controls)
  const button=()=>fit(true)
  engine.comparisonFrame=button
  container.addEventListener('pointerdown',gesture)
  container.addEventListener('wheel',gesture)
  fit()
  return ()=>{
    observer.disconnect()
    cancelAnimationFrame(pending)
    stopWatching()
    map.off('idle',adjust)
    container.removeEventListener('pointerdown',gesture)
    container.removeEventListener('wheel',gesture)
    if(engine.comparisonFrame===button) {
      engine.comparisonFrame=undefined
      engine.setInsets(original)
    }
  }
}
