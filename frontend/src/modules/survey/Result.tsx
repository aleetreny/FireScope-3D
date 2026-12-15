import {useEvidence} from '../../citation/context'
import {useMemo, useState, useEffect, type ReactNode} from 'react'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import type {Point} from '../../atlas/data'
import { Marker } from 'maplibre-gl'
import { weatherAt } from '../../atlas/caseFormat'
import {COVER} from '../../atlas/map/raster'
import { measurementNumber,translate } from '../../i18n/field'
import { gridLabel, gridSpacing, type Grid } from '../twin3d/terrain'
import { useOverlay } from '../twin3d/overlay'
import { area,traversal,local } from './geometry'
import { frameAt } from './support'
import { type Drawing, modes } from './measurements'
import { proximity,useFields } from './inputs'
import { inspect, viewshed, zone, type Reading } from './analysis'
import {fieldTime} from '../proTools/records'

type Props={p:CaseToolsProps;grid?:Grid|null; d:Drawing; children:(value:unknown)=>ReactNode}
function row(name:string,value:string){
  return <div className="fs-row" key={name}><dt>{name}</dt><dd>{value}</dd></div>
}
function SectorLabels({map,points,second}:{map:Props['p']['engine']['map'];points:Point[];second:Point[]}){
  useEffect(()=>{
    if(!second.length)return
    const pins=[points,second].map((ring,i)=>{
      const el=document.createElement('span')
      el.className='fs-sector-name'
      el.textContent=i?'B':'A'
      return new Marker({element:el,anchor:'bottom',offset:[0,-5]}).setLngLat(ring[0]).addTo(map)
    })
    return ()=>{for(const k of pins)k.remove()}
  },[map,points,second])
  return null
}
function footprint(points:Point[],label:string):GeoJSON.Feature{
  points=local(points)
  return {type:'Feature',geometry:{type:'Polygon',coordinates:[[...points,points[0]]]},properties:{label}}
}

function SightLayer({map,data}:{map:CaseToolsProps['engine']['map']; data:ReturnType<typeof viewshed>}) {
  useEffect(()=>{
    if(!data)return
    const id='field-visibility'
    map.addSource(id,{type:'geojson',data:{type:'FeatureCollection',features:[data.visible,data.hidden].map((coordinates,i)=>({
      type:'Feature',properties:{visible:i===0},geometry:{type:'MultiPoint',coordinates}
    }))}})
    map.addLayer({id,type:'circle',source:id,paint:{
      'circle-radius':['case',['get','visible'],2.5,1.3],
      'circle-color':['case',['get','visible'],'#fff7ba','#452431'],'circle-opacity':.65
    }})
    return ()=>{if(map.getLayer(id))map.removeLayer(id);if(map.getSource(id))map.removeSource(id)}
  },[map,data])
  return null
}

export function Result({p,grid,d,children}:Props){
  const {locale,engine:{map}}=p, t=translate(locale)
  const {points,mode,second}=d
  const pt=points[0]
  const useZone=['zone','sectors','dates','surface'].includes(mode)
  const fields=useFields(p,useZone||mode==='point')
  const [iteration,refresh]=useState(0)
  const wx=p.context?.weather
  const hourly=wx&&p.steps.length>1?weatherAt(p.context,p.clockMs):null
  const reading:Reading=useMemo(()=>{
    const positions=p.thermalPixels??(p.hotspots.length?p.hotspots: p.profile?.firms?.length===0?[]:undefined)
    const detections=positions?.filter(h=>p.steps.length<=1||Date.parse(h.time)<=p.clockMs)
    return {grid,...fields,detections,
      first:mode==='dates'?frameAt(p,d.start):undefined,
      last:useZone||mode==='point'?frameAt(p,mode==='dates'?d.end:p.step):undefined}
  },[grid,fields,mode,p,useZone,d.end,d.start])
  const zones=useMemo(()=>useZone?[zone(points,reading),...(second.length?[zone(second,reading)]:[])]:[],[useZone,reading,points,second])
  const line=modes[mode]==='line'? traversal(points,grid):null
  const info=mode==='point'?inspect(pt,reading):null
  const horizontal=mode==='area'?area(points):null
  const sky=useMemo(()=>mode==='sight'&&grid?viewshed(grid,pt,d.height,d.target,d.radius):null,[mode,grid,pt,d.height,d.target,d.radius])
  const nearby=useMemo(()=>mode==='near'?proximity(p,pt):undefined,[mode,pt,map,iteration]) // eslint-disable-line react-hooks/exhaustive-deps
  const highlights=useMemo(()=>{
    const features:GeoJSON.Feature[]=[]
    if(second.length)features.push(footprint(points,'A'))
    for(const ref of nearby??[])if(ref.closest)features.push({type:'Feature',geometry:{type:'LineString',coordinates:[pt,ref.closest.point]},properties:{}})
    return features
  },[points,second,nearby,pt])
  useOverlay(map,'field-answer', highlights)
  const unit=(v:number|null|undefined,u=' m',n=1)=>v==null||!Number.isFinite(v)?'—':measurementNumber(locale,v,n)+u
  const pct=(v:number|null)=>unit(v===null?null:v*100,' %')
  const ha=(v:number|null)=>v===null?'—':v<10000?unit(v,' m²'):unit(v/10000,' ha',2)
  const altitude=t('Altitud','Elevation','Altitude'), slope=t('Pendiente','Slope','Declive')
  const measure=t('Superficie horizontal','Horizontal area','Área horizontal')
  const surface=t('Sobre la ladera','On the slope','Na encosta')
  const names=[
    t('Carretera o pista','Road or track','Estrada ou caminho'),t('Cauce','Waterway','Curso de água'),
    t('Edificio','Building','Edifício'),t('Población','Settlement','Povoação')]
  const covers=t('Árboles|Matorral|Pastos|Cultivos|Edificado|Suelo desnudo|Nieve|Agua|Humedal|Manglar|Musgos','Trees|Shrubland|Grass|Crops|Built-up|Bare land|Snow|Water|Wetland|Mangrove|Moss','Árvores|Mato|Pastos|Culturas|Edificado|Solo nu|Neve|Água|Zona húmida|Mangue|Musgos').split('|')
  const cover=(v:number)=>covers[Object.keys(COVER).indexOf(String(v))]??'—'
  const unavailable=t('Sin dato','No reading','Sem dado')
  const weather=wx&&hourly?{...hourly,time:new Date(hourly.time).toISOString(),lat:wx.lat,lon:wx.lon,source:'ERA5 / Open-Meteo',url:wx.url,units:{temp:'°C',rh:'%',wind:'km/h',dir:'degrees',rain:'mm'}}:null
  const payload={edition:p.assetUrl('atlas/open/manifest.json.gz'),collection:p.entry.collection,year:p.entry.year,weather,caseId:p.entry.id,asOf:fieldTime(p),clock:p.clockBasis,crs:'EPSG:4326',source:p.entry.source,url:p.entry.url,license:p.entry.license,dem:grid?{provider:gridLabel(grid),extent:grid.box,spacingM:gridSpacing(grid)}:null,
    fields:{cover:fields?.cover?'ESA WorldCover 2021':null,dnbr:fields?.spectral?p.spectral:null,heat:reading.detections?'NASA FIRMS':null},
    dates:[reading.first,reading.last].map(s=>s?{time:s.time,delivered:s.delivered,source:s.source}:null),
    method:'Fireline survey v1',methods:{
      geometry:'WGS84 inverse geodesic. Polygon area integrates the ellipsoid along geographic coordinate edges.',
      elevation:grid?'Bilinear elevation. Four-vertex gradient per cell. No display exaggeration. Vertical accuracy unspecified.':null,
      zone:useZone?'128 x 128 cell centres, weighted by cosine latitude. Means exclude missing values. Terrain area requires full coverage.':null,
      change:mode==='dates'?'Gain and loss on common known outlines only. Gaps only where explicitly encoded. Coverage is not fire arrival.':null,
      proximity:nearby?'OSM via OpenFreeMap. Direct distance to loaded vector geometry, not a network route.':null,
      visibility:sky?'180 rays, spherical curvature R=6371008.8 m. No atmospheric refraction or explicit obstacle heights.':null
    },units:{area:'m²',length:'m',angles:'degrees',coordinates:'longitude,latitude'},line,info,horizontal,perimeter:horizontal?traversal([...points,pt]).plan:null,zones,nearby,visibility:sky?{visible:sky.visible.length,hidden:sky.hidden.length,missing:sky.missing,step:sky.step,rays:sky.rays}:null}
  const [a,b]=zones
  const delta=a&&b&&a.terrainFraction===1&&b.terrainFraction===1&&a.slope!=null&&b.slope!=null?b.slope-a.slope:null
  const summary=mode==='sectors'?(delta===null?t('Faltan alturas para comparar las dos zonas.','Some elevations are missing. The areas cannot be compared.','Faltam altitudes para comparar as zonas.'):
    Math.abs(delta)<.05?t('Las dos pendientes coinciden al redondear la diferencia a 0,1°.','The slope difference rounds to 0.0°.','A diferença de declive arredonda a 0,0°.'):
    t('La zona '+(delta>0?'B':'A')+' tiene '+unit(Math.abs(delta),'°')+' más de pendiente media.','Area '+(delta>0?'B':'A')+' is '+unit(Math.abs(delta),'°')+' steeper on average.','A zona '+(delta>0?'B':'A')+' tem mais '+unit(Math.abs(delta),'°')+' de declive médio.')):
    mode==='dates'&&a?.comparison?.gain!=null?t('El contorno incorpora ','The outline adds ','O perímetro incorpora ')+ha(a.comparison.gain)+t(' en la parte común.',' in the common area.',' na área comum.'):
    mode==='surface'&&a?.surface!=null?t('El desnivel añade ','Terrain adds ','O declive acrescenta ')+ha(Math.max(0,a.surface-a.planar))+t(' a la superficie horizontal.',' to the horizontal area.',' à área horizontal.'):
    mode==='zone'&&a?.inside!=null?ha(a.inside)+t(' de tu zona quedan dentro del contorno.',' of your area falls inside the outline.',' da sua zona ficam dentro do perímetro.'):
    null
  useEvidence(()=>({
    lines:[payload.method+' · '+mode+' · WGS84',payload.dem && payload.dem.provider+' · ≈ '+payload.dem.spacingM+' m',
      ...(mode==='dates'?payload.dates.map(d=>d?.time):[]),summary,
      line && 'Horizontal '+unit(line.plan)+' · 3D '+unit(line.surface),
      horizontal!=null?ha(horizontal):null,info && altitude+' '+unit(info.height),useZone?'128 × 128':null,
      ...zones.map((z,i)=>(i?'B':'A')+' · '+ha(z.planar)+' · '+slope+' '+unit(z.slope,'°')),
      payload.fields.cover,payload.fields.heat,payload.fields.dnbr?.source].filter((v):v is string=>!!v),
    coordinates:'EPSG:4326 (lon, lat) · '+JSON.stringify(second.length?[points,second]:points),
  }))
  return <div className="fs-result">
    {summary&&<p className="fs-summary" role="status">{summary}</p>}
    <SectorLabels map={map} points={points} second={second}/>
    <SightLayer map={map} data={sky}/>
    {line&&<>
      <dl>
        {row(t('En horizontal','Horizontal','Na horizontal'),unit(line.plan))}
        {row(t('Con desnivel','Over terrain','Com desnível'),unit(line.surface))}
        {row(t('Subida y bajada','Ascent and descent','Subida e descida'),unit(line.up)+' / '+unit(line.down))}
      </dl>
      <details><summary>{t('Tramo a tramo','By segment','Por troço')}</summary>
        <dl>{line.legs.map((s,i)=>row((i+1)+'–'+(i+2),unit(s.length)+' / '+unit(s.terrain)+' · '+unit(s.slope,'°')))}</dl>
        <small>{t('Horizontal / sobre el terreno · pendiente entre extremos','Horizontal / terrain · end-to-end slope','Horizontal / sobre o terreno · declive entre extremos')}</small>
      </details>
    </>}
    {info&&<dl>
      {row(t('Latitud, longitud','Latitude, longitude','Latitude, longitude'),pt[1].toFixed(5)+', '+pt[0].toFixed(5))}
      {row(altitude,unit(info.height))}
      {row(slope,unit(info.slope?.degrees,'°'))}
      {row(t('Orientación desde el norte','Aspect from north','Exposição desde norte'),unit(info.slope?.aspect,'°'))}
      {row(t('En este contorno','In this outline','Neste perímetro'),info.after===null?unavailable:info.after?t('Dentro','Inside','Dentro'):t('Fuera','Outside','Fora'))}
      {info.cover!=null&&row('WorldCover 2021',cover(info.cover))}
      {info.dnbr!=null&&row(t('Cambio espectral','Spectral change','Mudança espectral')+' · dNBR',unit(info.dnbr,'',2))}
    </dl>}
    {horizontal!==null&&<dl>{row(measure,ha(horizontal))}{row(t('Perímetro','Perimeter','Perímetro'),unit(payload.perimeter))}</dl>}
    {zones.map((z,i)=><div key={i}>
      {zones.length>1&&<h3>{t('Zona','Area','Zona')} {i?'B':'A'}</h3>}
      <dl>
        {row(measure,ha(z.planar))}
        {row(surface,ha(z.surface))}
        {row(t('Altitud media','Mean elevation','Altitude média'),unit(z.height))}
        {row(t('Pendiente media','Mean slope','Declive médio'),unit(z.slope,'°'))}
        {row(t('Con alturas','Elevation coverage','Com altitude'),pct(z.terrainFraction))}
        {mode!=='surface'&&<>
          {row(t('Dentro del contorno','Inside outline','Dentro do perímetro'),ha(z.inside))}
          {z.inside!==null&&row(t('Parte evaluable','Assessed share','Parte avaliada'),pct(z.mappedFraction))}
          {row(t('Focos de esta ficha','Detections in this record','Focos desta ficha'),z.pixels==null?unavailable:String(z.pixels))}
          {z.shared!=null&&z.shared>0&&row(t('También en otras fichas','Also in other records','Também noutras fichas'),String(z.shared))}
          {z.lowConfidence!=null&&z.lowConfidence>0&&row(t('Confianza baja','Low confidence','Confiança baixa'),String(z.lowConfidence))}
          {row(t('Cobertura dominante','Main land cover','Cobertura dominante'),z.dominant==null?unavailable:cover(z.dominant)+' · '+unit(z.dominantPct,' %'))}
          {z.dominant!=null&&row('WorldCover 2021',pct(z.coverFraction))}
          {row('dNBR',z.dnbr===null?unavailable:unit(z.dnbr,'',2)+' · '+pct(z.spectralFraction))}
        </>}
      </dl>
      {z.comparison&&<>
        <dl>
          {row(z.comparison.explicitMask?t('Superficie comparable','Comparable area','Área comparável'):t('Área entre dibujos','Outline comparison area','Área entre desenhos'),ha(z.comparison.common))}
          {row(t('Añadido al contorno','Added to outline','Adicionado ao perímetro'),ha(z.comparison.gain))}
          {row(t('Fuera del nuevo contorno','Removed from outline','Fora do novo perímetro'),ha(z.comparison.loss))}
          {row(t('Nueva cobertura quemada','Burned in new coverage','Queimado em nova cobertura'),ha(z.comparison.newView))}
        </dl>
        <p>{z.comparison.explicitMask?t('Se han descontado los huecos marcados en ambos mapas.','Marked gaps in either map were excluded.','Foram excluídas as lacunas assinaladas nos dois mapas.'):t('Solo se comparan dibujos. Sin máscaras completas no se sabe qué parte se observó de nuevo.','Outlines only. Without complete masks we cannot tell which area was newly observed.','Só se comparam contornos. Sem máscaras completas desconhecemos a nova cobertura.')}</p>
        <small>{t('El cambio puede incluir revisiones. No mide la velocidad del fuego.','Changes may include revisions. They do not measure spread speed.','Pode haver revisões. A mudança não mede a velocidade do fogo.')}</small>
      </>}
      <small>{z.samples} {t('muestras espaciales','spatial samples','amostras espaciais')} · {t('malla de cálculo','analysis grid','grelha de cálculo')} 128 × 128</small>
    </div>)}
    {zones.some(z=>z.pixels!=null)&&<small>{t('FIRMS cuenta detecciones, no incendios. Zonas superpuestas pueden contar el mismo punto.','FIRMS counts detections, not fires. Overlapping areas may count the same point.','FIRMS conta deteções, não incêndios. Zonas sobrepostas podem contar o mesmo ponto.')}</small>}
    {zones.length===2&&<>
      <p>{t('Diferencia de pendiente media (B menos A)','Mean slope difference (B minus A)','Diferença de declive médio (B menos A)')} · {unit(delta,'°')}</p>
      <small>{t('Cada zona tiene su propia malla. El número de muestras interiores depende de la forma, no solo del tamaño.','Each area has its own grid. The number of samples inside depends on shape as well as size.','Cada zona tem a sua própria grelha. O número de amostras interiores depende da forma e do tamanho.')}</small>
    </>}
    {nearby&&<>
     <dl>{nearby.map((item,i)=>row(names[i],item.closest?(item.name+' '+unit(item.closest.metres)):unavailable))}</dl>
     <p>{t('En línea recta a elementos del mapa cargado. Acércate y vuelve a calcular para incluir más detalle. No es una ruta.','Straight lines to features in loaded map tiles. Zoom in and recalculate for more detail. These are not routes.','Em linha reta até elementos do mapa carregado. Aproxime e recalcule para ver mais detalhe. Não é um percurso.')}</p>
     <small>OpenFreeMap · OpenStreetMap</small>
     <button onClick={()=>refresh(n=>n+1)}>{t('Volver a calcular','Recalculate','Recalcular')}</button>
    </>}
    {mode==='sight'&&<>
      {sky?<dl>
        {row(t('Puntos claros · visibles','Light points · visible','Pontos claros · visíveis'),String(sky.visible.length))}
        {row(t('Oscuros · ocultos','Dark · hidden','Escuros · ocultos'),String(sky.hidden.length))}
        {row(t('Sin altura','No height','Sem altura'),String(sky.missing))}
        {row(t('Paso radial','Radial spacing','Passo radial'),unit(sky.step))}
      </dl>:<p>{t('Elige un punto dentro de la malla y un radio mayor que su separación.','Choose a point in the grid and a radius above its spacing.','Escolha um ponto na grelha e um raio maior que o seu espaçamento.')}</p>}
      <small>{t('Visibilidad teórica en 180 direcciones. El modelo puede omitir árboles y edificios.','Theoretical visibility along 180 bearings. The model may omit trees and buildings.','Visibilidade teórica em 180 direções. O modelo pode omitir árvores e edifícios.')}</small>
    </>}
    {mode!=='area'&&mode!=='near'&&<p>{grid? gridLabel(grid):grid===undefined?t('Leyendo el relieve…','Reading terrain…','A ler o relevo…'):t('No se pudo medir la altura.','Could not measure elevation.','Não foi possível medir a altitude.')}</p>}
    {fields?.failed&&<p role="alert">{t('Falló una capa. Se conservan las demás mediciones.','One layer failed. Other readings are retained.','Falhou uma camada. As outras medições mantêm-se.')}</p>}
    <small>{t('El guion indica un dato desconocido. La escala vertical de la vista no afecta al cálculo.','A dash means unknown. Vertical display scale does not affect the calculation.','O traço indica um dado desconhecido. A escala vertical não altera o cálculo.')}</small>
    <details className="fs-source">
      <summary>{t('Fecha, fuentes y método','Time, sources and method','Data, fontes e método')}</summary>
      <p>{p.entry.source} · {payload.asOf??unavailable} {p.steps.length>1?'UTC':''}</p>
      {p.clockBasis==='delivery'&&<p>{t('Corte por entrega de mapas','Map delivery cutoff','Corte por entrega dos mapas')}</p>}
      {payload.dates.map((s,i)=>s&&<p key={i}>{s.source??payload.source} · {s.time}{s.delivered?' · '+t('Entregado','Delivered','Entregue')+' '+s.delivered:''}</p>)}
      <p>{t('Coordenadas WGS84. Horizontales sobre el elipsoide. La altura se interpola entre muestras del modelo y su exactitud local se desconoce.','WGS84 coordinates. Horizontal measures use the ellipsoid. Heights interpolate model samples. Local accuracy is unknown.','Coordenadas WGS84. Medidas horizontais no elipsoide. A altura interpola amostras do modelo. A precisão local é desconhecida.')}</p>
      {useZone&&<p>{t('Las medias usan las muestras disponibles ponderadas por superficie. Para medir en ladera se necesita toda la malla.','Means use available samples weighted by area. Sloping area needs complete elevation coverage.','As médias usam amostras disponíveis ponderadas pela área. A superfície inclinada requer toda a grelha.')}</p>}
      {weather&&<>
        <p>ERA5 · Open-Meteo · {weather.time.slice(0,16).replace('T',' ')} UTC</p>
        <p>{t('Estimación de la celda del incendio','Estimate for the fire’s grid cell','Estimativa da célula do incêndio')} · {weather.lat}°, {weather.lon}°</p>
        <dl>{row(t('Temperatura','Temperature','Temperatura'),unit(weather.temp,' °C'))}
        {row(t('Humedad','Humidity','Humidade'),unit(weather.rh,' %'))}
        {row(t('Viento','Wind','Vento'),unit(weather.wind,' km/h'))}
        {weather.dir!=null&&row(t('Dirección de origen','From','Direção de origem'),unit(weather.dir,'°'))}</dl>
      </>}
    </details>
    {fields&&grid!==undefined&&children(payload)}
  </div>
}
