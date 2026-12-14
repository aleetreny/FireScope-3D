import {useRef, useState} from 'react'
import {translate} from '../../i18n/field'
import type {Dossier, Locale, SectionId, CaseToolsProps} from '../../contracts/atlasV2'
import {readSaved, recordKey, instruments, openSaved} from '../survey/measurements'
import {download} from '../twin3d/shared'

type Props=Pick<CaseToolsProps,'entry'|'go'|'locale'|'steps'>&{
  record:Dossier
  describe:(metric:string)=>string
  title:(section:SectionId)=>string
  display:(val:string|number|boolean|null,locale:Locale,key?:string)=>string
}
export function Questions({entry,go,locale,steps,record,describe,display,title}:Props){
  const t=translate(locale)
  const container=useRef<HTMLDivElement>(null)
  const [local]=useState(()=>{try{return readSaved(recordKey({entry}))}catch{return null}})
  const topics:[
    string, SectionId[],string[],string
  ][]=[
    [t('¿Dónde ocurrió?','Where did it happen?','Onde ocorreu?'),['terrain','vegetation','geometry','identity'],
     ['footprintMean','meanM','meanSlopeDeg','rh98Median','country','lon','lat'],
     t('Las alturas proceden de una malla. Una clase de suelo puede abarcar varias parcelas.','Heights come from a grid. A land cover class can span several plots.','As altitudes vêm de uma grelha. Uma classe de solo pode abranger várias parcelas.')],
    [t('¿Qué condiciones había?','What were conditions like?','Que condições havia?'),['weather'],
     ['maxAirTemp','max_temperature_2m','max_wind_speed_10m','min_relative_humidity_2m','minSoilWater0to7','fwiStart','sm_surface','sm_rootzone'],
     t('Son estimaciones para una celda. La humedad del suelo no mide directamente la del combustible.','These are grid estimates. Soil moisture is not a direct reading of fuel moisture.','São estimativas por célula. A humidade do solo não mede diretamente a do combustível.')],
    [t('¿Cómo evolucionó?','How did the fire change?','Como evoluiu?'),['timeline','behaviour','thermal'],
     ['start','end','steps','distinctBurnDates','detections_total','detections','shared_matches','detectionDays'],
     steps.length<2?t('Sin una secuencia de mapas no podemos reconstruir el avance. Un foco de calor tampoco identifica el inicio.','Without a map sequence we cannot reconstruct spread. A heat detection does not identify ignition.','Sem uma sequência de mapas não podemos reconstruir a progressão. Um foco de calor também não identifica o início.'):
      t('Entre dos mapas pudo haber cambios sin registrar. Las fechas indican observaciones.','Changes between observations can go unrecorded. Dates refer to observations.','Podem faltar alterações entre mapas. As datas referem-se às observações.')],
    [t('¿Qué pudo quedar afectado?','What may have been exposed?','O que pode ter sido afetado?'),['geometry','impact','exposure','response'],
     ['measuredArea','areaHa','reportedHa','medianDNBR','ghsl2020','worldpop2020','mappedBuildings1km','natura2000'],
     t('La exposición indica proximidad. Haría falta verificar los daños sobre el terreno. Las estimaciones de población no se suman.','Exposure indicates proximity. Damage needs field confirmation. Do not add population estimates together.','A exposição indica proximidade. Os danos exigem confirmação no terreno. Não some estimativas populacionais.')],
    [t('¿Qué ocurrió después?','What happened afterwards?','O que aconteceu depois?'),['recovery','documents','quality'],
      ['commonPixels','beforeMedianNBR','afterMedianNBR','followUpMedianNBR','rtcVVBefore','rtcVVAfter'],
      t('El cambio en la señal puede deberse a la estación o al uso del suelo. Por sí solo no demuestra recuperación ecológica.','Seasons and land use can change the signal. It alone cannot establish ecological recovery.','A estação e o uso do solo podem alterar o sinal. Só a imagem não prova recuperação ecológica.')],
  ]
  function jump(s:SectionId){
    const target=container.current?.closest('.fd')?.querySelector<HTMLDetailsElement>('details[data-section="'+s+'"]')
    if(!target)return
    target.open=true
    target.querySelector('summary')?.focus({preventScroll:true})
    target.scrollIntoView({block:'start'})
  }
  return <div className="fd-questions" ref={container}>
    {topics.map(([question,sections,keys,caution],i)=>{
      const all=sections.flatMap(k=>record.sections[k].facts)
      const facts=keys.flatMap(key=>all.filter(f=>f.key===key && f.value!=null && f.value!==''))
      return <details key={i}>
        <summary>{question}</summary>
        {facts.map((f,j)=>{
          const s=record.sources.find(x=>x.id===f.source)
          return <div key={j} className="fd-fact">
            <div className="fd-line"><span>{describe(f.key)}</span><b>{display(f.value,locale,f.key)} {f.unit}</b></div>
            <small>{s?.title??f.source}{f.time?' · '+f.time:''}</small>
          </div>
        })}
        {!facts.length&&<p>{t('Esta fuente no da una medida directa para esta pregunta.','This source has no direct measurement for this question.','Esta fonte não fornece uma medição direta para esta pergunta.')}</p>}
        {(facts.length>0||i===2)&&<p>{caution}</p>}
        <div className="fd-deeper">
        {sections.map(k=><button key={k} onClick={()=>jump(k)}>{title(k)} ↓</button>)}
        </div>
      </details>
    })}
    {local===null&&<p role="status">{t('No se pudieron leer tus mediciones.','Unable to read your measurements.','Não foi possível ler as suas medições.')}</p>}
    {!!local?.length&&<details>
      <summary>{t('Mis mediciones locales','My local measurements','As minhas medições locais')} · {local.length}</summary>
      <p>{t('Son dibujos de este navegador. Descarga cada uno por separado.','Private drawings on this browser. Download them separately.','Desenhos privados neste navegador. Descarregue cada um separadamente.')}</p>
      {local.map(m=><div className="fd-fact" key={m.uid}>
        <b>{m.name}</b><small>{instruments(locale)[m.mode]} · {m.created.slice(0,10)}</small>
        <div className="fd-deeper">
        <button onClick={()=>{openSaved(recordKey({entry}),m);go({tool:'twin3d'})}}>{t('Recalcular en el mapa','Recalculate on map','Recalcular no mapa')}</button>
        <button onClick={()=>download(entry.id+'-'+m.mode+'.json',JSON.stringify(m,null,2),'application/json')}>JSON ↓</button>
        </div>
      </div>)}
    </details>}
  </div>
}
