import Cite from '../citation'
import { capabilities, opensDirectly, recordLabel } from './capabilities'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Icon, Logo } from '../components/Icon'
import { useLayout } from '../lib/layout'
import { methodsLink } from '../lib/methods'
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
export function parseAt(q: URLSearchParams,key='at') {
  const values = q.get(key)?.split(',')
  if (!values || values.length < 3 || values.length > 5 || values.some(v => !v.trim())) return
  const [lon, lat, zoom, bearing = 0, pitch = 0] = values.map(Number)
  if (![lon,lat,zoom,bearing,pitch].every(Number.isFinite) || Math.abs(lat) > 90 || zoom < 0 || pitch < 0 || pitch > 90) return
  return { center: [lon, lat] as [number, number], zoom, bearing, pitch }
}
function defaultCamera(host: HTMLElement) {
  // the whole globe, as large as the free part of the screen allows
  const {clientHeight:h,clientWidth:w}=host
  const zoom = Math.min(2.4, Math.max(0, Math.log2((Math.min(h * 0.87, w * 0.91) * Math.PI) / 512)))
  return { center: [2, 32] as [number, number], zoom, bearing: 0, pitch: 0 }
}
function camera(q: URLSearchParams, host:HTMLElement) {
  return parseAt(q) ?? defaultCamera(host)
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
  const navKind = useRef<'init' | 'go' | 'pop' | 'back' | 'brand'>('init')
  const prevRoute = useRef<{ caseId: string; pick: string }>({ caseId: boot.q.get('case') ?? '', pick: boot.q.get('pick') ?? '' })
  const suppressAt = useRef(false)
  const caseId = q.get('case') ?? ''
  const pickId = q.get('pick') ?? ''
  const caseYear = Number(q.get('gy')) || undefined
  const ready = mapReady && (!!caseId || indexReady)
  const animateCase = !!caseId && indexReady

  const go: Go = useCallback((changes, replace = false) => {
    if (navKind.current !== 'back' && navKind.current !== 'brand') navKind.current = 'go'
    const next = new URLSearchParams(location.search)
    if (('tool' in changes && changes.tool!=='twin3d') || ('case' in changes && changes.case!==next.get('case')) || ('cv' in changes && !changes.cv)){
      for(const k of ['cv','cva','cvb','cvx','cvd','cvk','cvf']) next.delete(k)
    }
    if ('tool' in changes && changes.tool !== 'dossier') next.delete('climate')
    if ('tool' in changes || 'case' in changes) next.delete('section')
    if ('tool' in changes && changes.tool !== 'twoClocks') {
      for (const key of ['aoi','axis','cutoff']) next.delete(key)
    }
    if ('case' in changes && changes.case !== next.get('case')) {
      for (const key of ['caseAt','time','t','step','tool','tab','fx','render','clock','against','reference','contrast','aoi','cutoff','axis','climate']) next.delete(key)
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
    const pop = () => {
      navKind.current = 'pop'
      const raw = new URLSearchParams(location.search)
      const m = migrate(raw)
      if (m.q.toString() !== raw.toString()) history.replaceState(null, '', m.q.toString() ? '?' + m.q : location.pathname + location.hash)
      if (prevRoute.current.caseId && !m.q.get('case')) suppressAt.current = true
      if (!prevRoute.current.caseId && prevRoute.current.pick && !m.q.get('pick')) suppressAt.current = true
      setQ(m.q)
    }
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
      if (suppressAt.current) return
      const c = engine.map.getCenter(),
        z = engine.map.getZoom(),
        b = engine.map.getBearing(),
        p = engine.map.getPitch()
      if (!pickId) worldCam.current = { center: [c.lng, c.lat], zoom: z, pitch: p, bearing: b }
      const at = [c.lng.toFixed(4), c.lat.toFixed(4), z.toFixed(2), ...(b || p ? [b.toFixed(0), p.toFixed(0)] : [])].join(',')
      go({ at }, true)
    }
    engine.map.on('moveend', save)
    return () => {
      engine.map.off('moveend', save)
    }
  }, [engine, ready, caseId, pickId, go])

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
  // Remember the initial world camera once ready in globe mode, before any case/pick zoom.
  useEffect(() => {
    if (!engine || !ready || caseId || pickId || suppressAt.current || worldCam.current) return
    const m = engine.map
    worldCam.current = { center: m.getCenter().toArray() as [number, number], zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing() }
  }, [engine, ready, caseId, pickId])

  const back = useCallback(() => {
    navKind.current = 'back'
    suppressAt.current = true
    go({ case: undefined, step: undefined, t: undefined, against: undefined, clock: undefined, gy: q.get('gy') ?? undefined })
  }, [go, q])

  const resetHome = useCallback(() => {
    navKind.current = 'brand'
    suppressAt.current = true
    go({
      case: undefined, pick: undefined, q: undefined, year: undefined, gy: undefined,
      country: undefined, min: undefined, evidence: undefined, sources: undefined,
      layers: undefined, at: undefined,
    })
  }, [go])

  // Restore the globe camera on Atlas Back, brand reset, or browser Back/Forward
  // out of a case or selection. Cancellable so a fast re-entry never gets hijacked.
  useEffect(() => {
    // On direct links the globe index only starts loading when the user leaves
    // the record. Consume the transition once the globe can actually render.
    if (!engine || !ready || !host.current) return
    const prev = prevRoute.current
    const kind = navKind.current
    prevRoute.current = { caseId, pick: pickId }
    navKind.current = 'init'
    const pop = kind === 'pop'
    const home = kind === 'brand'
    const fromRecord = !!prev.caseId || kind === 'back'
    const fromSelection = !!prev.pick && !pickId
    const view = parseAt(q)
    if (caseId || pickId || !(home || fromRecord || (pop && (fromSelection || view)))) {
      suppressAt.current = false
      return
    }
    // History owns the camera on Back/Forward. The Atlas button goes back to
    // the last exploration view, never the auto-zoomed selection or 3D case.
    const target = home ? undefined : pop ? view ?? worldCam.current : worldCam.current ?? view
    suppressAt.current = true
    const frame = requestAnimationFrame(() => {
      if (!host.current) return
      const next = target ?? defaultCamera(host.current)
      worldCam.current = next
      suppressAt.current = false
      engine.flyTo(next.center, next.zoom, { pitch: next.pitch, bearing: next.bearing, duration: pop ? 900 : 1200 })
    })
    return () => cancelAnimationFrame(frame)
  }, [engine, ready, caseId, pickId, q])

  const [attempt,retry] = useState(0)
  const retryRecord = useCallback(()=>retry(n=>n+1),[])
  // the opened record
  const [row, setRow] = useState<{ id: string; entry?: Entry; error?: string; absent?: boolean }>()
  useEffect(() => {
    if (!caseId) {
      setRow(undefined)
      return
    }
    let alive = true
    setRow({ id: caseId })
    corpus
      .openCase(caseId, caseYear)
      .then((entry) => alive && setRow(entry ? { id: caseId, entry:attempt ? {...entry} : entry } : { id: caseId, absent: true }))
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
  const receipt = useRef<number>(undefined)
  useEffect(()=>()=>clearTimeout(receipt.current),[])
  const share = async () => {
    clearTimeout(receipt.current)
    // Only an explicit share in the map viewer records its camera. Keep the
    // globe's "at" for Atlas Back. Never include a private drawing or note.
    if (engine && selected?.entry && !unlocated && !separateClock && !q.has('tool')) {
      const map=engine.map
      const c=map.getCenter().wrap()
      go({caseAt:[c.lng.toFixed(6),c.lat.toFixed(6),map.getZoom().toFixed(3),
        map.getBearing().toFixed(2),map.getPitch().toFixed(2)].join(',')},true)
    }
    try {
      await navigator.clipboard.writeText(location.href)
      copy(t('Enlace copiado','Link copied','Ligação copiada'))
    } catch {
      copy(t('Copia la dirección del navegador','Copy the address bar','Copie o endereço do navegador'))
    }
    clearTimeout(receipt.current)
    receipt.current = window.setTimeout(() => copy(''), 10000)
  }
  const rawSelected = row?.id === caseId ? row : undefined
  const selected = rawSelected
    ? {
        id: rawSelected.id,
        entry: rawSelected.entry,
        error: rawSelected.absent
          ? t('Esta ficha no existe en el atlas.', 'This record is absent from the atlas.', 'Este registo não existe no atlas.')
          : rawSelected.error,
      }
    : undefined
  const entry = selected?.entry
  const inCase = !!caseId
  const unlocated = inCase && entry && capabilities(entry).mode==='unlocated'
  const separateClock = inCase && q.get('tool') === 'twoClocks'
  const filterSig = evidenceMask(q) ? ['evidence','layers','sources','year','gy','country','min'].map(k=>q.get(k) ?? '').join('|') : ''
  useEffect(()=>{
    if (engine && !unlocated) engine.map.resize()
  },[engine,unlocated,inCase,layout])
  return (
    <div className={'fa ' + layout + (inCase ? ' in-case' : ' in-world')}>
      <header className="topbar fa-top">
        <a
          className="brand"
          href={locale === 'en' ? './' : './?lang=' + locale}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.button !== 0) return
            e.preventDefault()
            if (inCase) back()
            else resetHome()
          }}
        >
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
          ready && <Search go={go} open={open} phone={phone} lang={lang} urlQuery={q.get('q') ?? ''} filterSig={filterSig}
            scope={evidenceMask(q) ? parseLayers(q, phone).join(',') : undefined} />
        )}
        <div className="tb-right">
        {!entry&&<select className="plate-lang" aria-label={t('Idioma','Language','Idioma')} value={locale} onChange={e=>go({lang:e.target.value},true)}>
         <option value="en">EN</option><option value="es">ES</option><option value="pt">PT</option>
        </select>}
          <button className="tb-menu" onClick={share} aria-label={t('Compartir esta vista','Share this view','Partilhar esta vista')}>
            <Icon name="share" /> {phone ? '' : copied || t('Compartir','Share','Partilhar')}
          </button>
          {phone && copied && <div className="fa-copy-status">
            <span role="status">{copied}</span>
            <button aria-label={t('Cerrar aviso','Dismiss message','Fechar aviso')} onClick={()=>copy('')}>×</button>
          </div>}
          <Cite locale={locale} entry={entry}/>
          <a className="tb-menu" {...methodsLink()} aria-label={t('Guía de uso','User guide','Guia de utilização')}>
            {phone ? t('Guía','Guide','Guia') : <><Icon name="info" /> {t('Guía de uso','User guide','Guia de utilização')}</>}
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
                 {separateClock ? <Credits phone={phone} locale={locale} /> : <CaseView slot="stage" retry={retryRecord} engine={engine} q={q} />}
              </Suspense>
            )}
            {engine && !inCase && <MapControls locale={locale} engine={engine} base={base} setBase={setBase} />}
            {!inCase && phone && <Credits phone={phone} locale={locale} />}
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
  const [bearing, setBearing] = useState(() => engine.map.getBearing())
  const [pitch, setPitch] = useState(() => engine.map.getPitch())
  useEffect(() => {
    const f = () => {
      setBearing(engine.map.getBearing())
      setPitch(engine.map.getPitch())
    }
    f()
    engine.map.on('rotate', f)
    engine.map.on('pitch', f)
    engine.map.on('moveend', f)
    return () => {
      engine.map.off('rotate', f)
      engine.map.off('pitch', f)
      engine.map.off('moveend', f)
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

export function Credits({ phone, extra, locale = 'en', children }: { phone: boolean; extra?: string[]; locale?: Locale; children?: React.ReactNode }) {
  const t = translate(locale)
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
          <a href={PNOA_LINK} target="_blank" rel="noreferrer" title={t('Última cobertura PNOA: la fecha de la foto difiere de la del incendio', 'Latest PNOA coverage: the photo date differs from the fire date', 'Última cobertura PNOA: a data da foto difere da do incêndio')}>
            {PNOA_CREDIT}
          </a>
          {' · '}
        </span>
      )}
      {ATTRIBUTION.map(([label, u, full], i) => (
        <span key={u}>
          {i ? ' · ' : ''}
          <a href={u} target="_blank" rel="noreferrer" title={full}>
            {label}
          </a>
        </span>
      ))}
      {extra?.map((item) => <span key={item}> · {item}</span>)}
    </>
  )
  return phone ? (
    <div className="fa-credits phone" ref={ref}>
      <button aria-expanded={open} onClick={() => setOpen(!open)} aria-label={t('Créditos del mapa', 'Map credits', 'Créditos do mapa')}>
        ⓘ
      </button>
      {open && <div className="fa-credits-pop">{children}{text}</div>}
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
function Search({ go, open, phone, scope, lang, urlQuery, filterSig }: { go: Go; open: (p: Pick) => void; phone: boolean; scope?: string; lang: string | null; urlQuery: string; filterSig: string }) {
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
  const [text, setText] = useState(urlQuery)
  const lastUrlQuery = useRef(urlQuery)
  const [hits, setHits] = useState<ListRow[]>([])
  // the query the shown hits answer: Enter on newer text searches it first instead of taking a stale hit
  const [hitsFor, setHitsFor] = useState('')
  const pending = text.trim() !== hitsFor
  const [shown, show] = useState(!!urlQuery)
  const [active, setActive] = useState(0)
  const [expanded, expand] = useState(!phone || !!urlQuery)
  const ref = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    expand(!phone)
    if (phone) show(false)
  }, [phone])
  useEffect(() => {
    if (urlQuery !== lastUrlQuery.current) {
      lastUrlQuery.current = urlQuery
      setText(urlQuery)
      if (urlQuery) {
        show(true)
        if (phone) expand(true)
      }
    }
  }, [urlQuery, phone])
  const collapse = useCallback(() => {
    show(false)
    if (phone) expand(false)
  }, [phone])
  useDismiss(shown || (phone && expanded), collapse, ref)
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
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
      clearTimeout(timer)
    }
  }, [text, query, revision, filterSig])
  useEffect(() => {
    if (!shown || !hits.length) return
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, shown, hits])
  const choose = (r: ListRow) => {
    collapse()
    go({ q: undefined }, true)
    if (opensDirectly(r)) open({ id: r.id, incident: r.incident, steps: r.steps, year: r.year })
    else {
      go({ pick: r.id, gy: r.year ? String(r.year) : undefined })
      // The selected card frames the actual geometry once. No interim world flight.
    }
  }
  if (!expanded)
    return (
      <button
        ref={toggleRef}
        className="tb-menu"
        aria-label={t('Buscar incendios','Search fires','Pesquisar incêndios')}
        onClick={() => { expand(true); show(true) }}
      >
        <Icon name="search" />
      </button>
    )
  const hitsOpen = shown && text.trim().length >= 2
  return (
    <div className="fa-search" ref={ref}>
      <Icon name="search" />
      <input
        ref={inputRef}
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
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            show(true)
            if (hits.length) setActive((i) => (i + 1) % hits.length)
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            show(true)
            if (hits.length) setActive((i) => (i - 1 + hits.length) % hits.length)
          } else if (e.key === 'Enter') {
            const q = text.trim()
            if (hitsFor === q) {
              if (hits[active]) {
                e.preventDefault()
                choose(hits[active])
              }
            } else if (q.length >= 2) {
              e.preventDefault()
              query(q).then((r) => {
                if (r[0] && inputRef.current?.value.trim() === q) choose(r[0])
              })
            }
          } else if (e.key === 'Escape') {
            e.preventDefault()
            collapse()
            if (phone) requestAnimationFrame(() => toggleRef.current?.focus())
          }
        }}
      />
      {phone && (
        <button
          type="button"
          className="fa-search-close"
          aria-label={t('Cerrar búsqueda','Close search','Fechar pesquisa')}
          onClick={() => {
            collapse()
            requestAnimationFrame(() => toggleRef.current?.focus())
          }}
        >
          <Icon name="x" size={13} />
        </button>
      )}
      {shown && !text.trim() && (
        <div className="fa-hints">
          <p>{scoped ? hint : t(
            'Busca por nombre, lugar o código oficial. Para GlobFire, usa # y el ID de cualquier año, por ejemplo #7880480.',
            'Search by name, place or official ID. For GlobFire, use # and an ID from any year, e.g. #7880480.',
            'Pesquisa por nome, local ou código oficial. Para GlobFire, usa # e o ID de qualquer ano, por exemplo #7880480.',
          )}</p>
          <div>
            {!scoped && TRY.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => {
                  setText(term)
                  show(true)
                  inputRef.current?.focus()
                }}
              >
                {term}
              </button>
            ))}
          </div>
        </div>
      )}
      {hitsOpen && (
        <div ref={listRef} className="fa-hits" role="listbox" aria-label={t('Resultados de búsqueda','Search results','Resultados da pesquisa')}>
          {scoped && <p>{hint}</p>}
          {pending && <p role="status">{t('Buscando…', 'Searching…', 'A pesquisar…')}</p>}
          {!pending && !hits.length && <p>{scoped ? t('Sin resultados con estos filtros.', 'No match with these filters.', 'Sem resultados com estes filtros.') : t('Sin coincidencias en los archivos cargados.','No match in the loaded registers yet.','Sem resultados nos arquivos carregados.')}</p>}
          {!pending && hits.map((r, i) => (
            <button key={r.layer + ':' + r.id + ':' + r.ref} role="option" aria-selected={i === active} className={'fa-hit ' + r.layer} onMouseEnter={() => setActive(i)} onClick={() => choose(r)}>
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
