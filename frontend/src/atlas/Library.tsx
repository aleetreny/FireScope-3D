import Cite from '../citation'
import { lazy, Suspense, useEffect, useState } from 'react'
import type { CaseToolsProps, Locale } from '../contracts/atlasV2'
import { assetUrl } from '../lib/edition'
import { translate } from '../i18n/field'
import { Logo } from '../components/Icon'
import { atlasTitles, explorerQuery, type AtlasTool } from './toolScope'
import { ToolBoundary, localeFrom } from './Tools'
import './atlas.css'
import './library.css'

const Vision = lazy(() => import('../modules/vision'))
const Lab = lazy(() => import('../modules/lab'))
const Archive = lazy(() => import('./MapArchive'))

// A global tool owns its document. Only an explicit link from a model example
// opens a record. Do not initialise the corpus, case clock or 3D scene here.
const go: CaseToolsProps['go'] = (changes) => {
  const next = new URLSearchParams(location.search)
  if (changes.case) next.delete('tool')
  for (const [key,v] of Object.entries(changes)) {
    if (v === undefined) next.delete(key)
    else next.set(key,v)
  }
  if (changes.case) location.assign('?' + next)
  else history.replaceState(null, '', '?' + next)
}

export default function Library({tool}: {tool: AtlasTool}) {
  const [locale, setLocale] = useState(() => localeFrom(new URLSearchParams(location.search)))
  const t=translate(locale)
  const title=atlasTitles(locale)[tool]
  const returnQuery = explorerQuery(new URLSearchParams(location.search)).toString()
  const home=returnQuery ? '?' + returnQuery : './'
  useEffect(()=>{
    document.documentElement.lang=locale
    document.title=title+' · Fireline Atlas'
  },[locale,title])
  const language=(value:Locale)=>{
    go({lang:value})
    setLocale(value)
  }
  return <div className="fa library" lang={locale} data-library={tool}>
    <header className="topbar fa-top">
      <a className="brand" href={home} aria-label="Fireline Atlas"><Logo/><span>Fireline Atlas</span></a>
      <a href={home} className="fa-backbtn" aria-label={t('Volver al atlas','Back to the atlas','Voltar ao atlas')}>← Atlas</a>
      <Cite locale={locale}/>
      <select className="plate-lang" aria-label={t('Idioma','Language','Idioma')} value={locale} onChange={e=>language(e.target.value as Locale)}>
        <option value="en">EN</option><option value="es">ES</option><option value="pt">PT</option>
      </select>
    </header>
    <main className={'fa-tool-body library-content '+(tool==='twoClocks'?'archive':'standalone')} data-tool={tool}>
      <h1>{title}</h1>
      <ToolBoundary locale={locale}>
        <Suspense fallback={<p role="status">{t('Cargando…','Loading…','A carregar…')}</p>}>
          {tool==='vision' ? <Vision {...{locale,assetUrl}}/> :
           tool==='lab' ? <Lab {...{locale,assetUrl,go}}/> : <Archive {...{locale,assetUrl,go}}/>}
        </Suspense>
      </ToolBoundary>
    </main>
  </div>
}
