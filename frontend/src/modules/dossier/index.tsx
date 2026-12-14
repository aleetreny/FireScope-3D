import { Questions } from './Questions'
import { localize } from './absence'
import { methodsLink } from '../../lib/methods'
import { Retrieval } from '../../atlas/Tools'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SECTIONS, type CaseToolsProps, type Dossier, type Locale, type Fact, type SectionId } from '../../contracts/atlasV2'
import { useDossier } from './record'
import { json } from '../../atlas/data'
import { downloadCsv } from '../../lib/ui'
import { Chronology, Monthly, DateNotice } from './Chronology'
import { AreaReference, Landscape, FollowUp, LandCover, coverName, effisCover } from './Context'
import { areaGroup, burnWindows, seriesFor, withArea, withReading, vegetationKeys } from './reading'
import { SeasonalPanel, climateCaption, useClimate } from './SeasonalPanel'
import reference from './area-reference.json'
import burnRegistry from './burn-window.json'
import './style.css'

const words = {
  en: ['Identification','Dates','Area and outline','Terrain','Weather','Vegetation and land use','How it spread','Satellite heat detections','Damage and severity','People and protected areas','Resources and response','After the fire','Documents','Data quality'],
  es: ['Identificación','Fechas','Superficie y contorno','Relieve','Meteorología','Vegetación y uso del suelo','Cómo avanzó','Focos de calor por satélite','Daños y severidad','Población y espacios protegidos','Recursos y respuesta','Después del incendio','Documentos','Calidad de los datos'],
  pt: ['Identificação','Datas','Área e contorno','Relevo','Meteorologia','Vegetação e uso do solo','Como avançou','Focos de calor por satélite','Danos e severidade','População e áreas protegidas','Meios e resposta','Depois do incêndio','Documentos','Qualidade dos dados'],
}
const language=(l:Locale)=>(en:string,es:string,pt:string)=>({en,es,pt})[l]
const readable=(k:string)=>k.replace(/_/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/^./,c=>c.toUpperCase())
// English, Spanish, Portuguese. The Portuguese text is omitted when it equals the Spanish one.
const captions:Record<string,[string,string,string?]>={
  areaGroupN:['Records with positive area','Registros con superficie positiva','Registos com área positiva'],
  areaGroupQ1:['Area · first quartile','Área · primer cuartil','Área · primeiro quartil'],
  areaGroupMedian:['Area · median','Área · mediana'],
  areaGroupQ3:['Area · third quartile','Área · tercer cuartil','Área · terceiro quartil'],
  modisAndFirmsDays:['Days with burning (MODIS) and heat (FIRMS)','Días con quema (MODIS) y focos de calor (FIRMS)','Dias com queima (MODIS) e focos de calor (FIRMS)'],
  modisOnlyDays:['Days with burning only (MODIS)','Días solo con quema (MODIS)','Dias só com queima (MODIS)'],
  firmsOnlyDays:['Days with heat only (FIRMS)','Días solo con focos de calor (FIRMS)','Dias só com focos de calor (FIRMS)'],
  firmsActiveDays:['Days with heat detections','Días con focos de calor','Dias com focos de calor'],
  firmsWindowDays:['Days checked (FIRMS)','Días consultados (FIRMS)','Dias consultados (FIRMS)'],
  viirsValidCentres:['Valid land cells','Celdas terrestres válidas','Células terrestres válidas'],
  viirsBefore:['Burned before the record dates (VIIRS)','Quemado antes de las fechas (VIIRS)','Ardido antes das datas (VIIRS)'],
  viirsWithin:['Burned within the record dates (VIIRS)','Quemado dentro de las fechas (VIIRS)','Ardido dentro das datas (VIIRS)'],
  viirsAfter:['Burned after the record dates (VIIRS)','Quemado después de las fechas (VIIRS)','Ardido depois das datas (VIIRS)'],
  ghsl2020:['Population estimate in the cell (GHSL, 2020)','Población estimada en la celda (GHSL, 2020)','População estimada na célula (GHSL, 2020)'],
  worldpop2020:['Population estimate in the cell (WorldPop, 2020)','Población estimada en la celda (WorldPop, 2020)','População estimada na célula (WorldPop, 2020)'],
  beforeMedianNBR:['NBR before','NBR anterior'],
  afterMedianNBR:['NBR after','NBR posterior'],
  followUpMedianNBR:['NBR follow-up','NBR de seguimiento','NBR de seguimento'],
  footprintMin:['Lowest sampled elevation','Altitud mínima medida','Altitude mínima medida'],
  footprintMax:['Highest sampled elevation','Altitud máxima medida','Altitude máxima medida'],
  footprintMean:['Mean elevation inside the outline','Altitud media dentro del contorno','Altitude média dentro do contorno'],
  gridSpacing:['Spacing between sampled points','Separación entre puntos medidos','Espaçamento entre pontos medidos'],
  gridCentres:['Sampled points inside the outline','Puntos medidos dentro del contorno','Pontos medidos dentro do contorno'],
  terrariumZoom:['Terrain detail (Terrarium zoom)','Detalle del relieve (zoom Terrarium)','Detalhe do relevo (zoom Terrarium)'],
  fwiMax:['Highest daily fire weather index (FWI)','Índice meteorológico de incendios máximo (FWI)','Índice meteorológico de incêndio máximo (FWI)'],
  gediShots:['Valid laser shots (GEDI)','Pulsos láser válidos (GEDI)','Pulsos laser válidos (GEDI)'],
  knownPixels:['Outline · classified pixels','Contorno · píxeles clasificados','Contorno · píxeis classificados'],
  wcValid:['Crop · valid cells','Recorte · celdas válidas','Recorte · células válidas'],
  max_temperature_2m:['Max temperature at 2 m','Temperatura máxima a 2 m'],
  min_relative_humidity_2m:['Min relative humidity at 2 m','Humedad relativa mínima a 2 m','Humidade relativa mínima a 2 m'],
  max_wind_speed_10m:['Max wind at 10 m','Viento máximo a 10 m','Vento máximo a 10 m'],
  catalogueStart:['Start in the archive','Inicio según el archivo','Início segundo o arquivo'],
  catalogueEnd:['End in the archive','Fin según el archivo','Fim segundo o arquivo'],
  fwiStart:['First-day fire weather index (FWI)','Índice meteorológico de incendios del primer día (FWI)','Índice meteorológico de incêndio no primeiro dia (FWI)'],
  sm_surface:['Surface soil moisture','Humedad superficial del suelo','Humidade superficial do solo'],
  sm_rootzone:['Root-zone soil moisture','Humedad del suelo en la zona de raíces','Humidade do solo na zona radicular'],
  rh98Median:['Canopy height (median GEDI RH98)','Altura del arbolado (mediana RH98, GEDI)','Altura do arvoredo (mediana RH98, GEDI)'],
  viirsBurnCells:['Burned cells (VIIRS)','Celdas quemadas (VIIRS)','Células ardidas (VIIRS)'],
  rtcVVBefore:['Radar VV before','Radar VV anterior'],
  rtcVVAfter:['Radar VV after','Radar VV posterior'],
  rtcCommon:['Common radar samples','Muestras de radar comunes','Amostras de radar comuns'],
  start:['Start','Inicio','Início'], end:['End','Fin','Fim'],
  registerYear:['Year in the archive','Año en el archivo','Ano no arquivo'],
  excluded_start:['Excluded start date','Inicio excluido','Início excluído'],
  excluded_end:['Excluded end date','Fin excluido','Fim excluído'],
  excluded_registerYear:['Excluded archive year','Año excluido','Ano excluído'],
  country:['Country','País'], name:['Name','Nombre','Nome'],
  areaHa:['Reported area','Superficie publicada','Área publicada'],
  measuredArea:['Area measured on the outline','Superficie medida sobre el contorno','Área medida sobre o contorno'],
  perimeter:['Outline length','Longitud del contorno','Comprimento do contorno'],
  components:['Separate parts','Partes separadas'],
  detections_total:['Heat detections · total','Focos de calor · total'],
  detections_prior:['Heat detections before the first map','Focos de calor antes del primer mapa','Focos de calor antes do primeiro mapa'],
  detections_interval:['Heat detections during mapping','Focos de calor durante la cartografía','Focos de calor durante a cartografia'],
  mappedBuildings1km:['Mapped buildings within 1 km','Edificios cartografiados a menos de 1 km','Edifícios cartografados a menos de 1 km'],
  available:['Available','Disponible','Disponível'],partial:['Partial data','Datos parciales','Dados parciais'],
  unavailable:['No data','Sin datos','Sem dados'],not_applicable:['Not applicable','No aplicable','Não aplicável'],
  id:['Record ID','Identificador del registro','Identificador do registo'],
  code:['Code in the archive','Código en el archivo','Código no arquivo'],
  category:['Category','Categoría','Categoria'],
  agency:['Agency','Organismo','Entidade'],
  state:['State or province','Estado o provincia','Estado ou província'],
  method:['Mapping method','Método de cartografía','Método de cartografia'],
  cause:['Cause','Causa'],
  district:['District','Distrito'], municipality:['Municipality','Municipio','Concelho'], parish:['Parish','Parroquia','Freguesia'],
  source_layer:['Source layer','Capa de origen','Camada de origem'],
  INCIDENT_NUMBER:['Incident number','Número de incidente','Número do incidente'],
  yearOnly:['Year (no exact date)','Año (sin fecha exacta)','Ano (sem data exata)'],
  steps:['Dated maps','Mapas con fecha','Mapas com data'],
  largest_gap:['Longest gap between maps','Mayor intervalo entre mapas','Maior intervalo entre mapas'],
  mapDelivery:['Map delivered','Entrega del mapa','Entrega do mapa'],
  deliveries:['Maps with a delivery time','Mapas con hora de entrega','Mapas com hora de entrega'],
  max_delivery_lag:['Longest wait from capture to delivery','Mayor espera entre captura y entrega','Maior espera entre captura e entrega'],
  zoneStart:['Start time in the source','Hora de inicio según la fuente','Hora de início segundo a fonte'],
  ICNF_start:['Start according to ICNF','Inicio según el ICNF','Início segundo o ICNF'],
  ICNF_end:['End according to ICNF','Fin según el ICNF','Fim segundo o ICNF'],
  ICNF_area:['Area according to ICNF','Superficie según el ICNF','Área segundo o ICNF'],
  footprintHa:['Area inside the outline','Superficie dentro del contorno','Área dentro do contorno'],
  mapped_area:['Mapped area','Superficie cartografiada','Área cartografada'],
  sourceName:['Name in the source','Nombre en la fuente','Nome na fonte'],
  hourly_rows:['Hours of weather data','Horas con datos meteorológicos','Horas com dados meteorológicos'],
  commonPixels:['Clear pixels compared','Píxeles despejados comparados','Píxeis limpos comparados'],
  viirsCentres:['Cells checked (VIIRS)','Celdas consultadas (VIIRS)','Células consultadas (VIIRS)'],
  lat:['Latitude','Latitud','Latitude'], lon:['Longitude','Longitud','Longitude'],
  lastPerimeter:['Outline length · last map','Longitud del contorno · último mapa','Comprimento do contorno · último mapa'],
  cells:['Satellite grid cells','Celdas del satélite','Células do satélite'],
  minM:['Lowest elevation','Altitud mínima','Altitude mínima'],
  maxM:['Highest elevation','Altitud máxima','Altitude máxima'],
  meanM:['Mean elevation','Altitud media','Altitude média'],
  meanSlopeDeg:['Mean slope','Pendiente media','Declive médio'],
  agri:['Farmland','Agrícola'], forest:['Forest','Bosque','Floresta'], shrub:['Shrubland','Matorral','Matos'],
  fuelModel:['Fuel type','Tipo de combustible','Tipo de combustível'],
  distinctBurnDates:['Days with burning recorded','Días con quema registrada','Dias com queima registada'],
  largestNetStep:['Largest growth between two maps','Mayor aumento entre dos mapas','Maior aumento entre dois mapas'],
  interval_start:['From','Desde'], interval_end:['To','Hasta','Até'],
  interval:['Time between those maps','Tiempo entre esos mapas','Tempo entre esses mapas'],
  negativeSteps:['Maps smaller than the one before','Mapas con menos área que el anterior','Mapas com menos área que o anterior'],
  modis_count:['Detected by MODIS','Detectados por MODIS','Detetados pelo MODIS'],
  viirs_count:['Detected by VIIRS','Detectados por VIIRS','Detetados pelo VIIRS'],
  shared_matches:['Also inside another outline','También dentro de otro contorno','Também dentro de outro contorno'],
  first_utc:['First heat detection (UTC)','Primer foco de calor (UTC)','Primeiro foco de calor (UTC)'],
  last_utc:['Last heat detection (UTC)','Último foco de calor (UTC)'],
  peakFRP:['Peak fire radiative power (FRP)','Potencia radiativa máxima (FRP)','Potência radiativa máxima (FRP)'],
  meanFRP:['Mean fire radiative power (FRP)','Potencia radiativa media (FRP)','Potência radiativa média (FRP)'],
  detections:['Heat detections','Focos de calor'],
  viewportPixels:['Heat detections in the map view','Focos de calor en la zona del mapa','Focos de calor na zona do mapa'],
  viewportPeak:['Peak radiative power in the map view','Potencia radiativa máxima en la zona del mapa','Potência radiativa máxima na zona do mapa'],
  FATALITIES:['Deaths','Fallecidos','Mortes'], INJURIES_TOTAL:['Injuries','Heridos','Feridos'],
  STR_DAMAGED_TOTAL:['Structures damaged','Estructuras dañadas','Estruturas danificadas'],
  STR_DESTROYED_TOTAL:['Structures destroyed','Estructuras destruidas','Estruturas destruídas'],
  medianDNBR:['Burn severity (median dNBR)','Severidad (mediana de dNBR)','Severidade (mediana de dNBR)'],
  meanDNBR:['Burn severity (mean dNBR)','Severidad (media de dNBR)','Severidade (média de dNBR)'],
  valid_pixels:['Usable pixels','Píxeles utilizables','Píxeis utilizáveis'],
  mapped_pixels:['Pixels inside the outline','Píxeles dentro del contorno','Píxeis dentro do contorno'],
  natura2000:['Inside Natura 2000 protected areas','En espacios protegidos Natura 2000','Em áreas protegidas Natura 2000'],
  containment:['Contained','Controlado','Dominado'],
  firstIntervention:['First intervention','Primera intervención','Primeira intervenção'],
  WF_PEAK_PERSONNEL:['Peak personnel','Máximo de personal','Máximo de efetivos'],
  WF_PEAK_AERIAL:['Peak aircraft','Máximo de aeronaves'],
  suppression:['Suppression strategy','Estrategia de extinción','Estratégia de combate'],
  situationReports:['Situation reports','Partes de situación','Relatórios de situação'],
  source:['Source data','Datos de origen','Dados de origem'],
  report:['Official report','Informe oficial','Relatório oficial'],
  pre:['Image before the fire','Imagen de antes','Imagem de antes'],
  post:['Image after the fire','Imagen de después','Imagem de depois'],
  scope:['What this record covers','Qué recoge este registro','O que abrange este registo'],
  firmsCutoff:['Heat detections checked up to','Focos de calor consultados hasta','Focos de calor consultados até'],
  firmsStatus:['Heat detection coverage','Cobertura de focos de calor'],
  lowConfidenceGrouping:['Low-confidence grouping','Agrupación poco fiable','Agrupamento pouco fiável'],
  comparison:['Comparison with other sources','Comparación con otras fuentes','Comparação com outras fontes'],
  endBasis:['How the end date was set','Cómo se fijó la fecha final','Como se fixou a data final'],
  flags:['Flags','Avisos'], notes:['Notes','Notas'],
  quality:['Quality note from the source','Nota de calidad de la fuente','Nota de qualidade da fonte'],
  datedShare:['Area with a known date','Superficie con fecha conocida','Área com data conhecida'],
  unique_date:['Cells with a single date','Celdas con una sola fecha','Células com uma só data'],
  conflicts:['Cells with conflicting dates','Celdas con fechas contradictorias','Células com datas contraditórias'],
  unknown:['Cells without a date','Celdas sin fecha','Células sem data'],
  median:['Date uncertainty · median','Incertidumbre de la fecha · mediana','Incerteza da data · mediana'],
  p95:['Date uncertainty · 95th percentile','Incertidumbre de la fecha · percentil 95','Incerteza da data · percentil 95'],
  maximum:['Date uncertainty · maximum','Incertidumbre de la fecha · máxima','Incerteza da data · máxima'],
  candidate:['May be the same fire','Puede ser el mismo incendio','Pode ser o mesmo incêndio'],
  same_id:['Same identifier','Mismo identificador'],
  part:['Part of the same fire','Parte del mismo incendio','Parte do mesmo incêndio'],
  conflict:['Sources disagree','Las fuentes no coinciden','As fontes não coincidem'],
}
const days:[string,string,string]=['days','días','dias']
const units:Record<string,[string,string,string?]>={
  deg:['°','°'], pixels:['pixels','píxeles','píxeis'], cells:['cells','celdas','células'],
  'people/cell':['people per cell','personas por celda','pessoas por célula'], people:['people','personas','pessoas'],
  detections:['detections','detecciones','deteções'], days, d:days, records:['records','registros','registos'],
  samples:['samples','muestras','amostras'], steps:['maps','mapas'], years:['years','años','anos'],
}
// Other source names for the same measurement.
const same:Record<string,string>={
  CAUSE:'cause',delivered:'mapDelivery',areaSGIF:'ICNF_area',cause_type:'cause',dated_steps:'steps',reportedHa:'areaHa',area_epsg3035:'measuredArea',
  last_mapped_perimeter:'lastPerimeter',minimum_elevation:'minM',maximum_elevation:'maxM',mean_slope:'meanSlopeDeg',
  max_temperature:'max_temperature_2m',maxAirTemp:'max_temperature_2m',min_humidity:'min_relative_humidity_2m',
  max_wind:'max_wind_speed_10m',peakWind:'max_wind_speed_10m',largest_mapped_gain:'largestNetStep',
  downward_revisions:'negativeSteps',matched_detections:'detections',pixels:'detections',prior_to_mapping:'detections_prior',
  detectionDays:'firmsActiveDays',peak_frp_mw:'peakFRP',firmsPeak:'peakFRP',median_dNBR:'medianDNBR',natura_2000:'natura2000',
  situation_reports:'situationReports',before:'pre',after:'post',scene_pre:'pre',scene_post:'post',source_quality:'quality',dated_area:'datedShare',
  conflicting_dates:'conflicts',missing_date:'unknown',median_uncertainty:'median',p95_uncertainty:'p95',
  max_uncertainty:'maximum',ICNF_date_flags:'flags',
}
const display=(v:Fact['value'],locale:Locale,key='')=>
  typeof v==='number' && !/^(?:excluded_)?(?:register_?year|year(?:_?only)?)$/i.test(key)
    ? v.toLocaleString(locale,{maximumSignificantDigits:7}) : String(v??'—')
const safe=(s:unknown):s is string=>typeof s==='string' && /^(https:\/\/|\.\/methods\.html#)/.test(s)
const save=(d:Dossier)=>{
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(d,null,2)],{type:'application/json'}))
  a.download=d.id+'-dossier.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
const csv=(d:Dossier)=>{
  const escape=(s:string)=>/^[=+@\-\t\r]/.test(s)?"'"+s:s
  const rows=SECTIONS.flatMap(k=>{
    const {status,facts,reason}=d.sections[k]
    return (facts.length?facts:[null]).map(f=>{
      const s=d.sources.find(v=>v.id===f?.source)
      return [d.id,k,status,f?.key, f?.value, f?.unit, f?.time,f?.kind,f?.uncertainty,reason,s?.title,s?.url,s?.version,s?.license].map(x=>x==null?null:typeof x==='number'?x:escape(String(x)))
    })
  })
  downloadCsv(d.id+'-dossier.csv',['id','section','availability','metric','value','unit','time','kind','caution','reason','source','url','version','license'],rows)
}

type Report={row:number;stamp:string;zone:string|null;flags:string[]}&Record<'personnel'|'aircraft'|'areaHa'|'contained'|'destroyed',number|null>
function Reports({id,locale}:{id:string;locale:Locale}){
  const t=language(locale)
  const metrics={areaHa:'ha',personnel:t('Personnel','Personal','Efetivos'),aircraft:t('Aircraft','Aeronaves','Aeronaves'),contained:t('Containment %','Contención %','Contenção %'),destroyed:t('Structures lost','Estructuras destruidas','Estruturas destruídas')}
  const [key,select]=useState<keyof typeof metrics>('personnel')
  const [rows,setRows]=useState<Report[]|null>()
  const [i,pick]=useState(0)
  const [retry,again]=useState(0)
  useEffect(()=>{
    const c=new AbortController()
    json<Report[]>('case-evidence/'+id+'.json',c.signal).then(x=>{if(!c.signal.aborted) setRows(x)},()=>{if(!c.signal.aborted) setRows(null)})
    return ()=>c.abort()
  },[id,retry])
  if(!rows?.length) return rows===null?<button onClick={()=>again(retry+1)}>{t('Retry','Reintentar','Repetir')}</button>:<p>{t('Loading situation reports…','Cargando partes de situación…','A carregar relatórios de situação…')}</p>
  const max=Math.max(1,...rows.map(r=>r[key]??0))
  const r=rows[i]
  return <div className="fd-ics">
    <p>{t('Situation reports (ICS-209) that may belong to this fire. Each bar is one report: move the slider to read it. Times are as filed, not satellite times.',
      'Partes de situación (ICS-209) que pueden ser de este incendio. Cada barra es un parte: mueve el control para leerlo. Las horas son las del parte, no las del satélite.',
      'Relatórios de situação (ICS-209) que podem ser deste incêndio. Cada barra é um relatório: mova o controlo para o ler. As horas são as do relatório, não as do satélite.')}</p>
    <select value={key} aria-label={t('Figure shown in the bars','Dato de las barras','Dado das barras')} onChange={e=>select(e.target.value as keyof typeof metrics)}>
      {Object.entries(metrics).map(([k,v])=><option key={k} value={k}>{v}</option>)}
    </select>
    <svg viewBox={`0 0 ${rows.length*5} 60`} preserveAspectRatio="none" aria-hidden>
      {rows.map((x,j)=>{const h=x[key]==null?0:Math.max(1,x[key]*57/max)
        return <rect key={x.row} x={j*5} y={60-h} width={4} height={h} fill={j===i?'var(--red)':'#b18d60'}/>})}
    </svg>
    <input type="range" min={0} max={rows.length-1} value={i} onChange={e=>pick(Number(e.target.value))} aria-label={t('Report','Parte','Relatório')}/>
    <p>{i+1}/{rows.length} · {r.stamp} {r.zone} · #{r.row}</p>
    {Object.entries(metrics).map(([k,name])=><div className="fd-line" key={k}><span>{name}</span><b>{display(r[k as keyof typeof metrics],locale)}</b></div>)}
    {!!r.flags.length && <small>{r.flags.map(readable).join(' · ')}</small>}
    <button onClick={()=>downloadCsv(id+'-ics209.csv',['source_row','report_to_date','local_timezone',...Object.keys(metrics),'flags'], rows.map(x=>[x.row,x.stamp,x.zone,x.areaHa,x.personnel,x.aircraft,x.contained,x.destroyed,x.flags.join('|')]))}>{t('All reports','Todos los partes','Todos os relatórios')} · CSV ↓</button>
  </div>
}

// The archived English sentence stays readable next to its translation.
function Original({text,locale}:{text:string;locale:Locale}){
  if(!localize(text,locale).original) return null
  return <small className="fd-original">{language(locale)('Source text','Texto de la fuente','Texto da fonte')}: <span lang="en">{text}</span></small>
}

type FileProps = Pick<CaseToolsProps,'dossier'|'dossierState'|'entry'|'locale'|'go'|'steps'|'seek'|'profile'> & { step?:number }
export function WithoutLocation({entry,locale,go}:Pick<FileProps,'entry'|'locale'|'go'>) {
  const t=language(locale)
  const {dossier,dossierState,retry}=useDossier({entry,steps:[],hotspots:[]},true)
  return <div role="main" className="fd-unlocated scroll" data-record={entry.id} data-mode="unlocated">
    <p>{t('No valid coordinates: this fire cannot be placed on the map.','Sin coordenadas válidas: este incendio no se puede situar en el mapa.','Sem coordenadas válidas: este incêndio não pode ser situado no mapa.')}</p>
    <Retrieval state={dossierState} retry={retry} locale={locale}/>
    <File entry={entry} locale={locale} go={go} dossier={dossier} dossierState={dossierState} steps={[]} seek={()=>{}}/>
  </div>
}
export default function File({dossier:raw,dossierState,entry,locale,go,steps,seek,step,profile}:FileProps) {
  const t=language(locale)
  const [filter,setFilter]=useState('')
  const [showAll,toggle]=useState<boolean>()
  const search=useRef<HTMLInputElement>(null)
  const series=useMemo(()=>seriesFor(entry,steps,profile),[entry,steps,profile])
  const group=useMemo(()=>raw && areaGroup(raw,reference),[raw])
  const windows=useMemo(()=>raw ? burnWindows(raw,burnRegistry) : [],[raw])
  const reading=useMemo(()=>raw && withArea(withReading(raw,series,windows),group),[raw,series,windows,group])
  const climate=useClimate(reading,go)
  const seasonal=useRef<HTMLDivElement>(null)
  const canFocus=climate.linked && !climate.loading && !!reading
  useLayoutEffect(()=>{
    if(canFocus)seasonal.current?.scrollIntoView({block:'start'})
  },[canFocus,entry.id])
  const d=climate.record
  const response = useRef<HTMLDetailsElement>(null)
  const focusResponse = new URLSearchParams(location.search).get('section') === 'response'
  const ready = !!d && dossierState !== 'pending'
  useLayoutEffect(()=>{
    if (focusResponse) response.current?.scrollIntoView({block:'start'})
  },[focusResponse, ready, entry.id])
  useLayoutEffect(()=>{
    if(document.activeElement===search.current) search.current?.scrollIntoView({block:'nearest'})
  },[filter])
  if(!d) return null
  const count=SECTIONS.filter(id=>d.sections[id].facts.length).length
  const hasReading=!!(climate.comparison || series || group || windows.length || d.sections.recovery.facts.length || d.sections.weather.facts.length)
  const source=(id:string)=>d.sources.find(x=>x.id===id)
  const additional=ready && dossierState!=='error'
  const anyLink=d.links.length>0
  const outlined=steps.some(s=>s.rings?.length) || !!entry.rings?.length
  const word=(c:[string,string,string?])=>t(c[0],c[1],c[2]??c[1])
  const describe=(k:string)=>{
    const caption=captions[same[k]??k]
    if(caption)return word(caption)
    const weather=climateCaption(k,locale)
    if(weather)return weather
    const wc=k.match(/^(wcWindow|worldcover)_(\d+)$/)
    if(wc && vegetationKeys[+wc[2]]) {
      const view=wc[1]==='wcWindow'?t('Crop','Recorte','Recorte'):t('Display grid','Rejilla visual','Grelha visual')
      return view+' · '+coverName(vegetationKeys[+wc[2]],locale)
    }
    return effisCover(k,locale) ?? coverName(readable(k),locale)
  }
  const title=(k:SectionId)=>words[locale][SECTIONS.indexOf(k)]
  const find=filter.trim().toLocaleLowerCase()
  const heading={reported:t('Reported','Publicado','Publicado'),derived:t('Calculated','Calculado','Calculado'),estimated:t('Estimate','Estimación','Estimativa'),simulated:t('Simulation','Simulación','Simulação')}
  const matching=SECTIONS.filter(id=>!find || [title(id),id,...d.sections[id].facts.map(f=>[describe(f.key),readable(f.key),f.value,source(f.source)?.title].join(' '))].join(' ').toLocaleLowerCase().includes(find))
  return <section className="fd" data-rich={additional}>
    <header className="fd-header">
      <strong>{entry.name}</strong>
      <div className="fd-origin">{entry.year ? entry.year+' / ' : ''}{entry.id}</div>
      <p>{t('What is known about this fire, with the source of each figure. Includes measurements taken after it.',
        'Lo que se sabe de este incendio, con la fuente de cada dato. Incluye mediciones posteriores.',
        'O que se sabe sobre este incêndio, com a fonte de cada dado. Inclui medições posteriores.')}</p>
      {additional && !find && !climate.reason && <button className="fd-jump-weather" onClick={()=>{
        climate.focus()
        seasonal.current?.focus({preventScroll:true})
        seasonal.current?.scrollIntoView({block:'start'})
      }}>{t('Weather before and after','Tiempo antes y después','Tempo antes e depois')} ↓</button>}
      {hasReading && !find && <button className="fd-skip" onClick={()=>{search.current?.focus({preventScroll:true});search.current?.scrollIntoView({block:'center'})}}>
        {t('All data and sources','Todos los datos y fuentes','Todos os dados e fontes')} ↓
      </button>}
    </header>
    <div hidden={!!find}>
      <Questions {...{entry,go,locale,steps,describe,title,display}} record={d}/>
      <DateNotice d={d} locale={locale}/>
      {series && <Chronology key={d.id} series={series} locale={locale} seek={seek} step={step}/>}
      {entry.collection==='effis' && profile?.firms===null && <p className="fd-caveat">
        {t('Satellite heat detections (FIRMS) are incomplete here. Their number is unknown.','Faltan datos de focos de calor por satélite (FIRMS). Se desconoce cuántos hubo.','Faltam dados de focos de calor por satélite (FIRMS). Desconhece-se quantos houve.')}
      </p>}
      {group && <AreaReference g={group} locale={locale}/>}
      {windows.length>0 && <Monthly windows={windows} d={d} locale={locale}/>}
      {additional && <div ref={seasonal} tabIndex={-1} className="fd-season-anchor"><SeasonalPanel state={climate} locale={locale} id={d.id}/></div>}
      <Landscape d={d} locale={locale}/>
      <LandCover d={d} locale={locale}/>
      <FollowUp d={d} locale={locale}/>
      {hasReading && <a className="fd-method" {...methodsLink('observation-calendar')} target="_blank" rel="noreferrer">{t('How to read these measurements','Cómo leer estas medidas','Como ler estas medições')} ↗</a>}
    </div>
    <div className="fd-line fd-catalog"><strong>{t('All data and sources','Todos los datos y fuentes','Todos os dados e fontes')}</strong>
      <small>{count}/14 {t('sections with data','apartados con datos','secções com dados')}</small></div>
    <small>{t('Open a section to read its figures. Each names its source and whether it is published, calculated or estimated.',
      'Abre un apartado para ver sus datos. Cada uno indica su fuente y si es publicado, calculado o estimado.',
      'Abra uma secção para ver os dados. Cada um indica a fonte e se é publicado, calculado ou estimado.')}</small>
    <div className="fd-exports">
      <span>{t('Download','Descargar','Descarregar')}</span>
      <button onClick={()=>save(d)}>JSON ↓</button><button onClick={()=>csv(d)}>CSV ↓</button>
      <button onClick={()=>toggle(!showAll)}>{showAll?t('Collapse all','Cerrar todo','Fechar tudo'):t('Expand all','Abrir todo','Abrir tudo')}</button>
    </div>
    <input ref={search} type="search" value={filter} onChange={e=>setFilter(e.target.value)} placeholder={t('Find a measurement or source','Buscar una medida o fuente','Procurar medidas ou fontes')} aria-label={t('Find a measurement or source','Buscar una medida o fuente','Procurar medidas ou fontes')}/>
    {anyLink && !find && <details className="fd-links">
      <summary>{t('Other records that may be this fire','Otros registros que pueden ser este incendio','Outros registos que podem ser este incêndio')} · {d.links.length}</summary>
      <p>{t('Overlap alone does not prove they are the same fire.','Coincidir en el mapa no prueba que sean el mismo incendio.','Coincidir no mapa não prova que sejam o mesmo incêndio.')}</p>
      {d.links.map((l,i)=>{
        const world=l.id.match(/^(\d{4})\/(\d+)$/)
        const nested=world?.[2] ?? l.id
        return <div key={i} className="fd-link"><button onClick={()=>go({case:nested,gy:world?.[1],pick:undefined,tool:'dossier'})}>{l.id} ↗</button>
          <small>{describe(l.relation)}{l.iou!=null?' · '+t('overlap','solape','sobreposição')+' (IoU) '+l.iou.toFixed(3):''} · {readable(l.basis)}</small></div>
      })}
    </details>}
    {!matching.length && <p>{t('Nothing matches this search.','Ningún dato coincide con la búsqueda.','Nenhum dado corresponde à pesquisa.')}</p>}
    {matching.map((id)=>{
      const {facts,status,reason}=d.sections[id]
      const counts=facts.length
      const reports=id==='response' && facts.some(f=>f.key==='situation_reports' && /ics$/.test(f.source))
      return <details key={id} ref={id==='response' ? response : undefined} data-section={id} open={!!find || (showAll ?? (focusResponse ? id==='response' : id==='geometry'||reports))}>
        <summary><span>{title(id)}</span><span className={counts?'fd-count':''}>{counts||'—'}</span></summary>
        <small>{describe(status)}{reason?' · '+localize(reason,locale).text:''}</small>
        {reason && <Original text={reason} locale={locale}/>}
        {id==='terrain' && !counts && outlined && <p className="fd-self">
          {t('Only the summary is missing, not the outline: you can measure elevation and slope yourself on the map.',
            'Falta el resumen, no el contorno: puedes medir altitudes y pendientes por tu cuenta sobre el mapa.',
            'Falta o resumo, não o contorno: pode medir altitudes e declives por conta própria no mapa.')}
          {' '}<button type="button" onClick={()=>go({tool:'twin3d'})}>{t('Measure terrain on the map','Medir el relieve en el mapa','Medir o relevo no mapa')} →</button>
        </p>}
        {id==='exposure' && facts.some(f=>f.key==='ghsl2020'||f.key==='worldpop2020') && <p className="fd-grid-note">
          {t('GHSL and WorldPop estimate population in separate 2020 grid cells. Do not add them or infer people affected.',
            'GHSL y WorldPop estiman población en celdas distintas de 2020. No se suman ni indican personas afectadas.',
            'GHSL e WorldPop estimam população em células distintas de 2020. Não se somam nem indicam pessoas afetadas.')}
        </p>}
        {id==='response' && ready && !counts && <p>{t('No verified deployment figures in this record. Resources may have been present.',
          'La ficha no incluye cifras verificadas de medios desplegados. Pudieron intervenir recursos.',
          'A ficha não indica os meios mobilizados. Pode ter havido intervenção.')}</p>}
        {reports && <Reports id={entry.id} locale={locale}/>}
        {facts.map((f,i)=>{
          const s=source(f.source)
          const k=f.time?steps.findIndex(v=>v.time===f.time):-1
          const number=safe(f.value)?<a href={f.value} target="_blank" rel="noreferrer">{t('Open','Abrir','Abrir')} ↗</a>:
            typeof f.value==='boolean'?(f.value?t('Yes','Sí','Sim'):t('No','No','Não')):display(f.value,locale,f.key)
          const unit=f.unit && units[f.unit]
          return <div className="fd-fact" key={i}>
            <div className="fd-line"><span title={f.key}>{describe(f.key)}</span><b>{number} {unit?word(unit):f.unit}</b></div>
            {f.time && (k>=0?<button onClick={()=>seek(k)}>{f.time} →</button>:<time>{f.time}</time>)}
            <small>{heading[f.kind]} · {safe(s?.url)?<a href={s.url} target="_blank" rel="noreferrer">{s.title} ↗</a>:s?.title??f.source}</small>
            {f.uncertainty&&<><p>{localize(f.uncertainty,locale).text}</p><Original text={f.uncertainty} locale={locale}/></>}
          </div>
        })}
      </details>
    })}
    <details><summary>{t('Sources and licences','Fuentes y licencias','Fontes e licenças')} · {d.sources.length}</summary>
      {d.sources.map(s=><div key={s.id} className="fd-link">{safe(s.url)?<a href={s.url} rel="noreferrer" target="_blank">{s.title} ↗</a>:s.title}
        <small>{[s.version,s.license,s.acquiredAt,s.sha256].filter(Boolean).join(' · ')}</small></div>)}
    </details>
  </section>
}
