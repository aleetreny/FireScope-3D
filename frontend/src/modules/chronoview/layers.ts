// The layers of one side, on whichever map draws it. Every id starts with the side prefix
// (cv-a, cv-b) and is removed on exit. Scenes and extents sit under the relief shading,
// edges and detections above it, as in the case view.
import type { CanvasSource, ExpressionSpecification, GeoJSONSource, Map as MLMap } from 'maplibre-gl'
import type { Box, Point, Step } from '../../atlas/data'
import { polygons } from '../../atlas/map/geo'
import { RAMP, type Hotspot } from '../../atlas/map/engine'

const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
const corners = ([w, s, e, n]: Box): [[number, number], [number, number], [number, number], [number, number]] => [[w, n], [e, n], [e, s], [w, s]]

export interface Extent {
  steps: Pick<Step, 'rings' | 'missing'>[]
  /** indices known at this side's instant, and the latest of them */
  shown: number[]
  front: number
  /** time position of each step on the record's ramp (0–1) */
  ramp: number[]
}
export interface SideDraw {
  scene?: { url?: string; canvas?: HTMLCanvasElement; box: Box }
  extent?: Extent
  raster?: { canvas: HTMLCanvasElement; box: Box }
  heat: Hotspot[]
  at: number
  /** a scene is the subject: extents become outlines over it */
  outline: boolean
}

function hatch() {
  const s = 16, data = new Uint8Array(s * s * 4)
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const k = (y * s + x) * 4, on = (x + y) % 8 < 2
    data[k] = 242; data[k + 1] = 238; data[k + 2] = 222; data[k + 3] = on ? 170 : 30
  }
  return { width: s, height: s, data }
}

export class SideLayers {
  readonly map: MLMap
  readonly id: string
  private scene?: { key: HTMLCanvasElement | string; box: string }
  private raster?: { canvas: HTMLCanvasElement; box: string }
  constructor(map: MLMap, id: string, sketch:GeoJSON.Feature[]=[]) {
    this.map = map
    this.id = id
    const fills = map.getLayer('hills') ? 'hills' : undefined
    const lines = map.getLayer('boundary-state') ? 'boundary-state' : undefined
    const p = id + '-'
    map.addImage(p + 'hatch', hatch(), { pixelRatio: 2 })
    for (const src of ['ext', 'gap', 'edge', 'heat']) map.addSource(p + src, { type: 'geojson', data: empty })
    const ramp: ExpressionSpecification = ['interpolate', ['linear'], ['get', 'f'], ...RAMP.flat()]
    map.addLayer({ id: p + 'fill', type: 'fill', source: p + 'ext', paint: { 'fill-color': ramp, 'fill-opacity': 0.62, 'fill-antialias': true } }, fills)
    map.addLayer({ id: p + 'gap', type: 'fill', source: p + 'gap', paint: { 'fill-pattern': p + 'hatch', 'fill-opacity': 0.9 } }, fills)
    map.addLayer({ id: p + 'older', type: 'line', source: p + 'ext', filter: ['!=', ['get', 'front'], true], paint: { 'line-color': '#ffd9a0', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.4, 14, 1], 'line-opacity': 0.55 } }, lines)
    map.addLayer({ id: p + 'casing', type: 'line', source: p + 'edge', layout: { 'line-join': 'round' }, paint: { 'line-color': '#26231f', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2.6, 14, 4.4], 'line-opacity': 0.85 } }, lines)
    map.addLayer({ id: p + 'edge', type: 'line', source: p + 'edge', layout: { 'line-join': 'round' }, paint: { 'line-color': '#ffe7b5', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1, 14, 2.2] } }, lines)
    const age: ExpressionSpecification = ['get', 'age']
    map.addLayer({
      id: p + 'heat', type: 'circle', source: p + 'heat',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 2.2, 14, 6],
        'circle-color': ['interpolate', ['linear'], age, 0, '#fff3b0', 6, '#ffb02e', 24, '#e0461c', 72, '#5a2614'],
        'circle-opacity': ['interpolate', ['linear'], age, 0, 1, 72, 0.6],
        'circle-stroke-color': '#26231f', 'circle-stroke-width': 0.6,
        'circle-pitch-alignment': 'viewport', 'circle-pitch-scale': 'viewport',
      },
    }, lines)
    if(sketch.length){
      map.addSource(p+'selection',{type:'geojson',data:{type:'FeatureCollection',features:sketch}})
      for(const [suffix,width,color] of [['outline',5,'#173137'],['detail',2,'#7affff']] as const)
        map.addLayer({id:p+suffix,type:'line',source:p+'selection',paint:{'line-color':color,'line-width':width}})
      map.addLayer({id:p+'pin',type:'circle',source:p+'selection',filter:['==',['geometry-type'],'Point'],
        paint:{'circle-radius':5,'circle-color':'#7affff','circle-stroke-color':'#173137','circle-stroke-width':2}})
    }
  }
  private before(layer: string) {
    const order = this.map.getLayersOrder()
    return order.find(l => l === this.id + '-' + layer)
  }
  private setScene(scene: SideDraw['scene']) {
    const map = this.map, p = this.id + '-'
    const key = scene ? scene.canvas ?? scene.url! : undefined
    const box = scene ? scene.box.join(',') : ''
    if (this.scene && (!scene || this.scene.key !== key || this.scene.box !== box)) {
      for (const l of [p + 'scene', p + 'dim']) if (map.getLayer(l)) map.removeLayer(l)
      if (map.getSource(p + 'scene')) map.removeSource(p + 'scene')
      this.scene = undefined
    }
    if (!scene || this.scene) return
    const at = this.before('raster') ?? this.before('fill')
    // The exterior is darkened so the edge of the acquisition is never read as a change.
    map.addLayer({ id: p + 'dim', type: 'background', paint: { 'background-color': '#101722', 'background-opacity': 0.5 } }, at)
    if (scene.canvas) map.addSource(p + 'scene', { type: 'canvas', canvas: scene.canvas, coordinates: corners(scene.box), animate: false })
    else map.addSource(p + 'scene', { type: 'image', url: scene.url!, coordinates: corners(scene.box) })
    map.addLayer({ id: p + 'scene', type: 'raster', source: p + 'scene', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, at)
    this.scene = { key: key!, box }
  }
  private setRaster(raster: SideDraw['raster'], outline: boolean) {
    const map = this.map, p = this.id + '-'
    const box = raster ? raster.box.join(',') : ''
    if (this.raster && (!raster || this.raster.canvas !== raster.canvas || this.raster.box !== box)) {
      if (map.getLayer(p + 'raster')) map.removeLayer(p + 'raster')
      if (map.getSource(p + 'raster')) map.removeSource(p + 'raster')
      this.raster = undefined
    }
    if (raster && !this.raster) {
      map.addSource(p + 'raster', { type: 'canvas', canvas: raster.canvas, coordinates: corners(raster.box), animate: false })
      map.addLayer({ id: p + 'raster', type: 'raster', source: p + 'raster', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'nearest' } }, this.before('fill'))
      this.raster = { canvas: raster.canvas, box }
    }
    if (raster) {
      map.setPaintProperty(p + 'raster', 'raster-opacity', outline ? 0.38 : 0.8)
      const src = map.getSource(p + 'raster') as CanvasSource | undefined
      src?.play()
      src?.pause()
    }
  }
  draw(d: SideDraw) {
    const map = this.map, p = this.id + '-'
    this.setScene(d.scene)
    this.setRaster(d.raster, d.outline)
    const fills: GeoJSON.Feature[] = [], edges: GeoJSON.Feature[] = [], gaps: GeoJSON.Feature[] = []
    const ext = d.extent
    if (ext) {
      for (const i of ext.shown) {
        const polys = polygons(ext.steps[i].rings as Point[][])
        if (polys.length) fills.push({ type: 'Feature', properties: { f: ext.ramp[i] ?? 1, front: i === ext.front }, geometry: { type: 'MultiPolygon', coordinates: polys } })
      }
      const front = ext.steps[ext.front]
      if (front) {
        for (const poly of polygons(front.rings as Point[][])) edges.push({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: poly } })
        if (!d.outline) for (const poly of polygons((front.missing ?? []) as Point[][])) gaps.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: poly } })
      }
    }
    ;(map.getSource(p + 'ext') as GeoJSONSource).setData({ type: 'FeatureCollection', features: fills })
    ;(map.getSource(p + 'edge') as GeoJSONSource).setData({ type: 'FeatureCollection', features: edges })
    ;(map.getSource(p + 'gap') as GeoJSONSource).setData({ type: 'FeatureCollection', features: gaps })
    map.setPaintProperty(p + 'fill', 'fill-opacity', d.outline ? 0 : 0.62)
    map.setLayoutProperty(p + 'older', 'visibility', d.outline ? 'none' : 'visible')
    const H = 3_600_000
    ;(map.getSource(p + 'heat') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: d.heat.map(h => ({ type: 'Feature', properties: { age: Math.max(0, (d.at - Date.parse(h.time)) / H) }, geometry: { type: 'Point', coordinates: [h.lon, h.lat] } })),
    })
  }
  remove() {
    const map = this.map, p = this.id + '-'
    if (!map.style) return
    for (const l of map.getLayersOrder()) if (l.startsWith(p)) map.removeLayer(l)
    for (const s of ['ext', 'gap', 'edge', 'heat', 'scene', 'raster', 'selection']) if (map.getSource(p + s)) map.removeSource(p + s)
    if (map.hasImage(p + 'hatch')) map.removeImage(p + 'hatch')
    this.scene = this.raster = undefined
  }
}
