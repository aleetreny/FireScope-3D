import {lazy, Suspense, useState} from 'react'
import {createPortal} from 'react-dom'
import type {Locale} from '../contracts/atlasV2'
import type {Entry} from '../atlas/data'
import {translate} from '../i18n/field'
import {snapshot, type Evidence} from './context'

const Dialog = lazy(()=>import('./Dialog'))
export interface Capture {entry?:Entry; facts:Evidence[]; search:string; accessed:string}
export default function Cite({locale,entry, className='tb-menu'}:{locale:Locale;entry?:Entry;className?:string}) {
  const t=translate(locale)
  const [capture,show]=useState<Capture>()
  return <>
    <button type="button" data-cite className={className} aria-haspopup="dialog" onClick={()=>
      show({entry,facts:snapshot(),search:location.search,accessed:new Date().toISOString().slice(0,10)})}>
      {t('Citar','Cite','Citar')}
    </button>
    {capture && createPortal(<Suspense fallback={<span role="status">…</span>}>
      <Dialog capture={capture} locale={locale} close={()=>show(undefined)}/>
    </Suspense>,document.body)}
  </>
}
