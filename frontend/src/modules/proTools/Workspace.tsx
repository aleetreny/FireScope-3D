import {useState} from 'react'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import {translate} from '../../i18n/field'
import {download} from '../twin3d/shared'
import type {Imported, Library} from './records'
import {attach,capture,decodeProject,edition,encodeProject,maxSize,projectKey,type Project} from './project'
import {selection} from '../survey/session'
import {recordKey} from '../survey/measurements'

type Props={p:CaseToolsProps;file?:Imported;restore:(library:Library,file?:Imported)=>void}
export default function Workspace({p,file,restore}:Props){
 const id=recordKey(p),key=projectKey+id
 const copies=projectKey+'copies/'+encodeURIComponent(id)+'/'
 const list=()=>{try{return Object.keys(localStorage).filter(k=>k.startsWith(copies)).map(k=>k.slice(copies.length)).sort()}catch{return []}}
 const [saved,reload]=useState(list)
 const [title,rename]=useState('')
 const [incoming,preview]=useState<Project>()
 const [message,say]=useState(''), [busy,work]=useState(false)
 const t=translate(p.locale)
 const locked=t('No se puede leer el archivo o está dañado. Conservas el trabajo actual.','Unreadable or damaged file. Your current work is unchanged.','Ficheiro ilegível ou danificado. O seu trabalho mantém-se.')
 const storage=t('No se ha podido guardar. Comprueba el espacio o descarga un archivo.','Could not save. Check available space or download a file.','Não foi possível guardar. Verifique o espaço ou descarregue um ficheiro.')
 async function save(local:boolean,copyName=''){
   say('');work(true);p.pause?.()
   try{
     const body=await encodeProject(capture(p,id,file))
     if(local){
       const slot=copyName?copies+copyName:key
       if(copyName&&localStorage.getItem(slot)!=null){
         say(t('Ya hay una copia con ese nombre. Elige otro.','That name is already in use. Pick another.','Já existe uma cópia com esse nome. Escolha outro.'))
         return
       }
       if(localStorage.getItem(slot)&&!confirm(t('¿Reemplazar la copia de este proyecto en este navegador?','Replace the saved copy of this project on this browser?','Substituir a cópia guardada deste projeto neste navegador?')))return
       localStorage.setItem(slot,body)
       if(copyName){reload(list());rename('')}
       say(t('Copia guardada en este navegador.','Copy saved in this browser.','Cópia guardada neste navegador.'))
     }else download(p.entry.id+'.fireline.json',body,'application/json')
   }catch{say(storage)}finally{work(false)}
 }
 async function read(f?:File,slot=key){
   work(true);preview(undefined);say('')
   try{
     if(f&&f.size>maxSize)throw Error()
     const body=f?await f.text():localStorage.getItem(slot)
     if(!body){say(t('Todavía no hay una copia guardada.','No saved copy yet.','Ainda não há uma cópia guardada.'));return}
     const incoming=await decodeProject(body)
     if(incoming.id!==id){
      say(t('Archivo de otro incendio. Ábrelo en su ficha','File from a different fire. Open it in its record','Ficheiro de outro incêndio. Abra-o na respetiva ficha')+' · '+incoming.name+' · '+incoming.id)
      return
     }
     preview(incoming)
   }catch{say(locked)}finally{work(false)}
 }
 const changed=incoming && (incoming.edition!==edition(p)||incoming.source!==p.entry.source||Object.keys(incoming.view.layers).some(k=>!Object.prototype.hasOwnProperty.call(p.layers,k))||
   (incoming.view.timestamp!=null&&p.steps[incoming.view.step]?.time!==incoming.view.timestamp))
 function apply(project:Project){
   try{
     if(file&&!confirm(t('¿Sustituir el perímetro que tienes abierto?','Replace the currently open outline?','Substituir o perímetro aberto?')))return
     const drawing=selection(id)
     if(drawing&&project.selection&&JSON.stringify(drawing)!==JSON.stringify(project.selection)&&
       !confirm(t('¿Sustituir el dibujo activo? Se conservarán las mediciones guardadas.','Replace the active sketch? Saved measurements will be retained.','Substituir o desenho ativo? As medições guardadas serão mantidas.')))return
     const href='?'+new URLSearchParams({case:p.entry.id,...(p.entry.year?{gy:String(p.entry.year)}:{}),tool:'proTools',lang:p.locale})
     const library=attach(project,id,href)
     restore(library,project.file)
     const partial=p.restoreView?.(project.view)
     preview(undefined)
     say(changed||partial?t('Revisa las capas y fechas. Parte de la vista o del origen ha cambiado.','Review layers and dates. Part of the view or source has changed.','Verifique as camadas e datas. Parte da vista ou da fonte mudou.'):t('Vista recuperada. Las notas y medidas se han combinado con las de este navegador.','View restored. Notes and measurements merged with this browser’s work.','Vista recuperada. Juntámos notas e medições às deste navegador.'))
   }catch{say(storage)}
 }
 return <details className="ft-block fp-project">
  <summary>{t('Guardar o abrir un proyecto','Save or open a project','Guardar ou abrir um projeto')}</summary>
  <p>{t('Compartir envía una vista pública. El proyecto incluye tu cámara, fecha, capas, dibujo terminado, mediciones guardadas, notas y perímetro importado. Guárdalo antes de cambiar de equipo.','Share sends a public view. The project includes your camera, date, layers, finished sketch, saved measurements, notes and imported outline. Save before changing devices.','Partilhar envia uma vista pública. O projeto inclui câmara, data, camadas, desenho concluído, medições guardadas, notas e perímetro importado. Guarde antes de mudar de equipamento.')}</p>
  <small>{t('El archivo es privado. No incluye vídeos ni copia los mapas de los proveedores.','The file is private. Videos and providers’ maps are excluded.','O ficheiro é privado. Os vídeos e mapas dos fornecedores ficam de fora.')}</small>
  <fieldset disabled={busy}>
    <button onClick={()=>save(true)}>{t('Guardar aquí','Save here','Guardar aqui')}</button>
    <button onClick={()=>read()}>{t('Reabrir copia local','Reopen local copy','Reabrir cópia local')}</button>
    <details>
      <summary>{t('Duplicar o revisar copias','Duplicate or review copies','Duplicar ou rever cópias')}{saved.length?' · '+saved.length:''}</summary>
      <label>{t('Nombre de la copia','Copy name','Nome da cópia')}
        <input type="text" maxLength={80} value={title} onChange={e=>rename(e.target.value)}/>
      </label>
      <button disabled={!title.trim()} onClick={()=>save(true,title.trim())}>{t('Guardar otra copia','Save another copy','Guardar outra cópia')}</button>
      {saved.map(title=><div key={title} className="ft-actions">
        <button onClick={()=>read(undefined,copies+title)}>{title}</button>
        <button aria-label={t('Eliminar','Delete','Eliminar')+' '+title} onClick={()=>{
          if(!confirm(t('¿Eliminar esta copia?','Delete this copy?','Eliminar esta cópia?')+' '+title))return
          try{localStorage.removeItem(copies+title);reload(list());say('')}catch{say(storage)}
        }}>×</button>
      </div>)}
    </details>
    <button className="ft-main" onClick={()=>save(false)}>{t('Descargar proyecto privado','Download private project','Descarregar projeto privado')}</button>
    <label>{t('Abrir archivo de proyecto','Open project file','Abrir ficheiro de projeto')}
      <input type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void read(f)}}/>
    </label>
  </fieldset>
  {incoming&&<>
    <p>{incoming.name} · {incoming.created.slice(0,10)}</p>
    <p>{incoming.notes.length} {t('notas','notes','notas')} · {incoming.measurements.length} {t('mediciones','measurements','medições')}</p>
    {changed&&<p role="alert">{t('La edición o las fechas han cambiado. No se garantiza la misma lectura.','Edition or dates have changed. Readings may differ.','A edição ou as datas mudaram. Os valores podem diferir.')}</p>}
    <div className="ft-actions">
      <button onClick={()=>apply(incoming)}>{t('Restaurar y combinar','Restore and merge','Restaurar e juntar')}</button>
      <button onClick={()=>preview(undefined)}>{t('Cancelar','Cancel','Cancelar')}</button>
    </div>
  </>}
  <div role="status">{message}</div>
 </details>
}
