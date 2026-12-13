import { capabilities, opensDirectly, recordLabel } from './capabilities'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Icon, Logo } from '../components/Icon'
import { useLayout } from '../lib/layout'
import { useDismiss } from '../lib/ui'
import { corpus, type LayerId, type ListRow } from './corpus'
import { country, range, type Box, type Entry } from './data'
import { Engine, orthoStore, type Status } from './map/engine'
import { ATTRIBUTION, PNOA_CREDIT, PNOA_LINK, type Base } from './map/style'
import { evidenceMask } from './evidence'
import type {Locale} from '../contracts/atlasV2'
import { translate, hectares } from '../i18n/field'
import World, { parseLayers, type Pick } from './World'
import './atlas.css'

const WithoutLocation = lazy(() => import('../modules/dossier').then(m=>({default:m.WithoutLocation})))
const LazyCase = lazy(() => import('./Case'))
export type Go = (changes: Record<string, string | undefined>, replace?: boolean) => void

// Old links keep working: ?atlas=europe|spain|effis|world with case, year, cell, bin and country.
const AREAS: Record<string, Box> = {
  europe: [-12, 30, 32, 47],
  spain: [-9.9, 35.6, 4.6, 44],
  effis: [-25, 33, 45, 71],
}
function migrate(raw: URLSearchParams) {
  const q = new URLSearchParams(raw)
  const legacy = q.get('atlas')
  const hint: { box?: Box; cell?: [number, number]; fit?: boolean } = {}
  if (!legacy) return { q, hint }
  q.delete('atlas')
  if (AREAS[legacy] && !q.has('case')) hint.box = AREAS[legacy]
  if (legacy === 'world') {
    const y = Number(q.get('year'))
    if (q.has('case')) {
      if (y) q.set('gy', String(y))
      q.delete('year')
    }
    if (q.has('cell') && y) hint.cell = [y, Number(q.get('cell'))]
    q.set('layers', 'replay,scar,event')
  }
  const bin = q.get('bin')
  if (bin && /^-?[\d.]+,-?[\d.]+$/.test(bin)) {
    const [x, y] = bin.split(',').map(Number)
    if (Math.abs(x) <= 180 && Math.abs(y) <= 90) hint.box = [x - 0.25, y - 0.25, x + 0.25, y + 0.25]
  }
  if (q.get('country') || q.get('q')) hint.fit = true
  for (const k of ['cell', 'bin', 'with', 'sort', 'against'].filter((k) => k !== 'against' || !q.has('case'))) q.delete(k)
  return { q, hint }
}
function camera(q: URLSearchParams, host:HTMLElement) {
  const at = (q.get('at') ?? '').split(',').map(Number)
  if (at.length >= 3 && at.every(Number.isFinite)) return { center: [at[0], at[1]] as [number, number], zoom: at[2], bearing: at[3] ?? 0, pitch: at[4] ?? 0 }
  // the whole globe, as large as the free part of the screen allows
  const {clientHeight:h,clientWidth:w}=host
  const zoom = Math.min(2.4, Math.max(0, Math.log2((Math.min(h * 0.87, w * 0.91) * Math.PI) / 512)))
  return { center: [2, 32] as [number, number], zoom, bearing: 0, pitch: 0 }
}

export default function Atlas({ directCase }: { directCase?: typeof import('./Case').default }) {
  const CaseView = directCase ?? LazyCase
  const layout = useLayout()
  const phone = layout === 'phone'
  const [boot] = useState(() => {
    const m = migrate(new URLSearchParams(location.search))
    if (m.q.toString() !== new URLSearchParams(location.search).toString()) history.replaceState(null, '', m.q.toString() ? '?' + m.q : location.pathname)
    return m
  })
  const [q, setQ] = useState(boot.q)
  const host = useRef<HTMLDivElement>(null)
  const [engine, setEngine] = useState<Engine>()
  const [mapReady, setMapReady] = useState(false)
  const [indexReady, setIndexReady] = useState(false)
  const [bootFailed, setBootFailed] = useState(false)
  const [status, setStatus] = useState<Status>()
  const base: Base = q.get('base') === 'map' ? 'map' : 'satellite'
  const worldCam = useRef<{ center: [number, number]; zoom: number; pitch: number; bearing: number }>(undefined)
  const caseId = q.get('case') ?? ''
  const caseYear = Number(q.get('gy')) || undefined
  const ready = mapReady && (!!caseId || indexReady)
  const animateCase = !!caseId && indexReady

  const go: Go = useCallback((changes, replace = false) => {
    const next = new URLSearchParams(location.search)
    if ('tool' in changes && changes.tool !== 'dossier') next.delete('climate')
    if ('tool' in changes || 'case' in changes) next.delete('section')
    if ('tool' in changes && changes.tool !== 'twoClocks') {
      for (const key of ['aoi','axis','cutoff']) next.delete(key)
    }
    if ('case' in changes && changes.case !== next.get('case')) {
      for (const key of ['time','t','step','tool','tab','fx','render','clock','against','reference','contrast','aoi','cutoff','axis','climate']) next.delete(key)
    }
    for (const [key, value] of Object.entries(changes)) {
      if (value == null || value === '') next.delete(key)
      else next.set(key, value)
    }
    const qs = next.toString().replace(/%2C/g, ',')
    // no residual '?' when every parameter is cleared
    const url = qs ? '?' + qs : location.pathname + location.hash
    if ((qs ? '?' + qs : '') !== location.search) history[replace ? 'replaceState' : 'pushState'](null, '', url)
    setQ(next)
  }, [])
  useEffect(() => {
    const pop = () => setQ(new URLSearchParams(location.search))
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])

  // The browser restores WebGL, but custom terrain and canvas textures are
  // outside MapLibre's style snapshot. Rebuild only the renderer and replay
  // the actual selection from the current route, keeping the corpus alive.
  const [generation, restart] = useState(0)
  const [lost, setLost] = useState(false)
  const resume = useRef<{id:string; camera:ReturnType<typeof camera>}>(undefined)
  const rebuild=useCallback(()=>{
    setMapReady(false)
    setEngine(undefined)
    setStatus(undefined)
    setLost(false)
    restart(n=>n+1)
  },[])
  // one map for the whole session, except for graphics context loss
  useEffect(() => {
    const restore=resume.current?.id===caseId ? resume.current.camera : undefined
    resume.current=undefined
    const e = new Engine(host.current!, base, restore ?? camera(q,host.current!), !!caseId)
    if(restore && caseId)e.restoredCase=caseId
    const onLoss=()=>{
      e.retiring=true
      const m=e.map
      const id=new URLSearchParams(location.search).get('case')??''
      if(!id || document.querySelector('[data-record]')?.getAttribute('data-record')===id)
        resume.current={id,camera:{center:m.getCenter().toArray() as [number,number],zoom:m.getZoom(),pitch:m.getPitch(),bearing:m.getBearing()}}
      setLost(true)
    }
    e.map.on('webglcontextlost',onLoss)
    e.map.on('webglcontextrestored',rebuild)
    e.onStatus = setStatus
    setEngine(e)
    ;(window as unknown as { __atlas: Engine }).__atlas = e
    let alive = true
    e.ready.then(
      () => alive && setMapReady(true),
      () => alive && setBootFailed(true),
    )
    return () => {
      alive = false
      e.map.off('webglcontextlost',onLoss)
      e.map.off('webglcontextrestored',rebuild)
      e.onStatus=undefined
      e.destroy()
    }
  }, [generation,rebuild]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (mapReady && !caseId) engine?.startView()
  }, [mapReady, caseId, engine])
  useEffect(() => {
    if (ready) engine?.setBase(base)
  }, [ready, base, engine])

  const setBase = useCallback((b: Base) => go({ base: b === 'map' ? 'map' : undefined }, true), [go])

  // A direct case needs only its own collection. Start its lookup while
  // MapLibre boots, and defer all globe-only indexing until we actually return.
  useEffect(() => {
    if (caseId || indexReady) return
    let live = true
    corpus.init().then(
      () => live && setIndexReady(true),
      () => live && setBootFailed(true),
    )
    return () => { live = false }
  }, [caseId, indexReady])

  // the camera lives in the URL while exploring
  useEffect(() => {
    if (!engine || !ready || caseId) return
    const save = () => {
      const c = engine.map.getCenter(),
        z = engine.map.getZoom(),
        b = engine.map.getBearing(),
        p = engine.map.getPitch()
      const at = [c.lng.toFixed(4), c.lat.toFixed(4), z.toFixed(2), ...(b || p ? [b.toFixed(0), p.toFixed(0)] : [])].join(',')
      go({ at }, true)
    }
    engine.map.on('moveend', save)
    return () => {
      engine.map.off('moveend', save)
    }
  }, [engine, ready, caseId, go])

  // first-load hints from old links
  useEffect(() => {
    if (!engine || !ready || caseId || q.has('at')) return
    const h = boot.hint
    if (h.box) engine.flyToBox(h.box, { duration: 0, maxZoom: 12 })
    if (h.cell)
      corpus.cell(h.cell[0], h.cell[1]).then((c) => {
        if (c) engine.flyToBox([c[0] - 0.5, c[1] - 0.5, c[0] + 0.5, c[1] + 0.5], { duration: 1600 })
      })
    if (h.fit && q.get('country'))
      setTimeout(
        () =>
          corpus.extent(['replay', 'scar']).then((b) => {
            if (b) engine.flyToBox(b, { duration: 1600, maxZoom: 9 })
          }),
        1500,
      )
  }, [engine, ready]) // eslint-disable-line react-hooks/exhaustive-deps

  const open = useCallback(
    (p: Pick) => {
      go({ case: p.id, gy: p.year ? String(p.year) : undefined, pick: undefined, step: undefined, t: undefined, against: undefined, clock: undefined })
    },
    [go],
  )
  // remember where the explorer was, to fly back there
  useEffect(() => {
    if (!engine || !ready) return
    if (caseId) return
    const m = engine.map
    worldCam.current = { center: m.getCenter().toArray() as [number, number], zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing() }
  }, [engine, ready, caseId, q])
  const back = useCallback(() => {
    go({ case: undefined, step: undefined, t: undefined, against: undefined, clock: undefined, gy: q.get('gy') ?? undefined })
    const c = worldCam.current
    if (engine)
      setTimeout(() => {
        if (c && c.zoom < 9) engine.flyTo(c.center, c.zoom, { pitch: c.pitch, bearing: c.bearing, duration: 2200 })
        else engine.map.easeTo({ pitch: 0, bearing: 0, zoom: Math.min(engine.map.getZoom(), 5.5), duration: 2000 })
      }, 30)
  }, [engine, go, q])

  const [attempt,retry] = useState(0)
  const retryRecord = useCallback(()=>retry(n=>n+1),[])
  // the opened record
  const [row, setRow] = useState<{ id: string; entry?: Entry; error?: string }>()
  useEffect(() => {
    if (!caseId) {
      setRow(undefined)
      return
    }
    let alive = true
    setRow({ id: caseId })
    corpus
      .openCase(caseId, caseYear)
      .then((entry) => alive && setRow(entry ? { id: caseId, entry:attempt ? {...entry} : entry } : { id: caseId, error: 'This record is absent from the atlas.' }))
      .catch((e) => alive && setRow({ id: caseId, error: e.message }))
    return () => {
      alive = false
    }
  }, [caseId, caseYear, attempt])
  useEffect(() => {
    document.title = (row?.entry ? row.entry.name + ' · ' : '') + 'Fireline Atlas · Wildfire history in 3D'
  }, [row])

  const lang = q.get('lang')
  const locale = lang === 'es' || lang === 'pt' ? lang : 'en'
  const t = translate(locale)
  useEffect(() => {
    const root=document.documentElement
    const previous=root.lang
    root.lang=locale
    return ()=>{root.lang=previous}
  }, [locale])
  const [copied, copy] = useState('')
  const share = async () => {
    try {
      await navigator.clipboard.writeText(location.href)
      copy(t('Enlace copiado','Link copied','Ligação copiada'))
    } catch {
      copy(t('Copia la dirección del navegador','Copy the address bar','Copie o endereço do navegador'))
    }
    setTimeout(() => copy(''), 2400)
  }
  const selected = row?.id === caseId ? row : undefined
  const entry = selected?.entry
  const inCase = !!caseId
  const unlocated = inCase && entry && capabilities(entry).mode==='unlocated'
  const separateClock = inCase && q.get('tool') === 'twoClocks'
  useEffect(()=>{
    if (engine && !unlocated) engine.map.resize()
  },[engine,unlocated,inCase,layout])
  return (
    <div className={'fa ' + layout + (inCase ? ' in-case' : ' in-world')}>
      <header className="topbar fa-top">
        <a className="brand" href="./" onClick={(e) => { if (inCase) { e.preventDefault(); back() } }}>
          <Logo />
          <span>Fireline Atlas</span>
        </a>
        <span className="tb-sep" />
        {inCase ? (
          <>
            <button className="fa-backbtn" onClick={back} aria-label={t('Volver al atlas','Back to the atlas','Voltar ao atlas')}>
              <span aria-hidden="true">←</span> {phone ? '' : 'Atlas'}
            </button>
            <div className="fa-case-title">
              <b>{entry?.name ?? (selected?.error ? t('Ficha no disponible','Record unavailable','Ficha indisponível') : t('Abriendo…','Opening…','A abrir…'))}</b>
              {entry && !phone && !separateClock && (
                <span className="tb-meta">
                  {entry.collection !== 'spain' && entry.country ? country(entry.country,locale) + ' · ' : ''}
                  {range(entry,locale)}
                </span>
              )}
            </div>
          </>
        ) : (
          ready && <Search go={go} open={open} phone={phone} lang={lang}
            key={evidenceMask(q) ? ['evidence','layers','sources','year','gy','country','min'].map(k=>q.get(k)).join('|') : ''}
            scope={evidenceMask(q) ? parseLayers(q, phone).join(',') : undefined} />
        )}
        <div className="tb-right">
        {!entry&&<select className="plate-lang" aria-label={t('Idioma','Language','Idioma')} value={locale} onChange={e=>go({lang:e.target.value},true)}>
         <option value="en">EN</option><option value="es">ES</option><option value="pt">PT</option>
        </select>}
          {entry && !phone && !unlocated && !separateClock && (
            <button className="tb-menu fa-feature" onClick={() => go({tool: 'vision'}, true)} title={t('Analiza tu vídeo en este dispositivo, sin subirlo','Analyze your own footage here, without uploading it','Analise o vídeo neste dispositivo, sem o enviar')}>
              <Icon name="video" />
              {t('Analizar vídeo local','Analyze local video','Analisar vídeo local')}
            </button>
          )}
          <button className="tb-menu" onClick={share} aria-label={t('Compartir esta vista','Share this view','Partilhar esta vista')}>
            <Icon name="share" /> {phone ? '' : copied || t('Compartir','Share','Partilhar')}
          </button>
          {phone && copied && <span className="fa-copy-status" role="status">{copied}</span>}
          <a className="tb-menu" href="./methods.html#atlas" aria-label={t('Métodos y fuentes','Methods and sources','Métodos e fontes')}>
            <Icon name="info" /> {phone ? '' : t('Métodos','Methods','Métodos')}
          </a>
        </div>
      </header>
      {unlocated && <Suspense fallback={null}><WithoutLocation key={entry.id} go={go} entry={entry} locale={locale} /></Suspense>}
      <div role="main" hidden={!!unlocated} style={unlocated?{display:'none'}:undefined} className={'fa-main' + (inCase ? ' case' : '') + (separateClock ? ' standalone-clock' : '')}>
        <div className="fa-left">
          <div className="fa-stage">
            <div className="fa-map" ref={host} data-base={base} />
            {lost && <div className="fa-boot" role="status" data-context-lost>
              {t('Se ha interrumpido el mapa 3D.','3D rendering interrupted.','O mapa 3D foi interrompido.')}
              <button type="button" className="btn-ghost" onClick={rebuild}>{t('Restaurar mapa','Restore map','Restaurar mapa')}</button>
            </div>}
            {!ready && (
              <div className="fa-boot" role="status">
                {bootFailed ? <>{t('Datos no disponibles.','Atlas data unavailable.','Dados indisponíveis.')} <button className="btn-ghost" onClick={() => location.reload()}>{t('Reintentar','Retry','Tentar novamente')}</button></> : <><span className="fa-spin" /> {t('Cargando el atlas…','Loading the atlas…','A carregar o atlas…')}</>}
              </div>
            )}
            {status && (status.imagery === 'failed' || status.vector === 'failed' || status.imagery === 'fallback' || status.vector === 'fallback' || status.terrain === 'off' || status.terrainDetail) && (
              <div className="fa-offline" role="status" title={t('Un servicio cartográfico no responde. Se usan los datos archivados disponibles.','A live basemap service did not answer. Archived terrain and imagery are used where available.','Um serviço cartográfico não responde. São usados os dados arquivados disponíveis.')}>
                {status.imagery==='failed'||status.vector==='failed'?<>
                  {status.imagery==='failed'?t('Mapa de reserva no disponible','Offline basemap unavailable','Mapa de reserva indisponível'):t('Faltan límites de países','Country borders unavailable','Limites dos países indisponíveis')}
                  <button type="button" onClick={engine?.retryArchive}>{t('Reintentar','Retry','Tentar novamente')}</button>
                </>:status.terrain === 'off' || status.terrainDetail ? <>
                  {status.terrain === 'off' ? t('Sin relieve','Terrain unavailable','Sem relevo') : status.terrainDetail === 'coarse' ? t('Relieve de menor detalle','Coarser terrain','Relevo menos detalhado') : t('Relieve parcial','Partial terrain','Relevo parcial')}
                  <button type="button" onClick={engine?.retryTerrain}>{t('Reintentar','Retry','Tentar novamente')}</button>
                </> : <>{t('Mapa de reserva','Offline basemap','Mapa de reserva')}{!phone && ' · Natural Earth'}</>}
              </div>
            )}
            {engine && ready && !inCase && <World engine={engine} q={q} go={go} open={open} ready={ready} />}
            {engine && ready && inCase && !unlocated && (
              <Suspense fallback={null}>
                 {separateClock ? <Credits phone={phone} /> : <CaseView slot="stage" retry={retryRecord} engine={engine} q={q} />}
              </Suspense>
            )}
            {engine && !inCase && <MapControls locale={locale} engine={engine} base={base} setBase={setBase} />}
            {!inCase && phone && <Credits phone={phone} />}
          </div>
          {inCase && !unlocated && !separateClock && engine && (
            <Suspense fallback={<div className="fa-bottom-load" />}>
              <CaseView slot="bottom" engine={engine} q={q} />
            </Suspense>
          )}
        </div>
        {inCase && !unlocated && engine && (
          <Suspense fallback={<aside className="right" />}>
            <CaseView slot="panel" engine={engine} q={q} />
          </Suspense>
        )}
      </div>
      {inCase && !unlocated && engine && ready && (
        <Suspense fallback={null}>
          <CaseView slot="controller" terrainReady={status?.terrain==='ok'} noMosaic={status?.imagery==='fallback'} engine={engine} animate={animateCase} row={selected} q={q} go={go} base={base} setBase={setBase} back={back} />
        </Suspense>
      )}
    </div>
  )
}

function MapControls({ engine, base, setBase,locale }: {locale:Locale; engine: Engine; base: Base; setBase: (b: Base) => void }) {
  const t=translate(locale)
  const [bearing, setBearing] = useState(0)
  const [pitch, setPitch] = useState(0)
  useEffect(() => {
    const f = () => {
      setBearing(engine.map.getBearing())
      setPitch(engine.map.getPitch())
    }
    engine.map.on('rotate', f)
    engine.map.on('pitch', f)
    return () => {
      engine.map.off('rotate', f)
      engine.map.off('pitch', f)
    }
  }, [engine])
  return (
    <div className="mapctl fa-ctl">
      <div className="ctlgrp" role="group" aria-label={t('Mapa base','Basemap','Mapa base')}>
        <button className={base === 'satellite' ? 'on' : ''} aria-pressed={base === 'satellite'} onClick={() => setBase('satellite')}>
          {t('Satélite','Satellite','Satélite')}
        </button>
        <button className={base === 'map' ? 'on' : ''} aria-pressed={base === 'map'} onClick={() => setBase('map')}>
          {t('Mapa','Map','Mapa')}
        </button>
      </div>
      <div className="ctlgrp">
        <button aria-pressed={pitch > 10} className={pitch > 10 ? 'on' : ''} onClick={() => engine.map.easeTo({ pitch: pitch > 10 ? 0 : 58, duration: 900 })} title={t('Inclinar el mapa','Tilt the view','Inclinar o mapa')}>
          3D
        </button>
      </div>
      <div className="ctlgrp">
        <button onClick={() => engine.zoomBy(-1)} aria-label={t('Alejar','Zoom out','Afastar')}>
          −
        </button>
        <button onClick={() => engine.zoomBy(1)} aria-label={t('Acercar','Zoom in','Aproximar')}>
          +
        </button>
      </div>
      <button className="fa-north" onClick={() => engine.resetNorth()} aria-label={t('Orientar al norte','Reset north','Orientar a norte')} title={t('Orientar al norte','Reset north','Orientar a norte')} style={{ opacity: Math.abs(bearing) > 0.5 ? 1 : 0.7 }}>
        <svg width="30" height="30" viewBox="0 0 36 36" style={{ transform: `rotate(${-bearing}deg)` }}>
          <path d="M18 7l4.5 14L18 18l-4.5 3z" fill="#fff" />
          <path d="M18 7v11l-4.5 3z" fill="#d8d2c8" />
        </svg>
      </button>
    </div>
  )
}

export function Credits({ phone, extra }: { phone: boolean; extra?: string[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), ref)
  const ortho = useSyncExternalStore(orthoStore.subscribe, orthoStore.get)
  useEffect(() => {
    const el = ref.current
    const stage = el?.closest<HTMLElement>('.fa-stage')
    if (phone || !stage || !el) return
    const size = new ResizeObserver(() => {
      stage.style.setProperty('--fa-credit-h', el.offsetHeight + 'px')
    })
    size.observe(el)
    return () => {
      size.disconnect()
      stage.style.removeProperty('--fa-credit-h')
    }
  }, [phone])
  const text = (
    <>
      {ortho === 'on' && (
        <span className="fa-pnoa-credit">
          <a href={PNOA_LINK} target="_blank" rel="noreferrer" title="Latest PNOA coverage: the photo date differs from the fire date">
            {PNOA_CREDIT}
          </a>
          {' · '}
        </span>
      )}
      {ATTRIBUTION.map(([t, u, full], i) => (
        <span key={u}>
          {i ? ' · ' : ''}
          <a href={u} target="_blank" rel="noreferrer" title={full}>
            {t}
          </a>
        </span>
      ))}
      {extra?.map((t) => <span key={t}> · {t}</span>)}
    </>
  )
  return phone ? (
    <div className="fa-credits phone" ref={ref}>
      <button aria-expanded={open} onClick={() => setOpen(!open)} aria-label="Map credits">
        ⓘ
      </button>
      {open && <div className="fa-credits-pop">{text}</div>}
      {ortho === 'on' && !open && (
        <a className="fa-pnoa-phone" href={PNOA_LINK} target="_blank" rel="noreferrer">
          Ortofoto PNOA © IGN · CC BY 4.0
        </a>
      )}
    </div>
  ) : (
    <div ref={ref} className="attribution fa-credits">{text}</div>
  )
}

const TRY = ['Larouco', 'Pinhão', 'Monchique', 'EMSR656']
function Search({ go, open, phone, scope, lang }: { go: Go; open: (p: Pick) => void; phone: boolean; scope?: string; lang: string | null }) {
  const scoped = scope !== undefined
  const locale=lang==='pt'||lang==='es'?lang:'en'
  const t=translate(locale)
  const hint = t('Búsqueda limitada a las capas y filtros activos.', 'Searching active layers and filters.', 'Pesquisa nas camadas e filtros ativos.')
  const [revision, refresh] = useState(0)
  useEffect(() => {
    if (!scoped) return
    return corpus.on(p => { if (p.state === 'ready') refresh(n => n + 1) })
  }, [scoped])
  const query = useCallback((q: string) => corpus.search(q, scope === undefined ? undefined : scope.split(',').filter(Boolean) as LayerId[]), [scope])
  const [text, setText] = useState(() => new URLSearchParams(location.search).get('q') ?? '')
  const [hits, setHits] = useState<ListRow[]>([])
  // the query the shown hits answer: Enter on newer text searches it first instead of taking a stale hit
  const [hitsFor, setHitsFor] = useState('')
  const pending = text.trim() !== hitsFor
  const [shown, show] = useState(!!text)
  const [active, setActive] = useState(0)
  const [expanded, expand] = useState(!phone)
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(shown, () => show(false), ref)
  useEffect(() => {
    let live = true
    const t = setTimeout(() => {
      if (text.trim().length < 2) {
        setHits([])
        setHitsFor(text.trim())
        return
      }
      query(text).then((r) => {
        if (!live) return
        setHits(r)
        setHitsFor(text.trim())
        setActive(0)
      })
    }, 140)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [text, query, revision])
  const choose = (r: ListRow) => {
    show(false)
    go({ q: undefined }, true)
    if (opensDirectly(r)) open({ id: r.id, incident: r.incident, steps: r.steps, year: r.year })
    else {
      go({ pick: r.id, gy: r.year ? String(r.year) : undefined })
      // The selected card frames the actual geometry once. No interim world flight.
    }
  }
  if (!expanded)
    return (
      <button className="tb-menu" aria-label={t('Buscar incendios','Search fires','Pesquisar incêndios')} onClick={() => expand(true)}>
        <Icon name="search" />
      </button>
    )
  return (
    <div className="fa-search" ref={ref}>
      <Icon name="search" />
      <input
        type="search"
        aria-label={t('Buscar incendios, lugares o códigos','Search fires, places or IDs','Pesquisar incêndios, lugares ou códigos')}
        placeholder={t('Busca un incendio, municipio, provincia o código','Search a fire, place, province or ID','Pesquise um incêndio, local, distrito ou código')}
        value={text}
        autoFocus={phone}
        onFocus={() => show(true)}
        onChange={(e) => {
          setText(e.target.value)
          show(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive(Math.min(hits.length - 1, active + 1))
          if (e.key === 'ArrowUp') setActive(Math.max(0, active - 1))
          if (e.key === 'Enter') {
            const q = text.trim()
            if (hitsFor === q) {
              if (hits[active]) choose(hits[active])
            } else if (q.length >= 2)
              query(q).then((r) => {
                if (r[0] && ref.current?.querySelector('input')?.value.trim() === q) choose(r[0])
              })
          }
          if (e.key === 'Escape') {
            show(false)
            if (phone) expand(false)
          }
        }}
      />
      {shown && !text.trim() && (
        <div className="fa-hints">
          <p>{scoped ? hint : t(
            'Busca por nombre, lugar o código oficial. Para GlobFire, usa # y el ID de cualquier año, por ejemplo #7880480.',
            'Search by name, place or official ID. For GlobFire, use # and an ID from any year, e.g. #7880480.',
            'Pesquisa por nome, local ou código oficial. Para GlobFire, usa # e o ID de qualquer ano, por exemplo #7880480.',
          )}</p>
          <div>
            {!scoped && TRY.map((t) => (
              <button key={t} type="button" onClick={() => setText(t)}>
                {t}
              </button>
            ))}
          </div>
        </div>
      )}
      {shown && text.trim().length >= 2 && (
        <div className="fa-hits" role="listbox" aria-label={t('Resultados de búsqueda','Search results','Resultados da pesquisa')}>
          {scoped && <p>{hint}</p>}
          {pending && <p role="status">{t('Buscando…', 'Searching…', 'A pesquisar…')}</p>}
          {!pending && !hits.length && <p>{scoped ? t('Sin resultados con estos filtros.', 'No match with these filters.', 'Sem resultados com estes filtros.') : t('Sin coincidencias en los archivos cargados.','No match in the loaded registers yet.','Sem resultados nos arquivos carregados.')}</p>}
          {!pending && hits.map((r, i) => (
            <button key={r.layer + ':' + r.id} role="option" aria-selected={i === active} className={'fa-hit ' + r.layer} onMouseEnter={() => setActive(i)} onClick={() => choose(r)}>
              <i className="fa-dot" />
              <span>
                <b>{r.name}</b>
                <small>
                  {recordLabel(r,locale,true)} · {r.incident ? '' : r.collection === 'world' ? 'GlobFire · ' : r.source ? r.source.split(' · ')[0] + ' · ' : ''}{r.country ? country(r.country,locale) + ' · ' : ''}
                  {r.start.slice(0, 4) || t('Sin fecha','Undated','Sem data')}
                </small>
              </span>
              <em>{r.ha ? hectares(r.ha,locale) : ''}</em>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
