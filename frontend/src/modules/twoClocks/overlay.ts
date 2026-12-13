import type { Engine } from '../../atlas/map/engine'
import type { Area, Product } from './clock'
import { paint } from './clock'

// A pre-existing final perimeter, imagery, particles or thermal points can give
// away information even before our first delivery. Restore the case on exit.
export function isolate(engine: Engine) {
  const { map } = engine
  const saved = new Map<string, 'visible' | 'none' | undefined>()
  let fx = engine.fx.enabled
  let changing = false
  function hide() {
    if (changing) return
    changing = true
    try {
      if (engine.fx.enabled) {
        fx = true
        engine.setFx(false)
      }
      for (const id of map.getLayersOrder()) {
        if (!/^(case-|sel-|replay-|event-|scar-|hover-ring|sat$|pnoa$)/.test(id) || id.startsWith('case-fx-')) continue
        const visibility = map.getLayoutProperty(id, 'visibility') as 'visible' | 'none' | undefined
        if (visibility !== 'none') {
          saved.set(id, visibility)
          map.setLayoutProperty(id, 'visibility', 'none')
        }
      }
    } finally {
      changing = false
    }
  }
  hide()
  map.on('styledata', hide)
  return () => {
    map.off('styledata', hide)
    for (const [id, value] of saved) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', value ?? 'visible')
    if (fx && map.getLayer('case-scar')) engine.setFx(true)
  }
}

const id = 'v2-clocks'
export function show(engine: Engine, image: HTMLImageElement, item: Product, delta: boolean, focus: number | null) {
  const { map } = engine
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(image, 0, 0)
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height)
  paint(frame.data, delta, focus)
  ctx.putImageData(frame, 0, 0)
  const [w, s, e, n] = item.box
  const clear = () => {
    if (map.getLayer(id)) map.removeLayer(id)
    if (map.getSource(id)) map.removeSource(id)
  }
  try {
    map.addSource(id, {
      type: 'canvas',
      canvas,
      animate: false,
      coordinates: [
        [w, n],
        [e, n],
        [e, s],
        [w, s],
      ],
    })
    map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-resampling': 'nearest', 'raster-fade-duration': 0 } })
  } catch (e) {
    clear()
    throw e
  }
  return clear
}

// The archive starts with the locations in this edition. Do not select an
// unrelated product merely because it is first in the list or close by.
export function showIndex(engine: Engine, areas: Area[], choose:(id:string)=>void) {
  const {map}=engine
  const id='copernicus-zones'
  map.addSource(id,{type:'geojson',data:{type:'FeatureCollection',features:areas.map(a=>({
    type:'Feature',properties:{zone:a.id},geometry:{type:'Point',coordinates:[a.lon,a.lat]},
  }))}})
  map.addLayer({id,source:id,type:'circle',paint:{
    'circle-radius':6,'circle-color':'#ae3518','circle-stroke-width':1.5,'circle-stroke-color':'#fffaf0',
  }})
  const click=(e:import('maplibre-gl').MapLayerMouseEvent)=>{
    const zone=e.features?.[0]?.properties.zone
    if (typeof zone==='string') choose(zone)
  }
  const enter=()=>{map.getCanvas().style.cursor='pointer'}
  const leave=()=>{map.getCanvas().style.cursor=''}
  map.on('click',id,click)
  map.on('mouseenter',id,enter)
  map.on('mouseleave',id,leave)
  return ()=>{
    map.off('click',id,click)
    map.off('mouseenter',id,enter)
    map.off('mouseleave',id,leave)
    leave()
    if(map.getLayer(id))map.removeLayer(id)
    if(map.getSource(id))map.removeSource(id)
  }
}
