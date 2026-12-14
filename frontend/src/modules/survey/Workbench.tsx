import { useMemo, useState, useRef, useEffect } from 'react'
import type {CaseToolsProps} from '../../contracts/atlasV2'
import type {Point} from '../../atlas/data'
import {translate,utc} from '../../i18n/field'
import Profile from '../twin3d/ProfileView'
import type {Grid} from '../twin3d/terrain'
import {download} from '../twin3d/shared'
import { Result } from './Result'
import Editor from './editor'
import type {History} from './editor/core'
import {canonical,clearSelection,selectedMeasurement,draft, instruments, modes, readSaved, recordKey, validDrawing, writeSaved, type Instrument, type Measurement} from './measurements'
import {frameAt,known} from './support'
import {invalid} from './geometry'
import {useOverlay} from '../twin3d/overlay'
import './survey.css'

import {setDraft,getDraft,type Draft} from './session'
export default function Workbench({p,grid}:{p:CaseToolsProps; grid?:Grid|null}) {
  const key=recordKey(p)
  const {locale,engine:{map}}=p
  const t=translate(locale), titles=instruments(locale)
  const [recall]=useState(()=>selectedMeasurement(key))
  useEffect(()=>{if(recall)setDraft(key,recall);clearSelection()},[key,recall])
  const [d,set]=useState<Draft>(()=>recall??getDraft(key)??draft())
  const [which,edit]=useState<0|1|2>(0)
  const [version,reset]=useState(0)
  // Keep each side's real edits when switching between two polygons.
  const [histories,hist]=useState<{A?:History;B?:History}>({})
  const beforeEdit=useRef(histories)
  const [receipt,notify]=useState('')
  const [warning,warn]=useState('')
  const [label,name]=useState(d.name??'')
  const [saved,show]=useState<Measurement[]|null>(()=>{try{return readSaved(key)}catch{return null}})
  const undo=useRef(d)
  const {mode}=d
  const dates=known(p)
  const start=d.start<0?dates[0]??-1:d.start
  const end=d.end<0?dates[dates.length-1]??-1:d.end
  const datesOK=mode!=='dates'||(dates.includes(start)&&dates.indexOf(end)>dates.indexOf(start))
  const drawing=useMemo(()=>canonical({...d,start,end}),[d,start,end])
  const title=titles[mode]
  const kind=modes[mode]
  const canFinish=validDrawing(drawing)&&datesOK
  const points=which===2||(!which&&d.second.length)?d.second:d.points
  const snap=useMemo(()=>which?frameAt(p,p.step)?.rings:undefined,[p,which])
  const shadow=useMemo<GeoJSON.Feature[]>(()=>which===1&&d.second.length?[{type:'Feature',geometry:{type:'Polygon',coordinates:[[...d.second,d.second[0]]]},properties:{}}]:which===2?[{type:'Feature',geometry:{type:'Polygon',coordinates:[[...d.points,d.points[0]]]},properties:{}}]:[],[d.points,d.second,which])
  useOverlay(map,'first-sector',shadow)
  const store=(next:Draft,title=label)=>{
    const value={...next,name:title}
    setDraft(key,value)
    set(value)
    notify('')
    warn('')
  }
  const replace=(next:Draft, previous:typeof histories={},title=next.name??'')=>{
    hist(previous)
    store(next,title);reset(n=>n+1);edit(0);name(title)
  }
  useEffect(()=>{
    if(!which)return
    const stage=map.getContainer().closest('.fa-stage')
    stage?.classList.add('is-sketching')
    return ()=>{stage?.classList.remove('is-sketching')}
  },[which,map])
  const begin=(part:1|2)=>{
    p.pause?.()
    beforeEdit.current=histories
    undo.current=d
    edit(part)
    warn('');notify('')
  }
  const finish=()=>{
    if(points.length>512){warn(t('Usa un máximo de 512 vértices por dibujo.','Use up to 512 vertices per drawing.','Use até 512 vértices por desenho.'));return}
    if(kind==='point'?points.length!==1:invalid(points,kind==='polygon')){
      warn(t('Revisa los puntos repetidos y los cruces del dibujo.','Check for duplicate points and crossing edges.','Verifique pontos repetidos e linhas cruzadas.'))
      return
    }
    edit(0)
    if(mode==='sectors'&&which===1&&!d.second.length)begin(2)
  }
  const persist=(change:(list:Measurement[])=>Measurement[],saving=false)=>{
    notify('')
    try{
      const next=change(readSaved(key))
      writeSaved(key,next)
      show(next);warn('')
      if(saving){
        notify(t('Guardado en este navegador','Saved in this browser','Guardado neste navegador')+' · '+next[0].name)
      }
    }catch{warn(t('No se pudo guardar. Descarga una copia.','Could not save. Download a copy.','Não foi possível guardar. Descarregue uma cópia.'))}
  }
  const marker=kind==='point'?t('Señalar un punto','Pick a point','Marcar um ponto'):kind==='line'?t('Trazar línea','Draw line','Traçar linha'):mode==='sectors'?t('Dibujar zona A','Draw area A','Desenhar zona A'):t('Dibujar zona','Draw area','Desenhar zona')
  const help={
    profile:t('Marca dos o más puntos para seguir la pendiente de la ladera.','Mark two or more points to follow the slope.','Marque dois ou mais pontos para seguir a encosta.'),
    length:t('Compara la distancia horizontal con el camino sobre el relieve.','Compare horizontal and terrain distances.','Compare a distância horizontal com a do terreno.'),
    near:t('Acércate primero al lugar. Solo se miden elementos cargados en el mapa.','Zoom in first. Only loaded features are measured.','Aproxime primeiro. Só se medem os elementos carregados.'),
    sectors:t('Dibuja dos zonas para comparar sus pendientes y lo observado dentro de cada una.','Draw two areas to compare slopes and observations.','Desenhe duas zonas para comparar declives e observações.'),
    sight:t('Sitúa al observador para estimar qué terreno queda oculto.','Place the observer to estimate which ground is hidden.','Marque o observador para estimar que terreno fica oculto.'),
    surface:t('Comprueba cuánto aumenta el área al tener en cuenta la pendiente.','See how much slope adds to the area.','Veja quanto aumenta a área devido ao declive.'),
    area:t('Rodea el terreno que quieras medir con tres o más puntos.','Outline the land with three or more points.','Delimite o terreno com três ou mais pontos.'),
    zone:t('Delimita una zona para consultar el relieve y las observaciones que contiene.','Outline an area to read terrain and observations inside it.','Delimite uma zona para consultar o relevo e as observações.'),
    point:t('Toca el mapa para leer la altitud y los datos de ese punto.','Tap the map to read elevation and data here.','Toque no mapa para consultar a altitude e outros dados.'),
    dates:t('Elige dos mapas y dibuja dónde quieres medir el cambio.','Choose two maps and draw where to measure change.','Escolha dois mapas e desenhe onde medir a mudança.'),
  }
  const renderSave=(result:unknown)=>{
    const measurement=()=>({...drawing,uid:crypto.randomUUID(),name:label.trim()||title,created:new Date().toISOString(),result})
    // Export the exact saved record until the inputs or their derived values change.
    const snapshot=()=>{
      const last=receipt&&saved?.[0]
      return last&&JSON.stringify(last.result)===JSON.stringify(result)?last:measurement()
    }
    return <div className="fs-save">
      <label>{t('Nombre de la medición','Measurement name','Nome da medição')}
        <input value={label} placeholder={title} maxLength={100} onChange={e=>{name(e.target.value);setDraft(key,{...d,name:e.target.value});notify('')}}/>
      </label>
      <div className="ft-actions">
        <button disabled={!saved} onClick={()=>persist(old=>[measurement(),...old],true)}>{t('Guardar aquí','Save here','Guardar aqui')}</button>
        <button onClick={()=>download(p.entry.id+'-'+mode+'.json',JSON.stringify(snapshot(),null,2),'application/json')}>{t('Descargar','Download','Descarregar')} · JSON</button>
      </div>
      {receipt&&<p role="status">{receipt}</p>}
      {warning&&<p role="alert">{warning}</p>}
      <small>{t('Solo en este navegador. El enlace público no incluye mediciones.','This browser only. Public links exclude measurements.','Só neste navegador. A ligação pública exclui medições.')}</small>
    </div>
  }
  return <div className="fs-survey" data-vertices={points.length}>
    <div className="ft-block">
    <label className="fs-title">{t('¿Qué quieres medir?','What do you want to measure?','O que quer medir?')}
      <select disabled={!!which} value={mode} data-survey="instrument" onChange={e=>{
        const next=e.target.value as Instrument
        const keep=modes[next]===kind && mode!=='sectors'
        replace(getDraft(key,next)??{...draft(next),points:keep?d.points:[]})
      }}>{(Object.keys(titles) as Instrument[]).filter(k=>k!=='dates'||p.steps.length>1).map(k=><option value={k} key={k}>{titles[k]}</option>)}</select>
    </label>
    {mode==='dates'&&<div>
      {dates.length<2?<p>{t('Avanza hasta el segundo mapa en la cronología.','Advance to the second map on the timeline.','Avance até ao segundo mapa na cronologia.')}</p>:
        (['start','end'] as const).map(k=><label key={k}>{k==='start'?t('Desde','From','Desde'):t('Hasta','To','Até')}
          <select value={dates.includes(drawing[k])?drawing[k]:-1} onChange={e=>store({...d,[k]:+e.target.value})}>
            {!dates.includes(drawing[k])&&<option value={-1} disabled>{t('Aún no disponible','Not yet available','Ainda não disponível')}</option>}
            {dates.map(i=><option value={i} key={i}>{i+1} · {utc(p.steps[i].time)}</option>)}
          </select>
        </label>)}
      {!datesOK&&dates.length>1&&<p>{t('El segundo mapa debe ser posterior.','Choose a later second map.','Escolha um segundo mapa posterior.')}</p>}
    </div>}
    {mode==='sight'&&<div className="fs-options">
      {(['height','target','radius'] as const).map((key,i)=><label key={key}>{[t('Ojos','Eyes','Olhos'),t('Objeto','Target','Alvo'),t('Radio','Radius','Raio')][i]} (m)
        <input type="number" min={i===2?1:0} max={i===2?25000:10000} step="any" value={d[key]} onChange={e=>store({...d,[key]:Number(e.target.value)})}/>
      </label>)}
    </div>}
    {!which&&!canFinish&&datesOK&&<p>{help[mode]}</p>}
    {mode==='sectors'&&which!==0&&<h3>{which===1?t('Zona A','Area A','Zona A'):t('Zona B','Area B','Zona B')}</h3>}
    <Editor key={version+'-'+(points===d.second?'B':'A')} map={map} mode={kind} locale={locale} active={!!which} points={points}
      initialHistory={histories[points===d.second?'B':'A']}
      onChange={(path:Point[],h)=>{
        hist(prev=>({...prev,[which===2?'B':'A']:h}))
        store({...d,[which===2?'second':'points']:path})
      }}
      onCancel={()=>replace(undo.current,beforeEdit.current,label)} onFinish={finish} snap={snap}/>
    {!which&&datesOK&&<div className="ft-actions">
      <button className="ft-main" onClick={()=>begin(1)}>{d.points.length?(mode==='sectors'?t('Editar A','Edit A','Editar A'):t('Editar dibujo','Edit drawing','Editar desenho')):marker}</button>
      {mode==='sectors'&&!invalid(d.points,true)&&<button onClick={()=>begin(2)}>{d.second.length?t('Editar B','Edit B','Editar B'):t('Dibujar B','Draw B','Desenhar B')}</button>}
      {!!d.points.length&&<button onClick={()=>replace(draft(mode))}>{t('Borrar','Clear','Limpar')}</button>}
    </div>}
    {mode==='sight'&&!which&&points.length===1&&!canFinish&&<p role="alert">{t('Indica alturas de 0 a 10.000 m y un radio de 1 a 25.000 m.','Set heights from 0 to 10,000 m and radius from 1 to 25,000 m.','Use alturas de 0 a 10.000 m e um raio de 1 a 25.000 m.')}</p>}
    {which!==0&&warning&&<p role="alert">{warning}</p>}
    </div>
    {mode==='profile'&&canFinish&&<Profile vertices={points} grid={grid} p={p}/>}
    {canFinish && !which&&<>
      <Result d={drawing} p={p} grid={grid}>{renderSave}</Result>
    </>}
    {canFinish&&!which&&<div className="ft-block ft-actions">
      <button onClick={()=>p.go({tool:'dossier'})}>{t('Contrastar con el expediente','Check against the record','Conferir com o dossiê')}</button>
      <button onClick={()=>p.go({tool:'proTools'})}>{t('Anotar o exportar','Annotate or export','Anotar ou exportar')}</button>
    </div>}
    {!which&&!canFinish&&warning&&<p role="alert">{warning}</p>}
    {saved===null&&<p role="alert">{t('No se puede abrir el archivo local.','Could not open local storage.','Não é possível abrir o arquivo local.')}</p>}
    {!!saved?.length&&!which&&<div className="ft-block">
      <h3>{t('En este navegador','On this browser','Neste navegador')} · {saved.length}</h3>
      {saved.map(m=><div className="ft-actions" key={m.uid}>
        <button onClick={()=>replace(m)}>{m.name}</button>
        <button onClick={()=>{if(confirm(t('¿Eliminar esta medición?','Delete this measurement?','Eliminar esta medição?')))persist(list=>list.filter(a=>a.uid!==m.uid))}}>{t('Eliminar','Delete','Eliminar')}</button>
      </div>)}
    </div>}
  </div>
}
