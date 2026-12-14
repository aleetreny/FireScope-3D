// Tools operate on the same selected case and map. Keep large dependencies out of the explorer bundle.
import { Component, Suspense, useState, useEffect, useCallback, useMemo, type ComponentType, type ReactNode } from 'react'
import type { CaseToolsProps, Locale, ToolId } from '../contracts/atlasV2'
import { translate } from '../i18n/field'
import { assetUrl } from '../lib/edition'
import { useDossier } from '../modules/dossier/record'
import { recordTools, type RecordTool } from './toolScope'
import './tools.css'

const labels: Record<RecordTool, [string, string, string]> = {
  dossier: ['Read the case file', 'Consultar el expediente', 'Consultar o dossiê'],
  twoClocks: ['When did maps arrive?', '¿Cuándo llegó el mapa?', 'Quando chegou o mapa?'],
  compare: ['Find similar fires', 'Buscar fuegos similares', 'Procurar fogos parecidos'],
  twin3d: ['Measure on the map', 'Medir en el mapa', 'Medir no mapa'],
  analyst: ['Ask about this fire', 'Preguntar por este fuego', 'Perguntar pelo incêndio'],
  proTools: ['Take notes or export', 'Anotar o descargar', 'Anotar ou descarregar'],
}
const subject: Record<RecordTool, [string, string, string]> = {
  dossier: ['Sources', 'Fuentes', 'Fontes'],
  twoClocks: ['Copernicus', 'Copernicus', 'Copernicus'],
  compare: ['Compare', 'Comparar', 'Comparar'],
  twin3d: ['Area · slope', 'Área · pendiente', 'Área · declive'],
  analyst: ['Figures', 'Cifras', 'Valores'],
  proTools: ['GIS · PDF', 'SIG · PDF', 'SIG · PDF'],
}
const dictionary = {
  en: ['Explore this fire', 'Return to details', 'Loading…', 'This tool could not load.', 'Reload', 'Language'],
  es: ['Explora este incendio', 'Volver a la ficha', 'Cargando…', 'No se pudo cargar la herramienta.', 'Recargar', 'Idioma'],
  pt: [
    'Explore este incêndio',
    'Voltar aos detalhes',
    'A carregar…',
    'Não foi possível carregar a ferramenta.',
    'Recarregar',
    'Idioma',
  ],
}
const modules = import.meta.glob<{ default: ComponentType<CaseToolsProps> }>(['../modules/*/index.tsx', '!../modules/{lab,vision}/index.tsx'])
// Resolve a requested module explicitly. React's fallback reveal delay can leave an
// interactive map next to an obsolete "Loading" panel after the code has arrived.
function onDemand(load: () => Promise<{default: ComponentType<CaseToolsProps>}>) {
  let ready: ComponentType<CaseToolsProps> | undefined
  return function RequestedTool(props: CaseToolsProps) {
    const [Tool, setTool] = useState(() => ready)
    const [failed, setFailed] = useState(false)
    useEffect(() => {
      if (Tool || failed) return
      let active = true
      load().then(({default: module}) => {
        ready = module
        if (active) setTool(() => module)
      }, () => { if (active) setFailed(true) })
      return () => { active = false }
    }, [Tool, failed])
    if (Tool) return <Tool {...props} />
    const copy = dictionary[props.locale]
    if (failed) return <div className="section" role="alert">{copy[3]} <button onClick={() => setFailed(false)}>{copy[4]}</button></div>
    return <p role="status" className="section">{copy[2]}</p>
  }
}
const available = new Map<ToolId, ComponentType<CaseToolsProps>>(
  (Object.keys(labels) as RecordTool[]).flatMap((id) => {
    const load = modules['../modules/' + id + '/index.tsx']
    return load ? [[id, onDemand(load)] as const] : []
  }),
)

export function toolFrom(q?: URLSearchParams) {
  const id = q?.get('tool') as RecordTool
  return recordTools(q?.get('case') ?? '').includes(id) && available.has(id) ? id : undefined
}

export function localeFrom(q?: URLSearchParams): Locale {
  const lang = q?.get('lang')
  return lang === 'pt' || lang === 'es' ? lang : 'en'
}

type Nav = Pick<CaseToolsProps, 'go' | 'locale'> & { id: string; tool?: ToolId; dates?:boolean; comparingDates?:boolean; choose: (tool?: ToolId, dates?:boolean) => void }

export function ToolBar({ id, tool, locale, go, choose, dates, comparingDates }: Nav) {
  const tools = recordTools(id)
  const idx = locale === 'es' ? 1 : locale === 'pt' ? 2 : 0
  const copy = dictionary[locale]
  const language = (
    <select value={locale} aria-label={copy[5]} onChange={(e) => go({ lang: e.target.value }, true)}>
      <option value="en">EN</option>
      <option value="es">ES</option>
      <option value="pt">PT</option>
    </select>
  )
  if (!tool)
    return (
      <div className="fa-tool-bar shelf" lang={locale}>
        <span className="fa-shelf-h">
          {copy[0]}
        </span>
        {language}
        <div className="fa-shelf ruled-list" role="group" aria-label={copy[0]}>
          {tools.flatMap((id) => [
            <button key={id} data-id={id} type="button" title={labels[id][idx]} aria-label={labels[id][idx]} onClick={() => choose(id)}>
              <span>{labels[id][idx]}</span>
              <small aria-hidden="true" data-note={subject[id][idx]} />
            </button>,
            id==='twin3d'&&dates&&<button key="dates" data-dates type="button" onClick={()=>choose(id,true)}>
              <span>{['Compare dates','Comparar fechas','Comparar datas'][idx]}</span>
              <small aria-hidden="true" data-note={['Same place','Mismo lugar','Mesmo lugar'][idx]} />
            </button>,
          ])}
        </div>
      </div>
    )
  return (
    <div className="fa-tool-bar" lang={locale}>
      {/* with a tool open the way back is a compact arrow, so the tool's own name is never cut */}
      <button type="button" title={copy[1]} aria-label={copy[1]} className="back" onClick={() => choose(undefined)}>
        <span aria-hidden="true">←</span>
      </button>
      <select value={tool} aria-label={copy[0]} onChange={(e) => choose((e.target.value || undefined) as ToolId | undefined)}>
        <option value="">{copy[1]}</option>
        {tools.map((id) => (
          <option key={id} value={id}>
            {id==='twin3d'&&comparingDates ? ['Compare dates','Comparar fechas','Comparar datas'][idx] : labels[id][idx]}
          </option>
        ))}
      </select>
      {language}
    </div>
  )
}

export class ToolBoundary extends Component<{ children: ReactNode; locale: Locale }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    const copy = dictionary[this.props.locale]
    if (this.state.failed)
      return (
        <div className="section" role="alert">
          {copy[3]}{' '}
          <button className="btn-ghost" onClick={() => location.reload()}>
            {copy[4]}
          </button>
        </div>
      )
    return this.props.children
  }
}

type Bound = Omit<CaseToolsProps, 'assetUrl' | 'setLocale' | 'dossier'> & { tool: ToolId }
export function Retrieval({ state, retry, locale }: { state: CaseToolsProps['dossierState']; retry: () => void; locale: Locale }) {
  const t = translate(locale)
  return (
    <div data-dossier-state={state} role="status">
      {state === 'pending' && (
        <p className="section">
          {t('Comprobando fuentes adicionales…', 'Checking additional sources…', 'A verificar fontes adicionais…')}
        </p>
      )}
      {(state === 'error' || state === 'partial') && (
        <div className="section fa-load-notice">
          <span>
            {state === 'error'
              ? t(
                  'Expediente incompleto. Solo hay datos locales.',
                  'Incomplete record. Local data only.',
                  'Registo incompleto. Apenas dados locais.',
                )
              : t('Falta una fuente complementaria.', 'Supplementary source unavailable.', 'Falta uma fonte complementar.')}
          </span>
          <button type="button" onClick={retry}>
            {t('Reintentar', 'Retry', 'Repetir')}
          </button>
        </div>
      )}
    </div>
  )
}

export function ToolBody({ tool, ...p }: Bound) {
  const Tool = available.get(tool)!
  const { go, locale, entry } = p
  const key = [tool, entry.year, entry.id].join('/')
  const setLocale = useCallback((lang: Locale) => go({ lang }, true), [go])
  const base = useMemo(
    () => ({
      entry,
      steps: p.steps,
      context: p.context,
      spectral: p.spectral,
      analysis: p.analysis,
      profile: p.profile,
      hotspots: p.hotspots,
    }),
    [entry, p.steps, p.context, p.spectral, p.analysis, p.profile, p.hotspots],
  )
  const { dossier, dossierState, retry } = useDossier(base, tool !== 'twoClocks' && tool !== 'compare' && tool !== 'twin3d')
  return (
    <div className="fa-tool-body" data-tool={tool} lang={locale}>
      <ToolBoundary key={key} locale={locale}>
        <Suspense
          fallback={
            <p className="section" role="status">
              {dictionary[locale][2]}
            </p>
          }
        >
          {dossier && <Retrieval state={dossierState} retry={retry} locale={locale} />}
          <Tool {...p} dossier={dossier} dossierState={dossierState} assetUrl={assetUrl} setLocale={setLocale} />
        </Suspense>
      </ToolBoundary>
    </div>
  )
}
