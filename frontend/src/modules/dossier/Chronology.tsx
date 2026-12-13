import { useState } from 'react'
import type { Locale, Dossier } from '../../contracts/atlasV2'
import { translate, number } from '../../i18n/field'
import type { Reading, WindowCounts } from './reading'
import { calendarConflict, findFact } from './reading'

const dateLabel=(time:string,l:Locale,full=false)=>{
  const d=new Date(time)
  return d.toLocaleDateString(l,{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'})
    +(full && time.includes('T') ? ' · '+d.toISOString().slice(11,16)+' UTC':'')
}

const dates=(a:string,b:string,l:Locale)=>{
  if(b<a) return dateLabel(a,l)+' → '+dateLabel(b,l)
  return new Intl.DateTimeFormat(l==='en'?'en-GB':l,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
    .formatRange(new Date(a),new Date(b))
}

export function DateNotice({d,locale:l}:{d:Dossier;locale:Locale}) {
  const t=translate(l)
  const mismatch=calendarConflict(d)
  if(!mismatch)return null
  const {start,end,from,to}=mismatch
  return <aside className="fd-caveat">
    <b>{from>to?t('Fechas de catálogo invertidas','Catalogue dates reversed','Datas do catálogo invertidas'):
      t('Las fechas no coinciden','Dates disagree','As datas não coincidem')}</b>
    <div>{t('Mapas','Maps','Mapas')} · {dates(start,end,l)}</div>
    <div>{t('Catálogo','Catalogue','Catálogo')} · {dates(from,to,l)}</div>
    {t('La comparación de fechas usa los mapas.','Calendar comparisons use map dates.','A comparação de datas usa os mapas.')}
  </aside>
}

type Props={series:Reading; locale:Locale; seek:(i:number)=>void; step?:number}
export function Chronology({series:s,locale:l,seek,step}:Props) {
  const t=translate(l)
  const n=(v:number,d=0)=>number(l,v,d)
  const {bins,kind}=s
  const paired=kind==='modis' && bins[0].detections!=null
  const mapped=kind==='maps'
  const effis=kind==='effis'
  const [cursor,setCursor]=useState<number>()
  const k=Math.min(bins.length-1,cursor??s.peak)
  const b=bins[k]
  const oneDay=mapped && bins[0].time.slice(0,10)===bins.at(-1)!.time.slice(0,10)
  const endpoint=(time:string)=>oneDay ? new Date(time).toISOString().slice(11,16)+' UTC' : dateLabel(time,l)
  const first=endpoint(bins[0].time),last=endpoint(bins.at(-1)!.time)
  const heat=t('Focos de calor','Heat detections','Focos de calor')
  const primary=mapped?t('Superficie cartografiada','Mapped area','Área cartografada'):effis?heat:t('Celdas quemadas (MODIS)','Burned cells (MODIS)','Células ardidas (MODIS)')
  const count=mapped?n(b.value,1)+' ha':n(b.value)
  const title=effis?t('¿Cuándo detectó calor el satélite?', 'When did satellites detect heat?', 'Quando detetou calor o satélite?'):
    mapped?t('¿Cómo cambió el contorno?', 'How did the outline change?', 'Como mudou o contorno?'):
    paired?t('¿Coinciden el área quemada y los focos de calor?', 'Do burned area and heat detections agree?', 'A área ardida e os focos de calor coincidem?'):
    t('¿Qué días ardió según el satélite?','Which days burned, by satellite?','Em que dias ardeu, segundo o satélite?')
  if(effis && !s.detections) return <section className="fd-reading" data-series={kind}>
    <h3>{t('El satélite no detectó focos de calor','Satellites detected no heat','O satélite não detetou focos de calor')}</h3>
    <p>{first} – {last} UTC · FIRMS</p>
    <small>{t('Dentro del contorno, desde siete días antes del primer mapa hasta el último. Un fuego puede pasar inadvertido entre dos pasadas del satélite.',
      'Inside the outline, from seven days before the first map through the last. A fire can be missed between satellite passes.',
      'Dentro do contorno, desde sete dias antes do primeiro mapa até ao último. O fogo pode passar despercebido entre passagens do satélite.')}</small>
  </section>
  const mark=dateLabel(b.time,l,true)
  const unit=mapped?t('Mapa','Map','Mapa'):t('Día','Day','Dia')
  const aria=mark+' · '+primary+' '+count+(paired?' · '+heat+' '+n(b.detections!):'')
  const dx=300/bins.length
  const base=paired?40:58
  const peak=Math.max(1e-8,bins[s.peak].value)
  const most=Math.max(1,bins[s.peakHeat].detections??0)
  const path=(thermal=false)=>bins.map((r,i)=>{
    const v=thermal?r.detections:r.value
    if(!v)return ''
    const h=Math.max(1.5, v*(base-3)/(thermal?most:peak))*(thermal?1:-1)
    return 'M'+(i+.5)*dx+' '+(thermal?base+3:base)+'v'+h
  }).join('')
  return <section className="fd-reading" data-series={kind}>
    <h3>{title}</h3>
    {paired && s.datedDays>0 && <p><b>{s.sharedDays} / {s.datedDays}</b> {t('días con área quemada fechada (MODIS) tienen también focos de calor (FIRMS).','days with dated burned area (MODIS) also have heat detections (FIRMS).','dias com área ardida datada (MODIS) têm também focos de calor (FIRMS).')}
      {s.thermalDays>s.sharedDays && <> {t('Solo focos de calor','Heat detections only','Só focos de calor')} · <b>{n(s.thermalDays-s.sharedDays)} d</b></>}</p>}
    {kind==='modis' && !s.datedDays && <p>{t('Ninguna celda tiene una fecha única.','No cell has a unique date.','Nenhuma célula tem uma data única.')}</p>}
    {effis && <p><b>{n(s.priorCount)} / {n(s.detections)}</b> {t('focos de calor (FIRMS) son de los siete días anteriores al primer mapa de EFFIS.','heat detections (FIRMS) fall in the seven days before the first EFFIS map.','focos de calor (FIRMS) são dos sete dias anteriores ao primeiro mapa do EFFIS.')}</p>}
    {mapped && <p>{n(bins.length)} {t('mapas por orden de captura','maps in capture order','mapas por ordem de captura')}
      {s.declines>0 && <> · {n(s.declines)} {t('con menor área que el anterior','smaller than the previous map','com área menor que o anterior')}</>}</p>}
    <div className="fd-readout">
      <span><i/>{primary} <b>{count}</b></span>
      {paired && <span><i className="heat"/>{heat} <b>{n(b.detections!)}</b></span>}
      {effis && <span>{k<s.priorDays?t('Antes del primer mapa','Before the first map','Antes do primeiro mapa'):t('Entre el primer y el último mapa','Between first and last map','Entre o primeiro e o último mapa')}</span>}
    </div>
    <div className="fd-trace">
      <svg viewBox={'0 0 300 '+(paired?84:61)} preserveAspectRatio="none" aria-hidden>
        {effis && <rect width={s.priorDays*dx} height={base} fill="var(--panel-2)"/>}
        <path d={'M0 '+(base+1)+'h300'} stroke="var(--line)" />
        <path d={path()} strokeWidth={Math.max(.45,Math.min(18,dx*.74))} stroke="var(--fd-mineral)"/>
        {paired && <path d={path(true)} strokeWidth={Math.max(.45,Math.min(18,dx*.74))} stroke="var(--fd-ember)"/>}
        <path d={'M'+((k+.5)*dx)+' 0v90'} stroke="var(--ink)" strokeWidth={1.6}/>
      </svg>
      {bins.length>1 && <input type="range" min={0} max={bins.length-1} value={k}
        aria-label={unit+' · '+title} aria-valuetext={aria}
        onChange={e=>setCursor(+e.target.value)}/>}
    </div>
    {bins.length>1 && <div className="fd-ends"><span>{first}</span><span>{last}</span></div>}
    <div className="fd-cursor">
      {bins.length>1 && <button aria-label={t('Anterior','Previous','Anterior')} disabled={!k} onClick={()=>setCursor(k-1)}>‹</button>}
      <output>{mark}{!mapped && ' UTC'}</output>
      {bins.length>1 && <button aria-label={t('Siguiente','Next','Seguinte')} disabled={k===bins.length-1} onClick={()=>setCursor(k+1)}>›</button>}
    </div>
    {b.step!=null && (b.step===step ?
      <span className="fd-current">✓ {t('Fecha visible en el mapa','Date shown on map','Data visível no mapa')}</span> :
      <button className="fd-seek" onClick={()=>seek(b.step!)}>{t('Ver en el mapa','Show on map','Ver no mapa')} →</button>)}
    {paired && !b.value && <small>{t('Sin mapa nuevo en esta fecha.','No new map on this date.','Sem novo mapa nesta data.')}</small>}
    <small>{bins.length>1 && t('Arrastra sobre el gráfico o usa ‹ › para cambiar de fecha. ','Drag across the chart or use ‹ › to change date. ','Arraste sobre o gráfico ou use ‹ › para mudar de data. ')}
      {mapped?t('Una barra por mapa. El tiempo entre mapas varía. Las revisiones y la zona observada también cambian el área.',
      'One bar per map. Time between maps varies. Revisions and the area observed also change the figure.',
      'Uma barra por mapa. O tempo entre mapas varia. As revisões e a zona observada também alteram a área.'):
      effis?t('El sombreado marca los siete días previos. EFFIS publica fechas sin zona horaria. Los focos no fijan el inicio del fuego.',
        'Shading marks the prior week. EFFIS gives no time zone. Detections cannot fix when the fire started.',
        'O sombreado marca a semana anterior. O EFFIS não indica o fuso horário. Os focos não fixam o início do fogo.'):
      paired?t('Cada serie tiene su propia escala. Coincidir en el día (UTC) no implica coincidir en el mismo lugar.',
        'Each series has its own scale. Sharing a UTC day does not mean the same place.',
        'Cada série tem a sua escala. Coincidir no dia (UTC) não implica o mesmo lugar.'):
      t('Sin serie diaria de focos de calor (FIRMS).','No daily series of heat detections (FIRMS).','Sem série diária de focos de calor (FIRMS).')}</small>
  </section>
}

export function Monthly({windows,d,locale:l}:{windows:WindowCounts[];d:Dossier;locale:Locale}) {
  const t=translate(l)
  const labels=[t('Antes','Before','Antes'),t('Dentro','Within','Dentro'),t('Después','After','Depois')]
  const start=String(findFact(d,'timeline','start')?.value).slice(0,10)
  const end=String(findFact(d,'timeline','end')?.value).slice(0,10)
  return <section className="fd-reading">
    <div className="fd-origin">VIIRS · VNP64A1</div>
    <h3>{t('¿Ardió en las fechas de la ficha?','Did it burn on the record dates?','Ardeu nas datas da ficha?')}</h3>
    <p>{t('Fechas de la ficha','Record dates','Datas da ficha')} · <span className="fd-dates">{dates(start,end,l)}</span></p>
    {windows.map(w=>{
      const total=w.before+w.during+w.after
      const data=[w.before,w.during,w.after]
      const month=new Date(w.month+'-01').toLocaleDateString(l,{month:'long',year:'numeric',timeZone:'UTC'})
      return <div className="fd-month" data-month={w.month} key={w.month}>
        <div className="fd-line"><b>{month}</b><span>{w.valid>0 && <>{number(l,total)} / {number(l,w.valid)} {t('celdas','cells','células')}</>}</span></div>
        {!w.valid ? <p>{t('Sin centros de celda terrestres válidos. No se puede medir la quema.','No valid land cell centres. Burn could not be assessed.','Sem centros de célula terrestres válidos. Não é possível medir a queima.')}</p>:
          !total ? <p>{t('Ninguna celda válida indica quema ese mes.','No valid cell records burning in this month.','Nenhuma célula válida indica queima neste mês.')}</p>:
          <>
            <div className="fd-segments" aria-hidden>{data.map((n,i)=><i key={i} style={{flex:n}}/>)}</div>
            <div className="fd-split">{data.map((n,i)=><span key={i}>{labels[i]} <b>{number(l,n)}</b></span>)}</div>
            {!w.during && <p className="fd-caveat">{t('Todas las fechas de quema quedan fuera de las fechas de la ficha.','All burn dates fall outside the record dates.','Todas as datas de queima ficam fora das datas da ficha.')}</p>}
          </>}
      </div>
    })}
    {windows.some(w=>w.valid>0) && <small>{t('Celdas del contorno que ardieron ese mes, sobre las válidas, antes, dentro o después de las fechas de la ficha. Que las fechas coincidan no prueba que sea este incendio.',
      'Cells in the outline that burned that month, out of valid ones, before, within or after the record dates. Matching dates do not prove it was this fire.',
      'Células do contorno que arderam nesse mês, entre as válidas, antes, dentro ou depois das datas da ficha. A coincidência de datas não prova que seja este incêndio.')}</small>}
  </section>
}
