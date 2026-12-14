import {lazy,Suspense} from 'react'
import type {CaseToolsProps} from '../../contracts/atlasV2'
import {translate} from '../../i18n/field'
import {Layers} from './Layers'
import {useRetryableGrid,useSceneClock} from './shared'
import Workbench from '../survey/Workbench'
import './field.css'
import '../survey/survey.css'

const Dates=lazy(()=>import('../chronoview'))
export default function Twin(p:CaseToolsProps){
  useSceneClock(p)
  const viewing=p.comparingDates
  const t=translate(p.locale)
  const choose=(open:boolean)=>{
    p.pause?.()
    p.go(open?{cv:'swipe',...p.dateView?.()}:{cv:undefined})
  }
  return <>
    <nav className="fs-views" aria-label={t('Trabajar en el mapa','Map tools','Trabalhar no mapa')}>
      <button type="button" aria-pressed={!viewing} onClick={()=>choose(false)}>{t('Medir','Measure','Medir')}</button>
      <button type="button" aria-pressed={!!viewing} onClick={()=>choose(true)}>{t('Comparar fechas','Compare dates','Comparar datas')}</button>
    </nav>
    {viewing?<Suspense fallback={<p role="status">{t('Preparando las dos fechas…','Preparing both dates…','A preparar as duas datas…')}</p>}>
      <Dates {...p}/>
    </Suspense>:<Ground {...p}/>}
  </>
}
function Ground(p:CaseToolsProps){
  const [grid, retry]=useRetryableGrid(p)
  const t=translate(p.locale)
  return <section className="ft">
    {grid===null&&<div className="ft-block" role="status">
      <p>{t('Falta la malla de alturas. Puedes medir en horizontal.','Elevation grid unavailable. Horizontal measurements still work.','Falta a grelha de elevação. Pode medir na horizontal.')}</p>
      <button onClick={retry}>{t('Volver a cargar el relieve','Retry terrain','Recarregar o relevo')}</button>
    </div>}
    <Workbench p={p} grid={grid}/>
    <Layers p={p} grid={grid}/>
  </section>
}
