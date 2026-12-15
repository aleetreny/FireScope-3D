import {useEffect, useRef, useState} from 'react'
import type {Locale} from '../contracts/atlasV2'
import type {Capture} from './index'
import {translate} from '../i18n/field'
import {formats, format, reference, software, identifier, type Format} from './format'
import './style.css'

export default function Dialog({capture,locale,close}:{capture:Capture;locale:Locale;close:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const box=useRef<HTMLTextAreaElement>(null)
  const [style,setStyle]=useState<Format>('APA')
  const [detail,setDetail]=useState(true)
  const [include,allow]=useState(false)
  const [message,notify]=useState('')
  const t=translate(locale)
  const ref=reference(capture.entry,capture.facts,capture.search,capture.accessed)
  const text=format(ref,style,include,detail)
  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    return ()=>el.close()
  },[])
  async function copy(){
    try {
      await navigator.clipboard.writeText(text)
      notify(t('Cita copiada','Citation copied','Citação copiada'))
    } catch {
      box.current?.select()
      notify(t('Copia el texto seleccionado','Copy the selected text','Copie o texto selecionado'))
    }
  }
  function save(){
    const link=document.createElement('a')
    const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}))
    link.href=url
    link.download='fireline-'+(capture.entry?.id || 'atlas')+'-'+style+'.'+(style==='BibTeX'?'bib':style==='RIS'?'ris':'txt')
    link.click()
    setTimeout(()=>URL.revokeObjectURL(url),30000)
  }
  return <dialog className="fl-cite" ref={dialog} lang={locale} aria-labelledby="cite-title"
    onClose={close} onClick={e=>{if(e.target===dialog.current)dialog.current.close()}}
    onKeyDown={e=>e.stopPropagation()}>
    <article>
      <header><h2 id="cite-title">{t('Cómo citar','How to cite','Como citar')}</h2>
        <button type="button" onClick={()=>dialog.current?.close()}>{t('Cerrar','Close','Fechar')}</button></header>
      <strong>{ref.label || 'Fireline Atlas'}</strong>
      <p>{t('Cita el atlas junto con las fuentes de los datos que has usado. La referencia incluye la edición y el enlace a la consulta.',
        'Cite the atlas and the original sources of the data you used. The reference includes the edition and a link to the query.',
        'Cite o atlas e as fontes originais dos dados que utilizou. A referência inclui a edição e a ligação à consulta.')}</p>
      <label><input type="checkbox" checked={detail} onChange={e=>{setDetail(e.target.checked);allow(false);notify('')}}/>
        {t('Añadir datos y enlace de esta consulta','Include evidence and link for this query','Incluir dados e ligação desta consulta')}</label>
      {detail && ref.coordinates && <label><input type="checkbox" checked={include} onChange={e=>{allow(e.target.checked);notify('')}}/>
        {t('Incluir coordenadas en la cita. El enlace no guarda el dibujo. Conserva también el JSON de la medición.',
        'Include coordinates in the citation. The link omits the drawing. Keep the measurement JSON too.',
        'Incluir coordenadas na citação. A ligação não guarda o desenho. Guarde também o JSON da medição.')}</label>}
      <div>{formats.map(f=><button key={f} aria-pressed={style===f} onClick={()=>{setStyle(f);notify('')}}>{f}</button>)}</div>
      <textarea ref={box} readOnly aria-label={style} value={text}/>
      <div><button className="primary" onClick={copy}>{t('Copiar cita','Copy citation','Copiar citação')}</button>
        <button onClick={save}>{t('Descargar','Download','Descarregar')}</button>
        <span role="status">{message}</span></div>
      <footer><a href={identifier} target="_blank" rel="noreferrer">{software.doi || 'GitHub · v'+software.version} ↗</a>
        <a href={software.repository+'/blob/v'+software.version+'/REPRODUCIBILITY.md'} target="_blank" rel="noreferrer">
        {t('Reproducir el análisis','Reproduce the analysis','Reproduzir a análise')} ↗</a></footer>
    </article>
  </dialog>
}
