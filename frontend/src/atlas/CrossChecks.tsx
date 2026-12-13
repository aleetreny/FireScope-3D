import { methodsLink } from '../lib/methods'
import { useState } from 'react'
import type { Locale } from '../contracts/atlasV2'
import { translate } from '../i18n/field'
import type { Alternate, Candidate, Report, ThermalCheck } from './evidence'

export const percent = (v: number, locale: Locale): string =>
  v > 0 && v < .001 ? '<' + percent(.001, locale)
    : v.toLocaleString(locale,{style:'percent',maximumFractionDigits:1})

const distance = (m:number,locale:Locale) => m<1000 ? m+' m'
  : (m/1000).toLocaleString(locale,{maximumFractionDigits:1})+' km'

function reportName(p: Report) {
  return p.source === 'fpa' ? 'FPA FOD' : 'NFDB'
}

export function ReportLabel({point,locale}:{point:Report;locale:Locale}) {
  if (point.status !== 'located') return null
  const t = translate(locale)
  const labels = {
    both:t('Dentro de ambas','Inside both','Dentro de ambos'),
    regional:t('Fuera de GlobFire','Outside GlobFire','Fora do GlobFire'),
    world:t('Fuera de la regional','Outside regional footprint','Fora do perímetro regional'),
    neither:t('Fuera de ambas','Outside both','Fora de ambos'),
  }
  return <div className="ev-report-label"><i/>{reportName(point)} · {labels[point.location]}</div>
}

function AgencyCheck({point,locale}:{point:Report;locale:Locale}) {
  const t = translate(locale)
  const usa=point.source==='fpa'
  const sourceUrl=usa?'https://doi.org/10.2737/RDS-2013-0009.7':'https://cwfis.cfs.nrcan.gc.ca/en/catalogue/results/7355c08f-1590-41cc-a751-8856afaa5959'
  return <div className="ev-check ev-agency">
    <a href={sourceUrl} target="_blank" rel="noreferrer">{reportName(point)} ↗</a>{' · '}
    {point.status==='located' ? <>
      <b>{point.id}</b>
      <ReportLabel point={point} locale={locale}/>
      {point.day && <div>{usa?t('Descubrimiento','Discovery','Descoberta'):t('Aviso','Reported','Aviso')} · {point.day}{' · '}
        {point.in_window?t('en el intervalo MODIS','in MODIS window','no intervalo MODIS')
          :t('fuera del intervalo MODIS','outside MODIS window','fora do intervalo MODIS')}</div>}
      <div>{t('Distancia a la huella','Distance to footprint','Distância ao perímetro')} · GlobFire {distance(point.world_m,locale)} · regional {distance(point.regional_m,locale)}</div>
      {t('Ubicación aproximada del parte. La ignición puede situarse en otro lugar.',
         'Approximate report location. Ignition may have occurred elsewhere.',
         'Local aproximado do registo. A ignição pode ter ocorrido noutro local.')}
    </> : point.status==='multiple' || point.status==='ambiguous_key' ?
      t('Varios registros posibles. Sin punto asignado.','Several possible records. No point assigned.','Vários registos possíveis. Sem ponto atribuído.')
      :t('Sin punto verificable por código.','No location verified by ID.','Sem ponto verificável por código.')}
  </div>
}

export function HeatLabel({check,locale}:{check:ThermalCheck;locale:Locale}) {
  const t=translate(locale)
  const kind=check.category
  const labels: Record<string,string> = {
    Wildfire:t('Incendio forestal','Wildfire','Incêndio florestal'),
    Bushfire:t('Incendio de vegetación','Bushfire','Incêndio de vegetação'),
    'Prescribed Burn':t('Quema prescrita','Prescribed burn','Queima prescrita'),
    Unknown:t('Tipo desconocido','Unknown type','Tipo desconhecido'),
    Other:t('Otro tipo','Other type','Outro tipo'),
    'Wildland Fire Use':t('Fuego gestionado','Wildland fire use','Fogo gerido'),
    Complex:t('Complejo de incendios','Fire complex','Complexo de incêndios'),
  }
  const label=kind && (labels[kind==='WF'?'Wildfire':kind==='Prescribed Fire'?'Prescribed Burn':kind]??kind)
  const total=check.counts?.reduce((sum,[m,v])=>sum+m+v,0)
  return <div className="ev-heat-label">
    {label && <span title={kind!}>{label} · </span>}
    <b>{total==null ? t('Sin cobertura FIRMS','No FIRMS coverage','Sem cobertura FIRMS')
      : total.toLocaleString(locale)+' FIRMS'}</b> · ±7 {t('días','days','dias')}
  </div>
}

function Timing({check,locale}:{check:ThermalCheck;locale:Locale}) {
  const [index,select]=useState(7)
  const t=translate(locale)
  const counts=check.counts
  const high=Math.max(1,...(counts??[]).map(([m,v])=>m+v))
  const sum=(i:number)=>counts?.reduce((a,c)=>a+c[i],0)
  const stamp=new Date(Date.parse(check.date)+(index-7)*86400000).toISOString().slice(0,10)
  const day=counts?.[index]
  const low=t('confianza baja','low confidence','confiança baixa')
  const caption=day && [stamp+' UTC','MODIS '+day[0],'VIIRS '+day[1],day[2]+' '+low].join(' · ')
  return <div className="ev-check ev-heat">
    <div>{check.date}{check.code && ' · '+check.code}</div>
    <HeatLabel check={check} locale={locale}/>
    {counts && <>
      <div>MODIS {sum(0)} · VIIRS {sum(1)} · {sum(2)} {low}</div>
      <div className="ev-bars">
        {counts.map(([m,v],i)=><span key={i} aria-hidden="true" className={i===index?'selected':''}>
          <i style={{height:100*(m+v)/high+'%'}}/>
        </span>)}
        <input type="range" min={0} max={14} step={1} value={index}
          aria-label={t('Detecciones por día','Detections by day','Deteções por dia')} aria-valuetext={caption}
          onChange={e=>select(e.target.valueAsNumber)}/>
      </div>
      <div className="ev-axis"><span>−7</span><span>{check.date}</span><span>+7</span></div>
      <output>{caption}</output>
      {t('Centros de píxel dentro del área común, alrededor de la fecha regional. La coincidencia no atribuye el fuego.',
         'Pixel centres in the shared area around the regional date. Coincidence does not establish attribution.',
         'Centros de píxel na área comum perto da data regional. A coincidência não confirma a atribuição.')}
    </>}
  </div>
}

export function OtherDate({other,locale}:{other:Alternate;locale:Locale}) {
  const t = translate(locale)
  return <div className="ev-check ev-other">
    <b>{t('Control de otro año','Different-year control','Controlo de outro ano')}</b> · {other.start} · {percent(other.iou,locale)} IoU
    <div>{other.record}</div>
    {t('Otra huella cercana de la misma fuente, con al menos 365 días de separación.',
      'Nearby footprint from the same source, at least 365 days apart.',
      'Outro perímetro próximo da mesma fonte, com pelo menos 365 dias de separação.')}
    {other.thermalCheck && <Timing check={other.thermalCheck} locale={locale}/>}
  </div>
}

export function CrossChecks({info,locale}:{info:Candidate[9];locale:Locale}) {
  if(!info || (info.group!=='strict' && info.group!=='extension')) return null
  const t=translate(locale)
  const placebo=info.status==='measured'?info.sectors?.contrast:null
  return <div className="ev-cross">
    {!!info.failedRequests && <div className="ev-check">{t('Consultas fallidas en la primera lectura','Failed requests in the first pass','Consultas falhadas na primeira leitura')} · {info.failedRequests}</div>}
    {info.thermalCheck && <Timing key={info.thermalCheck.date} check={info.thermalCheck} locale={locale}/>}
    {info.report && <AgencyCheck point={info.report} locale={locale}/>}
    {info.alternate ? <OtherDate other={info.alternate} locale={locale}/> :
      <div className="ev-check">{t('Sin control comparable de otro año.','No comparable footprint in another year.','Sem controlo comparável de outro ano.')}</div>}
    {info.status==='measured' && <div className="ev-check">{t('Diferencia entre dos mitades del entorno','Difference between halves of the surrounding ring','Diferença entre duas metades do entorno')}
      {' · '}{placebo==null?t('Cobertura insuficiente','Insufficient coverage','Cobertura insuficiente'):
        'Δ dNBR '+Math.abs(placebo).toLocaleString(locale,{maximumFractionDigits:3})}</div>}
    <a {...methodsLink('controls')} target="_blank" rel="noreferrer">{t('Método y controles','Methods and controls','Método e controlos')} ↗</a>
    {' · '}<a href="./evidence/strict.csv" download>{t('Todos los cruces estrictos','All strict pairs','Todos os pares estritos')} ↓ CSV</a>
    {info.thermalCheck && <div>
      <a {...methodsLink('revisit')} target="_blank" rel="noreferrer">{t('Revisión','Revisit','Revisão')} ↗</a>
      {' · '}<a href="./evidence/timing.csv" download>FIRMS ↓ CSV</a>
      {' · '}<a href="./evidence/revisit.csv" download>dNBR ↓ CSV</a>
    </div>}
  </div>
}
