import { methodsLink } from '../../lib/methods'
import { useEffect, useMemo, useState } from 'react'
import type { CaseToolsProps, Dossier, Locale } from '../../contracts/atlasV2'
import { assets, unzip } from '../../atlas/data'
import { translate, number } from '../../i18n/field'
import { downloadCsv } from '../../lib/ui'
import { compareSeason, dayRows, decodeCell, siteFor, withSeason, type History, type Metric,
  type Reference, type Side, type Summary, type WindowDays } from './seasonal'
import pin from './seasonal.json'

function climateOrigin() {
  if(assets.endsWith('/'+pin.parent+'/atlas/')) return new URL('../../'+pin.edition+'/atlas/seasonal/',assets).href
  return assets+'seasonal/'
}

async function fetchCell(cell:number,signal:AbortSignal) {
  const response=await fetch(climateOrigin()+cell+'.bin',{signal})
  if(!response.ok)throw Error('CPC series unavailable')
  const data=await unzip(await response.arrayBuffer())
  return decodeCell(data,cell,pin)
}

export function useClimate(d:Dossier|undefined,go:CaseToolsProps['go']) {
  const [attempt,refresh]=useState(0)
  const [loaded,finish]=useState<{cell:number;attempt:number;data?:History}>()
  const link=new URLSearchParams(location.search).get('climate')?.match(/^(before|after)-(30|90)-(1991|2001)$/)
  const choice=link?.[1]==='after'?'after':'before'
  const length=link?.[2]==='90'?90:30
  const base=link?.[3]==='2001'?2001:1991
  const site=useMemo(()=>siteFor(d),[d])
  const {start,end}=site??{}
  const reason=!site ? 'unlocated' : !start && !end ? 'date' : start && end && start>end ? 'reversed'
    : (end ?? start ?? '') < pin.first || (start ?? end ?? '') > pin.last ? 'outside' : undefined
  const cell=reason ? undefined : site?.cell
  useEffect(()=>{
    if(cell==null)return
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),12000)
    let current=true
    fetchCell(cell,controller.signal).then(data=>{
      if(current)finish({cell,attempt,data})
    }).catch(()=>{if(current)finish({cell,attempt})}).finally(()=>clearTimeout(timer))
    return ()=>{current=false;clearTimeout(timer);controller.abort()}
  },[cell,attempt])
  const result=loaded && loaded.cell===cell && loaded.attempt===attempt ? loaded : undefined
  const data=result?.data
  const side=!start?'after':!end?'before':choice
  const select=(s:Side,n:WindowDays,y:Reference)=>go({climate:[s,n,y].join('-')},true)
  const comparison=useMemo(()=>data && site && compareSeason(data,site,side,length,base),
    [data,site,side,length,base])
  return {reason,loading:!reason&&!result,retry:()=>refresh(x=>x+1),data,comparison,linked:!!link,
    choose:(s:Side)=>select(s,length,base),setLength:(n:WindowDays)=>select(side,n,base),
    setBase:(y:Reference)=>select(side,length,y),focus:()=>select(side,length,base),record:d && withSeason(d,comparison,pin.edition)}
}

type State=ReturnType<typeof useClimate>

function Distribution({k,s,locale:l,days,length}:{k:Metric;s:Summary;locale:Locale;days:number;length:number}) {
  const t=translate(l)
  const hot=k==='tmax',unit=hot?'°C':'mm'
  const label=hot?t('Media de máximas','Mean daily high','Média das máximas'):t('Precipitación total','Total precipitation','Precipitação total')
  const fmt=(v:number)=>number(l,v,Math.abs(v)>0 && Math.abs(v)<.1 ? 2 : 1)+' '+unit
  const low=Math.min(...s.values,s.value??Infinity),high=Math.max(...s.values,s.value??-Infinity)
  const x=(v:number)=>high===low ? 130 : 5+250*(v-low)/(high-low)
  return <div className="fd-distribution" data-variable={k}>
    <div className="fd-measure"><span>{label}</span><b>{s.value==null?'—':fmt(s.value)}</b></div>
    {s.value==null && <small>{days}/{length} {t('días con datos. Faltan observaciones.','days available. Incomplete record.','dias com dados. Série incompleta.')}</small>}
    {s.median!=null && s.value!=null && <svg viewBox="0 0 260 24" aria-hidden="true">
      <path d="M4 12H256" stroke="var(--line)" />
      {s.values.map((v,i)=><path key={i} d={'M'+x(v)+' 7v10'} stroke="var(--fd-mineral)" opacity=".6" strokeWidth="1.5"/>)}
      <path d={'M'+x(s.median)+' 1v22'} stroke="var(--ink)" strokeWidth="2"/>
      <path d="M0 5L5 12L0 19L-5 12Z" transform={'translate('+x(s.value)+' 0)'} fill="var(--fd-ember)" stroke="var(--panel)" />
    </svg>}
    <div className="fd-line">
      <small>{s.median==null?t('Referencia insuficiente','Insufficient reference','Referência insuficiente'):
        t('Mediana','Median','Mediana')+' '+fmt(s.median)} · {s.n} {t('años','years','anos')}</small>
      {s.delta!=null && <strong>{(s.delta>=.005?'+':'')+fmt(Math.abs(s.delta)<.005?0:s.delta)}</strong>}
    </div>
  </div>
}

export function climateCaption(key:string,l:Locale) {
  const found=key.match(/^cpc_(tmax|precip)_(window|median|days|years|change)$/)
  if(!found)return
  const t=translate(l)
  const name=found[1]==='tmax'?t('Media de máximas','Mean daily high','Média das máximas'):t('Precipitación total','Total precipitation','Precipitação total')
  const label:Record<string,string>={window:t('periodo','window','período'),median:t('mediana','median','mediana'),
    change:t('diferencia con la mediana','difference from median','diferença da mediana'),
    days:t('días disponibles','days available','dias disponíveis'),years:t('años de referencia','reference years','anos de referência')}
  return name+' · '+label[found[2]]
}

export function SeasonalPanel({state,locale:l,id}:{state:State;locale:Locale;id:string}) {
  const t=translate(l)
  const {reason,comparison:c,data}=state
  if(reason==='unlocated')return null
  const message=reason==='outside'?t('Solo hay datos diarios entre','Daily data only cover','Só há dados diários entre')+' '+pin.first+' – '+pin.last
    :reason==='date'?t('Sin día exacto en la ficha no se puede comparar con otros años.','Without an exact day, other years cannot be compared.','Sem dia exato na ficha não é possível comparar com outros anos.')
    :reason==='reversed'?t('Las fechas de la ficha están invertidas. No se compara.','The record dates are reversed. No comparison.','As datas da ficha estão invertidas. Não se compara.')
    :state.loading?t('Cargando temperaturas y lluvias diarias…','Loading daily temperature and rainfall…','A carregar temperaturas e chuvas diárias…')
    :t('No se pudieron cargar los datos diarios.','Daily data could not be loaded.','Não foi possível carregar os dados diários.')
  const title=t('¿Hizo más calor o llovió menos de lo normal?','Was it hotter or drier than usual?','Fez mais calor ou choveu menos do que o normal?')
  if(!c || !data)return <section className="fd-reading fd-season">
    <h3>{title}</h3><small role="status">{message}</small>
    {!reason && !state.loading && <button type="button" onClick={state.retry}>{t('Reintentar','Retry','Tentar novamente')}</button>}
  </section>

  const {site,obs,side,base,length}=c
  const daily=()=>downloadCsv(id+'-CPC-'+side+'-'+length+'d-'+base+'.csv',
    ['sample','anchor_date','side','cpc_day','cell_lat','cell_lon','tmax_c','precip_mm','complete_tmax','complete_precip','edition_sha256'],
    dayRows(c,data,pin.edition))
  const before=side==='before'
  return <section className="fd-reading fd-season" data-cell={site.cell} data-window={side}>
    <h3>{title}</h3>
    <small>{t('Compara los días de antes o de después del incendio con las mismas fechas de otros años.',
      'Compares the days before or after the fire with the same dates in other years.',
      'Compara os dias antes ou depois do incêndio com as mesmas datas de outros anos.')}</small>
    <div className="fd-period">
      <div role="group" aria-label={t('Momento','Period','Momento')}>
        <button disabled={!site.start} aria-pressed={before} onClick={()=>state.choose('before')}>{t('Antes','Before','Antes')}</button>
        <button disabled={!site.end} aria-pressed={!before} onClick={()=>state.choose('after')}>{t('Después','After','Depois')}</button>
      </div>
      <div role="group" aria-label={t('Días','Days','Dias')}>
        {([30,90] as const).map(n=><button key={n} aria-pressed={n===length} onClick={()=>state.setLength(n)}>{n} d</button>)}
      </div>
    </div>
    <div aria-live="polite" aria-atomic="true">
      <div className="fd-origin">{obs.from} – {obs.to}</div>
      <small>{before?t('Antes del inicio de la ficha','Before the record starts','Antes do início da ficha'):
        t('Tras el final de la ficha','After the record ends','Após o fim da ficha')} · {obs.anchor}</small>
      <Distribution k="tmax" s={c.tmax} days={obs.tDays} length={length} locale={l}/>
      <Distribution k="precip" s={c.precip} days={obs.pDays} length={length} locale={l}/>
    </div>
    <div className="fd-period">
      <span>{t('Comparar con los años','Compare with the years','Comparar com os anos')}</span>
      <select value={base} aria-label={t('Años de referencia','Reference years','Anos de referência')}
        onChange={e=>state.setBase(e.currentTarget.value==='1991'?1991:2001)}>
        <option value={1991}>1991–2020</option><option value={2001}>2001–2020</option>
      </select>
    </div>
    {(c.tmax.delta!=null || c.precip.delta!=null) && <small>{t('El rombo es este incendio; cada raya azul, el mismo periodo de otro año; la línea negra, su mediana. En rojo, la diferencia con ella. No se cuenta el año del incendio.',
      'The diamond is this fire; each blue tick, the same period in another year; the black line, their median. In red, the difference from it. The fire year is left out.',
      'O losango é este incêndio; cada traço azul, o mesmo período noutro ano; a linha preta, a sua mediana. A vermelho, a diferença face a ela. Não se conta o ano do incêndio.')}</small>}
    {obs.to>pin.last && <small>{t('Fin del archivo','End of series','Fim da série')} · {pin.last}</small>}
    {obs.from<pin.first && <small>{t('Inicio del archivo','Start of series','Início da série')} · {pin.first}</small>}
    <details className="fd-years">
      <summary>{t('Comparar año a año','Compare by year','Comparar ano a ano')}</summary>
      <small>{t('La primera fila corresponde a la ficha. Un guion indica que faltan días del periodo.',
        'The first row is this record. A dash means some days are missing.',
        'A primeira linha é a ficha. Um traço indica que faltam dias do período.')}</small>
      <table className="fd-land">
        <thead><tr>
          <th scope="col">{t('Fecha base','Anchor date','Data base')}</th>
          <th scope="col">{t('Máx. media','Mean high','Máx. média')} °C</th>
          <th scope="col">Total mm</th>
        </tr></thead>
        <tbody>{[obs,...c.ref].map(r=><tr key={r.anchor}>
          <th scope="row">{r.anchor}</th>
          <td>{r.tmax==null?'—':number(l,r.tmax,2)}</td>
          <td>{r.precip==null?'—':number(l,r.precip,2)}</td>
        </tr>)}</tbody>
      </table>
    </details>
    <div className="fd-origin">NOAA CPC · {number(l,.5,1)}° · {number(l,site.lat,2)}° / {number(l,site.lon,2)}°</div>
    <small>{t('Estimación regional sobre el punto de la ficha, no una medida en el lugar. Las fechas de la ficha pueden diferir del inicio y fin reales del fuego.',
      'Regional estimate at the record point, not an on-site measurement. Record dates can differ from ignition and extinction.',
      'Estimativa regional no ponto da ficha, não uma medição no local. As datas da ficha podem divergir do início e do fim reais do incêndio.')}</small>
    <div className="fd-period">
      <a {...methodsLink('seasonal-weather')} target="_blank" rel="noreferrer">{t('Método y fuentes','Method and sources','Método e fontes')} ↗</a>
      <button onClick={daily}>{t('Clima diario','Daily weather','Clima diário')} CSV ↓</button>
    </div>
  </section>
}
