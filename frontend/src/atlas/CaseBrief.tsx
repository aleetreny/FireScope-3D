import { capabilities, firmsEvidence, recordLabel } from './capabilities'
// The record, the most informative observation and its limits, in the same panel.
// All marks are calculated from observations already loaded by the case.
import { useMemo } from 'react'
import type { Locale } from '../contracts/atlasV2'
import { translate, number } from '../i18n/field'
import type { EffisProfile, Entry } from './data'
import { highlight, type MapSeries, type PassFocus } from './brief'

type Props = {
  series: MapSeries & { entry: Entry }
  locale: Locale
  firms?: EffisProfile['firms']
  passes?: PassFocus
  paired: boolean
  thermal?: number
  onMap: (step:number, delivered:boolean) => void
  onMinute: () => void
  onScene?: (side:'surface'|'after') => void
  onFile: () => void
}
function stamp(ms: number, locale: Locale, day = false, precise = false) {
  return new Date(ms).toLocaleString(locale, {
    timeZone:'UTC', day:'numeric',month:'short',year:'numeric',
    ...(!day && {hour:'2-digit',minute:'2-digit',second:precise ? '2-digit' : undefined,hourCycle:'h23' as const}),
  }) + (day ? '' : ' UTC')
}

export function CaseBrief({series,locale,firms,passes,paired,thermal,onMap,onMinute,onScene,onFile}:Props) {
  const t=translate(locale)
  const {entry,steps,unit,dated}=series
  const short = steps.length > 1 && series.times.at(-1)! - series.times[0] < 3600000
  const focus=useMemo(()=>highlight(series),[series])
  const fmt=(v:number,d=0)=>number(locale,v,d)
  const partial=capabilities(entry).incomplete
  const title=!partial && steps.length===1 ? t('Un perímetro','One perimeter','Um perímetro') : recordLabel(entry,locale)
  const context:string[]=[]
  if (entry.collection==='effis' && firms!==undefined) {
    const status=firmsEvidence(firms).status
    if (status==="absent" || firms===null) context.push(t('Sin cobertura FIRMS completa.', 'Incomplete FIRMS coverage.', 'Cobertura FIRMS incompleta.'))
    else if (status==="zero") context.push(t('FIRMS sin detecciones en la ventana.', 'No FIRMS detections in the window.', 'Sem deteções FIRMS na janela.'))
    else {
      const n=fmt(firms.reduce((sum,row)=>sum+row[1],0))
      context.push(n+t(' detecciones FIRMS',' FIRMS detections',' deteções FIRMS'))
      if (passes?.low) context.push(fmt(passes.low)+t(' de confianza baja',' low confidence',' de baixa confiança'))
      if (passes?.shared) context.push(fmt(passes.shared)+t(' compartidas',' shared',' partilhadas'))
    }
  } else if (entry.collection==='world' && entry.signals!==undefined) {
    const n=entry.signals.reduce((sum,row)=>sum+row[4],0)
    context.push(n ? fmt(n)+t(' detecciones FIRMS',' FIRMS detections',' deteções FIRMS')
      : t('Sin detecciones FIRMS en la ventana','No FIRMS detections in the window','Sem deteções FIRMS na janela'))
  } else if (thermal) context.push(fmt(thermal)+t(' detecciones FIRMS',' FIRMS detections',' deteções FIRMS'))
  if (paired && !onScene) context.push(t('Imágenes antes y después','Before and after imagery','Imagens antes e depois'))
  const prec=entry.temporalGranularity
  const limits = partial
    ? t('Faltan datos para mostrar la cartografía completa.', 'The full mapping could not be loaded.', 'Faltam dados para apresentar a cartografia completa.')
    : !steps.length
    ? t('El archivo solo indica una ubicación. Se desconoce el contorno.', 'The archive gives a location without a usable outline.', 'O arquivo indica um local sem perímetro utilizável.')
    : prec==='year' ? t('Solo se conoce el año. No se puede reconstruir el avance diario.', 'Only the year is known. Daily spread is unknown.', 'Só se conhece o ano. A progressão diária é desconhecida.')
    : prec==='unknown' ? t('El archivo no aporta una fecha verificable.', 'No verifiable date in this record.', 'Sem data verificável neste registo.')
    : !dated && firms?.length ? t('La asociación es incierta. Los puntos no trazan el frente.', 'Attribution is uncertain. The points do not trace a fire front.', 'A associação é incerta. Os pontos não traçam a frente.')
    : !dated ? t('La huella final no indica cómo avanzó el fuego.', 'A final footprint cannot show how the fire spread.', 'O perímetro final não indica como o fogo avançou.')
    : unit==='day' ? entry.dateQA ? t('Incertidumbre mediana de fecha','Median date uncertainty','Incerteza mediana da data')+' ±'+fmt(entry.dateQA.median)+t(' días.', ' days.', ' dias.')
      : t('Fecha estimada por MODIS, sin hora.', 'MODIS estimates the day only.', 'Data estimada pelo MODIS, sem hora.')
    : unit==='hour' ? t('Reconstrucción horaria GOFER.', 'Hourly GOFER reconstruction.', 'Reconstrução horária GOFER.')
    : series.delivered ? t('La entrega puede alterar el orden de los mapas.', 'Maps can arrive out of capture order.', 'Os mapas podem chegar fora de ordem.')
    : t('El cambio incluye diferencias de cartografía.', 'Change includes differences in mapping.', 'A variação inclui diferenças de cartografia.')
  const label=focus?.kind==='day' ? t('Día con más celdas fechadas','Most cells dated to one day','Dia com mais células datadas')
    : focus?.kind==='delivery' ? t('Mayor demora de entrega','Longest delivery delay','Maior atraso na entrega')
    : focus?.kind==='change' ? t('Mayor aumento neto cartografiado','Largest mapped net increase','Maior aumento líquido cartografado')
    : passes ? passes.size===1 ? t('Único minuto observado','One observed minute','Único minuto observado')
      : t('Minuto con más detecciones','Most detections in one minute','Minuto com mais deteções') : undefined
  return <section lang={locale} className="ev-summary" data-focus={focus?.kind ?? (passes?'passes':onScene?'scenes':steps.length?'outline':'point')}>
    <div className="ev-heading">
      <b>{title}</b>
      {/^https?:\/\//.test(entry.url) && <a href={entry.url} target="_blank" rel="noreferrer" title={entry.source}>
        {t('Fuente original','Original source','Fonte original')} ↗
      </a>}
    </div>
    {label && <div className="ev-key">{label}</div>}
    {focus?.kind==='day' && <>
      <div className="ev-finding"><strong>{fmt(focus.count)} / {fmt(focus.total)}</strong> ({fmt(focus.count*100/focus.total,1)} %) · {stamp(focus.at,locale,true)}</div>
      <div className="ev-share" aria-hidden="true">
        <i style={{flex:focus.count}}/><i style={{flex:focus.dated-focus.count}}/><i style={{flex:focus.total-focus.dated}}/>
      </div>
      <div>{fmt(focus.dated)} {t('con fecha','dated','com data')} · {fmt(focus.total-focus.dated)} {t('sin fecha única','without a unique date','sem data única')}</div>
    </>}
    {focus?.kind==='delivery' && <div className="ev-finding">
      <strong>{Math.floor(focus.delay/3600000)} h {Math.floor(focus.delay/60000)%60} min</strong>
      <div>{stamp(focus.at,locale)} → {stamp(focus.delivered,locale)}</div>
    </div>}
    {focus?.kind==='change' && <div className="ev-finding">
      <strong>{focus.change<.01?'<'+fmt(.01,2):'+'+fmt(focus.change,2)} ha</strong> · {focus.at-focus.from < 60000 ? fmt((focus.at-focus.from)/1000,2)+' s' : fmt((focus.at-focus.from)/3600000,2)+' h'}
      <div>{stamp(focus.from,locale,false,short)} → {stamp(focus.at,locale,false,short)}</div>
    </div>}
    {passes && <div className="ev-finding">
      <strong>{fmt(passes.count)} / {fmt(passes.total)}</strong> · {stamp(Date.parse(passes.time),locale)}
      {passes.prior && <div>{t('Antes del primer mapa EFFIS','Before the first EFFIS map','Antes do primeiro mapa EFFIS')}</div>}
    </div>}
    {context.length>0 && <div className="ev-caption">{context.join(' · ')}</div>}
    <p>{limits}</p>
    <div className="ev-jump">
      {focus?.kind==='delivery' ? <>
        <button onClick={()=>onMap(focus.index,false)}>{t('Ver captura','View capture','Ver captura')}</button>
        <button onClick={()=>onMap(focus.index,true)}>{t('Ver entrega','View delivery','Ver entrega')}</button>
      </> : focus?.kind==='change' ? <>
        <button onClick={()=>onMap(focus.index-1,false)}>{t('Inicio del intervalo','Interval start','Início do intervalo')}</button>
        <button onClick={()=>onMap(focus.index,false)}>{t('Fin del intervalo','Interval end','Fim do intervalo')}</button>
      </> : focus?.kind==='day' ? <button onClick={()=>onMap(focus.index,false)}>{t('Ver ese día','Show this day','Ver esse dia')}</button>
        : passes && <button onClick={onMinute}>{t('Ver detecciones','View detections','Ver deteções')}</button>}
      {onScene && <>
        <button onClick={()=>onScene('surface')}>{t('Ver antes','View before','Ver antes')}</button>
        <button onClick={()=>onScene('after')}>{t('Ver después','View after','Ver depois')}</button>
      </>}
      {!focus && !passes && !onScene && <button onClick={onFile}>{t('Consultar expediente','Read case file','Consultar dossiê')} →</button>}
    </div>
    {(focus || passes || onScene) && <button className="ev-file" onClick={onFile}>
      {t('Leer el expediente científico','Read the scientific record','Ler o dossiê científico')} <span aria-hidden>→</span>
    </button>}
  </section>
}
