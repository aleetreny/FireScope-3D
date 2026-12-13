import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SECTIONS, type CaseToolsProps, type Dossier, type Locale, type Fact, type SectionId } from '../../contracts/atlasV2'
import { useDossier } from './record'
import { json } from '../../atlas/data'
import { downloadCsv } from '../../lib/ui'
import { Chronology, Monthly, DateNotice } from './Chronology'
import { AreaReference, Landscape, FollowUp, LandCover, coverName } from './Context'
import { areaGroup, burnWindows, seriesFor, withArea, withReading, vegetationKeys } from './reading'
import { SeasonalPanel, climateCaption, useClimate } from './SeasonalPanel'
import reference from './area-reference.json'
import burnRegistry from './burn-window.json'
import './style.css'

const words = {
  en: ['Identity','Timeline','Footprint','Terrain','Weather','Land cover','Mapped change','Thermal detections','Impact','Exposure','Response','Recovery','Documents','Data quality'],
  es: ['Identidad','Cronología','Geometría','Relieve','Meteorología','Cobertura del suelo','Cambios cartografiados','Detecciones térmicas','Impacto','Exposición','Intervención','Recuperación','Documentos','Calidad de datos'],
  pt: ['Identificação','Cronologia','Geometria','Relevo','Meteorologia','Ocupação do solo','Alterações mapeadas','Deteções térmicas','Impacto','Exposição','Intervenção','Recuperação','Documentos','Qualidade dos dados'],
}
const language=(l:Locale)=>(en:string,es:string,pt:string)=>({en,es,pt})[l]
const readable=(k:string)=>k.replace(/_/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/^./,c=>c.toUpperCase())
const captions:Record<string,[string,string,string]>={
  areaGroupN:['Records with positive area','Registros con superficie positiva','Registos com área positiva'],
  areaGroupQ1:['Area · first quartile','Área · primer cuartil','Área · primeiro quartil'],
  areaGroupMedian:['Area · median','Área · mediana','Área · mediana'],
  areaGroupQ3:['Area · third quartile','Área · tercer cuartil','Área · terceiro quartil'],
  modisAndFirmsDays:['Days with MODIS dates and FIRMS','Días con fechas MODIS y FIRMS','Dias com datas MODIS e FIRMS'],
  modisOnlyDays:['Days with MODIS dates only','Días solo con fechas MODIS','Dias só com datas MODIS'],
  firmsOnlyDays:['Days with FIRMS only','Días solo con FIRMS','Dias só com FIRMS'],
  firmsActiveDays:['Days with detections','Días con detecciones','Dias com deteções'],
  firmsWindowDays:['FIRMS query window','Ventana de consulta FIRMS','Janela de consulta FIRMS'],
  viirsValidCentres:['Valid land cells','Celdas terrestres válidas','Células terrestres válidas'],
  viirsBefore:['VIIRS before record dates','VIIRS antes del intervalo','VIIRS antes do intervalo'],
  viirsWithin:['VIIRS within record dates','VIIRS dentro del intervalo','VIIRS dentro do intervalo'],
  viirsAfter:['VIIRS after record dates','VIIRS después del intervalo','VIIRS depois do intervalo'],
  ghsl2020:['GHSL · reference cell (2020)','GHSL · celda de referencia (2020)','GHSL · célula de referência (2020)'],
  worldpop2020:['WorldPop · reference cell (2020)','WorldPop · celda de referencia (2020)','WorldPop · célula de referência (2020)'],
  beforeMedianNBR:['NBR before','NBR anterior','NBR anterior'],
  afterMedianNBR:['NBR after','NBR posterior','NBR posterior'],
  followUpMedianNBR:['NBR follow-up','NBR de seguimiento','NBR de seguimento'],
  footprintMin:['Lowest sampled elevation','Cota mínima muestreada','Cota mínima amostrada'],
  footprintMax:['Highest sampled elevation','Cota máxima muestreada','Cota máxima amostrada'],
  footprintMean:['Mean elevation in footprint','Altitud media en el perímetro','Altitude média no perímetro'],
  gridSpacing:['Approx. grid spacing','Paso de malla aproximado','Espaçamento aproximado da grelha'],
  gridCentres:['Grid centres in footprint','Centros de celda en el perímetro','Centros de célula no perímetro'],
  terrariumZoom:['Terrarium tile zoom','Nivel de tesela Terrarium','Nível do mosaico Terrarium'],
  fwiMax:['Maximum daily FWI','Máximo diario de FWI','Máximo diário de FWI'],
  gediShots:['Valid GEDI shots','Pulsos GEDI válidos','Pulsos GEDI válidos'],
  knownPixels:['Outline · known pixels','Huella · píxeles clasificados','Perímetro · píxeis classificados'],
  wcValid:['Window · valid cells','Ventana · celdas válidas','Janela · células válidas'],
  max_temperature_2m:['Max temperature at 2 m','Temperatura máxima a 2 m','Temperatura máxima a 2 m'],
  min_relative_humidity_2m:['Min relative humidity at 2 m','Humedad relativa mínima a 2 m','Humidade relativa mínima a 2 m'],
  max_wind_speed_10m:['Max wind at 10 m','Viento máximo a 10 m','Vento máximo a 10 m'],
  catalogueStart:['Catalogue start','Inicio de catálogo','Início do catálogo'],
  catalogueEnd:['Catalogue end','Fin de catálogo','Fim do catálogo'],
  fwiStart:['First-day fire weather index','Índice meteorológico de incendios del primer día','Índice meteorológico de incêndio no primeiro dia'],
  sm_surface:['Surface soil moisture','Humedad superficial del suelo','Humidade superficial do solo'],
  sm_rootzone:['Root-zone soil moisture','Humedad del suelo en la zona radicular','Humidade na zona radicular'],
  rh98Median:['Median GEDI RH98','Mediana de RH98 de GEDI','Mediana de RH98 do GEDI'],
  viirsBurnCells:['VIIRS burned cells','Celdas quemadas VIIRS','Células ardidas VIIRS'],
  rtcVVBefore:['Radar VV before','Radar VV anterior','Radar VV anterior'],
  rtcVVAfter:['Radar VV after','Radar VV posterior','Radar VV posterior'],
  rtcCommon:['Common radar samples','Muestras de radar comunes','Amostras de radar comuns'],
  start:['Start','Inicio','Início'], end:['End','Fin','Fim'],
  registerYear:['Register year','Año del registro','Ano do registo'],
  excluded_start:['Excluded start date','Inicio excluido','Início excluído'],
  excluded_end:['Excluded end date','Fin excluido','Fim excluído'],
  excluded_registerYear:['Excluded register year','Año excluido','Ano excluído'],
  country:['Country','País','País'], name:['Name','Nombre','Nome'],
  areaHa:['Reported area','Superficie publicada','Área publicada'],
  measuredArea:['Measured area','Área medida','Área medida'],
  perimeter:['Perimeter','Perímetro','Perímetro'],
  components:['Parts','Componentes','Componentes'],
  detections_total:['Total detections','Detecciones totales','Deteções totais'],
  detections_prior:['Earlier detections','Detecciones previas','Deteções anteriores'],
  detections_interval:['In mapping interval','En el intervalo cartografiado','No intervalo cartografado'],
  mappedBuildings1km:['Mapped buildings within 1 km','Edificios cartografiados a 1 km','Edifícios cartografados a 1 km'],
  available:['Available','Disponible','Disponível'],partial:['Partial','Parcial','Parcial'],
  unavailable:['Unavailable','Sin datos','Sem dados'],not_applicable:['Not applicable','No aplicable','Não aplicável'],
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
  if(!rows?.length) return rows===null?<button onClick={()=>again(retry+1)}>{t('Retry','Reintentar','Repetir')}</button>:<p>ICS-209…</p>
  const max=Math.max(1,...rows.map(r=>r[key]??0))
  const r=rows[i]
  return <div className="fd-ics">
    <p>{t('Possible match. Times as filed, separate from satellite time. Each bar is a report.','Posible coincidencia. Horas del parte, independientes del satélite. Cada barra es un parte.','Correspondência possível. Hora do relatório, independente do satélite. Cada barra é um relatório.')}</p>
    <select value={key} aria-label="ICS-209" onChange={e=>select(e.target.value as keyof typeof metrics)}>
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
    <button onClick={()=>downloadCsv(id+'-ics209.csv',['source_row','report_to_date','local_timezone',...Object.keys(metrics),'flags'], rows.map(x=>[x.row,x.stamp,x.zone,x.areaHa,x.personnel,x.aircraft,x.contained,x.destroyed,x.flags.join('|')]))}>ICS-209 · CSV ↓</button>
  </div>
}

type FileProps = Pick<CaseToolsProps,'dossier'|'entry'|'locale'|'go'|'steps'|'seek'|'profile'> & { step?:number }
export function WithoutLocation({entry,locale,go}:Pick<FileProps,'entry'|'locale'|'go'>) {
  const t=language(locale)
  const d=useDossier({entry,steps:[],hotspots:[]},true)
  return <div className="fd-unlocated scroll" data-record={entry.id} data-mode="unlocated">
    <p>{t('No valid coordinates. This record has no map marker.','Sin coordenadas válidas. Este registro carece de marcador.','Sem coordenadas válidas. Este registo não tem marcador.')}</p>
    <File entry={entry} locale={locale} go={go} dossier={d} steps={[]} seek={()=>{}}/>
  </div>
}
export default function File({dossier:raw,entry,locale,go,steps,seek,step,profile}:FileProps) {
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
  const ready = !!d && d.sections.quality.reason !== 'Loading additional sources…'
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
  const additional=!['Full case file unavailable. Reopen to retry.','Loading additional sources…'].includes(d.sections.quality.reason ?? '')
  const anyLink=d.links.length>0
  const describe=(k:string)=>{
    if(captions[k])return t(...captions[k])
    const weather=climateCaption(k,locale)
    if(weather)return weather
    const wc=k.match(/^(wcWindow|worldcover)_(\d+)$/)
    if(wc && vegetationKeys[+wc[2]]) {
      const view=wc[1]==='wcWindow'?t('Window','Ventana','Janela'):t('Display grid','Rejilla visual','Grelha visual')
      return view+' · '+coverName(vegetationKeys[+wc[2]],locale)
    }
    return coverName(readable(k),locale)
  }
  const title=(k:SectionId)=>words[locale][SECTIONS.indexOf(k)]
  const find=filter.trim().toLocaleLowerCase()
  const heading={reported:t('Reported','Publicado','Publicado'),derived:t('Calculated','Calculado','Calculado'),estimated:t('Estimate','Estimación','Estimativa'),simulated:t('Simulation','Simulación','Simulação')}
  const matching=SECTIONS.filter(id=>!find || [title(id),id,...d.sections[id].facts.map(f=>[describe(f.key),readable(f.key),f.value,source(f.source)?.title].join(' '))].join(' ').toLocaleLowerCase().includes(find))
  return <section className="fd" data-rich={additional}>
    <header className="fd-header">
      <strong>{entry.name}</strong>
      <div className="fd-origin">{entry.year ? entry.year+' / ' : ''}{entry.id}</div>
      <p>{t('Includes later observations.','Incluye observaciones posteriores.','Inclui observações posteriores.')}</p>
      {additional && !find && !climate.reason && <button className="fd-jump-weather" onClick={()=>{
        climate.focus()
        seasonal.current?.focus({preventScroll:true})
        seasonal.current?.scrollIntoView({block:'start'})
      }}>{t('Weather before and after','Tiempo antes y después','Tempo antes e depois')} ↓</button>}
      {hasReading && !find && <button className="fd-skip" onClick={()=>{search.current?.focus({preventScroll:true});search.current?.scrollIntoView({block:'center'})}}>
        {t('Measurements and sources','Medidas y fuentes','Medições e fontes')} ↓
      </button>}
    </header>
    {!additional && <p role="status">{d.sections.quality.reason?.startsWith('Loading')?
      t('Checking additional sources…','Comprobando fuentes adicionales…','A verificar fontes adicionais…'):
      t('Only local data available. Reopen to retry.','Solo hay datos locales. Vuelve a abrir para reintentar.','Apenas dados locais. Reabra para tentar novamente.')}</p>}
    <div hidden={!!find}>
      <DateNotice d={d} locale={locale}/>
      {series && <Chronology key={d.id} series={series} locale={locale} seek={seek} step={step}/>}
      {entry.collection==='effis' && profile?.firms===null && <p className="fd-caveat">
        {t('Incomplete FIRMS coverage. No detection count is available.','Cobertura FIRMS incompleta. Se desconoce el número de detecciones.','Cobertura FIRMS incompleta. Desconhece-se o número de deteções.')}
      </p>}
      {group && <AreaReference g={group} locale={locale}/>}
      {windows.length>0 && <Monthly windows={windows} d={d} locale={locale}/>}
      {additional && <div ref={seasonal} tabIndex={-1} className="fd-season-anchor"><SeasonalPanel state={climate} locale={locale} id={d.id}/></div>}
      <Landscape d={d} locale={locale}/>
      <LandCover d={d} locale={locale}/>
      <FollowUp d={d} locale={locale}/>
      {hasReading && <a className="fd-method" href="./methods.html#observation-calendar" target="_blank" rel="noreferrer">{t('How to read these measurements','Cómo leer estas medidas','Como ler estas medições')} ↗</a>}
    </div>
    <div className="fd-line fd-catalog"><strong>{t('Measurements and sources','Medidas y fuentes','Medições e fontes')}</strong>
      <small>{count}/14 {t('sections with data','apartados con datos','secções com dados')}</small></div>
    <div className="fd-exports">
      <button onClick={()=>save(d)}>JSON ↓</button><button onClick={()=>csv(d)}>CSV ↓</button>
      <button onClick={()=>toggle(!showAll)}>{showAll?t('Collapse','Contraer','Fechar'):t('Expand all','Desplegar todo','Expandir')}</button>
    </div>
    <input ref={search} type="search" value={filter} onChange={e=>setFilter(e.target.value)} placeholder={t('Find a measurement or source','Buscar una medida o fuente','Procurar medidas ou fontes')} aria-label={t('Find evidence','Buscar evidencias','Procurar dados')}/>
    {anyLink && !find && <details className="fd-links">
      <summary>{t('Related records','Registros relacionados','Registos relacionados')} · {d.links.length}</summary>
      <p>{t('Overlap alone cannot identify a fire.','El solapamiento por sí solo no identifica el incendio.','A sobreposição por si só não identifica o incêndio.')}</p>
      {d.links.map((l,i)=>{
        const world=l.id.match(/^(\d{4})\/(\d+)$/)
        const nested=world?.[2] ?? l.id
        return <div key={i} className="fd-link"><button onClick={()=>go({case:nested,gy:world?.[1],pick:undefined,tool:'dossier'})}>{l.id} ↗</button>
          <small>{l.relation} {l.iou!=null?' · IoU '+l.iou.toFixed(3):''} · {readable(l.basis)}</small></div>
      })}
    </details>}
    {!matching.length && <p>{t('No matching field','Sin coincidencias','Sem resultados')}</p>}
    {matching.map((id)=>{
      const {facts,status,reason}=d.sections[id]
      const counts=facts.length
      const reports=id==='response' && facts.some(f=>f.key==='situation_reports' && /ics$/.test(f.source))
      return <details key={id} ref={id==='response' ? response : undefined} data-section={id} open={!!find || (showAll ?? (focusResponse ? id==='response' : id==='geometry'||reports))}>
        <summary><span>{title(id)}</span><span className={counts?'fd-count':''}>{counts||'—'}</span></summary>
        <small>{describe(status)}{reason?' · '+reason:''}</small>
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
          const number=safe(f.value)?<a href={f.value} target="_blank" rel="noreferrer">{t('Open','Abrir','Abrir')} ↗</a>:display(f.value,locale,f.key)
          return <div className="fd-fact" key={i}>
            <div className="fd-line"><span title={f.key}>{describe(f.key)}</span><b>{number} {f.unit}</b></div>
            {f.time && (k>=0?<button onClick={()=>seek(k)}>{f.time} →</button>:<time>{f.time}</time>)}
            <small>{heading[f.kind]} · {safe(s?.url)?<a href={s.url} target="_blank" rel="noreferrer">{s.title} ↗</a>:s?.title??f.source}</small>
            {f.uncertainty&&<p>{f.uncertainty}</p>}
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
