import { recordNote } from './coverLabels'
import { translate,number,hectares } from '../i18n/field'
import { perimeterKm } from './map/geo'
import {Credits} from './Atlas'
import type { Locale } from '../contracts/atlasV2'
import { capabilities, opensDirectly, recordLabel } from './capabilities'
import { LoadNotice } from './LoadNotice'
import { evidenceMask } from './evidence'
import { EvidenceFilters } from './EvidenceFilters'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import { useLayout } from '../lib/layout'
import { corpus, progress, type Progress, type CorpusFilter, type Hist, type LayerId, type ListRow, type Totals } from './corpus'
import { bounds, country, getStudy, json, range, type Entry } from './data'
import { EXPANDED_SOURCES } from './expanded'
import type { Engine, Hover } from './map/engine'
import type { Go } from './Atlas'

const LAYERS:LayerId[]=['replay','scar','event','expanded']
function atlasLabels(locale:Locale) {
  const t=translate(locale)
  return {
   replay:[t('Incendios con mapas sucesivos','Fires with successive maps','Incêndios com mapas sucessivos'),t('Estudios y secuencias en 3D','Studies and 3D replays','Estudos e sequências em 3D')],
   scar:[t('Áreas quemadas cartografiadas','Mapped burned areas','Áreas ardidas cartografadas'), t('Europa (EFFIS) y archivos españoles','Europe (EFFIS) and Spanish archives','Europa (EFFIS) e arquivos espanhóis')],
   event:[t('Áreas quemadas vistas por satélite','Satellite views of burned areas','Áreas ardidas vistas por satélite'),t('Todo el mundo · GlobFire','Worldwide · GlobFire','Mundo · GlobFire')],
   expanded:[t('Archivos de otros países','National and regional archives','Arquivos de outros países'),t('9 fuentes bajo demanda','9 sources on demand','9 fontes a pedido')]
  }
}
const VALID_EXPANDED_SOURCES = new Set<string>(EXPANDED_SOURCES.map((s) => s.id))
export const FIRST_YEAR = 2000,
  ARCHIVE_FIRST_YEAR = 1898,
  LAST_YEAR = 2026,
  WORLD_YEARS: [number, number] = [2002, 2025]

export function parseLayers(q: URLSearchParams, phone: boolean): LayerId[] {
  const raw = q.get('layers')
  if (raw != null) return LAYERS.filter((id) => raw.split(',').includes(id))
  const legacy = q.get('atlas')
  if (legacy === 'world') return ['replay', 'scar', 'event']
  return phone ? ['replay', 'scar'] : ['replay', 'scar', 'event']
}
export function parseExpandedSources(q: URLSearchParams): string[] | undefined {
  const raw = q.get('sources')
  if (!raw) return undefined
  const picked = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => VALID_EXPANDED_SOURCES.has(s))
  const unique = [...new Set(picked)]
  return unique.length && unique.length < EXPANDED_SOURCES.length ? unique : undefined
}
export function parseFilter(q: URLSearchParams): CorpusFilter {
  const y = Number(q.get('year'))
  const legacyWorld = q.get('atlas') === 'world'
  const expandedSources = parseExpandedSources(q)
  return {
    year: Number.isInteger(y) && y >= ARCHIVE_FIRST_YEAR && y <= LAST_YEAR && !legacyWorld ? y : legacyWorld && y ? y : null,
    minHa: Math.max(0, Number(q.get('min')) || 0),
    country: /^[A-Z]{2}$/.test(q.get('country') ?? '') ? q.get('country')! : '',
    expandedSources,
    evidence: evidenceMask(q),
  }
}
/** The GlobFire year on show: the chosen year when it has a register, else the latest. */
export const worldYear = (f: CorpusFilter, q: URLSearchParams) => {
  const y = f.year ?? Number(q.get('gy'))
  return y >= WORLD_YEARS[0] && y <= WORLD_YEARS[1] ? y : WORLD_YEARS[1]
}

interface Props {
  engine: Engine
  q: URLSearchParams
  go: Go
  open: (row: Pick) => void
  ready: boolean
}
export interface Pick {
  id: string
  incident?: string
  steps: number
  year?: number
  lon?: number
  lat?: number
}

export default function World({ engine, q, go, open, ready }: Props) {
  const layout = useLayout()
  const phone = layout === 'phone'
  const layers = useMemo(() => parseLayers(q, phone), [q, phone])
  const filter = useMemo(() => {
    const f = parseFilter(q)
    if (f.evidence && layers.includes('event')) f.evidenceYear = worldYear(f, q)
    return f
  }, [q, layers])
  const gy = worldYear(filter, q)
  const [view, setView] = useState<{ list: ListRow[]; counts: Partial<Record<LayerId, number>> }>({ list: [], counts: {} })
  const [hist, setHist] = useState<Hist>({})
  const [totals, setTotals] = useState<Totals>()
  const [loading, setLoading] = useState<Record<string, string>>({})
  const [hover, setHover] = useState<Hover | null>(null)
  const [limit, setLimit] = useState(40)
  const [sheet, setSheet] = useState(false)
  const pick = q.get('pick')
  const lang=q.get('lang')
  const locale=lang==='es'||lang==='pt'?lang:'en'
  const [attempt,retry]=useState(0)
  const t=translate(locale)
  const labels=atlasLabels(locale)
  const n=(value:number)=>number(locale,value)
  const [retryIndex,reload]=useState(0)
  const pickedYear = q.get('gy')
  const [codes, setCodes] = useState<string[]>([])
  useEffect(() => {
    const cancel = new AbortController()
    json<string[]>('geography/countries.json', cancel.signal)
      .then(rows => setCodes(rows.filter(c => /^[A-Z]{2}$/.test(c)).sort((a, b) => country(a,locale).localeCompare(country(b,locale),locale))))
      .catch(() => { /* The atlas remains usable without the optional list. */ })
    return () => cancel.abort()
  }, [locale])
  const [selected, setSelected] = useState<{ id: string; row?: Entry; error?: string; absent?: boolean }>()
  const filterKey = JSON.stringify(filter)
  const sourcesKey = filter.expandedSources?.join(',') ?? ''
  const filterSeq = useRef(0)
  const moving = useRef(0)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  // Insets are relative to the map cell, independent of the surrounding rails.
  useEffect(() => {
    engine.setInsets({top:0,right:0,bottom:48,left:0})
    engine.map.resize()
  }, [engine, layout, sheet])
  const margin = useRef<HTMLElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(()=>{if(pick) margin.current?.scrollTo(0,0)},[pick,layout])

  // load the registers each visible layer needs
  useEffect(() => {
    if (!ready) return
    const update = (p:Progress) => {
      if(p.name==='world' && p.year!==gy)return
      const key = p.name === 'world' ? 'event' : p.name
      setLoading((s) => {
        const next = { ...s }
        if (p.state === 'loading')
          next[key] =
            p.name === 'world'
              ? 'GlobFire ' + p.year
              : p.name==='hourly'?'GOFER'
              : p.name === 'effis'
                ? 'EFFIS'
                : p.name === 'spain'
                  ? 'España'
                  : p.name === 'expanded'
                    ? 'ICNF · NFDB · FEDS'
                    : 'Fireline Atlas'
        else if (p.state === 'error') next[key] = 'error: ' + p.message
        else delete next[key]
        return next
      })
      if (p.hist) setHist(p.hist)
      if (p.totals) setTotals(p.totals)
      if (p.state === 'ready') refresh()
    }
    const off=corpus.on(update)
    if(progress.hourly && progress.hourly.state!=='ready') update(progress.hourly)
    if(retryIndex && progress.hourly?.state==='error')corpus.load('hourly').catch(()=>{})
    if (layers.includes('scar')) {
      corpus.load('effis').catch(() => {})
      corpus.load('spain').catch(() => {})
    } else {
      setLoading((s) => {
        if (!s.effis && !s.spain) return s
        const next = { ...s }
        delete next.effis
        delete next.spain
        return next
      })
    }
    if (layers.includes('event')) {
      const worldProg = progress['world:' + gy]
      if (worldProg) update(worldProg)
      else setLoading((s) => {
        if (!s.event) return s
        const next = { ...s }
        delete next.event
        return next
      })
      corpus.load('world', gy).catch(() => {})
    } else {
      setLoading((s) => {
        if (!s.event) return s
        const next = { ...s }
        delete next.event
        return next
      })
    }
    if (layers.includes('expanded')) corpus.load('expanded', undefined, filter.expandedSources).catch(() => {})
    else
      setLoading((s) => {
        if (!s.expanded) return s
        const next = { ...s }
        delete next.expanded
        return next
      })
    return off
  }, [ready, layers.join(), gy, sourcesKey,retryIndex]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!ready) return
    const seq = ++filterSeq.current
    setLoading(s => ({ ...s, evidence: filter.evidence ? 'evidence' : 'records' }))
    corpus.filter(filter).then(({ hist, totals }) => {
      if (seq !== filterSeq.current) return
      setHist(hist)
      setTotals(totals)
      setLoading(s => { const next = { ...s }; delete next.evidence; return next })
      refresh()
    }).catch(() => {
      if (seq !== filterSeq.current) return
      setLoading(s => ({ ...s, evidence: 'error: evidence' }))
      setHist({})
      refresh()
    })
  }, [ready, filterKey,retryIndex]) // eslint-disable-line react-hooks/exhaustive-deps

  // the clustered corpus follows the camera
  const layersRef = useRef(layers)
  layersRef.current = layers
  const limitRef = useRef(limit)
  limitRef.current = limit
  const busy = useRef(false)
  const again = useRef(false)
  function refresh() {
    if (!mounted.current) return
    if (busy.current) {
      again.current = true
      return
    }
    busy.current = true
    corpus
      .view(engine.viewBox(), engine.map.getZoom(), layersRef.current, limitRef.current)
      .then((v) => {
        if (!mounted.current) return
        engine.setCorpus(v.clusters)
        setView({ list: v.list, counts: v.counts })
      })
      .catch(() => {})
      .finally(() => {
        busy.current = false
        if (again.current && mounted.current) {
          again.current = false
          refresh()
        }
      })
  }
  useEffect(() => {
    if (!ready) return
    const map = engine.map
    let last = 0
    const onMoveStart = () => setHover(null)
    const onMove = () => {
      const now = performance.now()
      if (now - last > 140) {
        last = now
        refresh()
      }
      clearTimeout(moving.current)
      moving.current = window.setTimeout(refresh, 160)
    }
    map.on('movestart', onMoveStart)
    map.on('move', onMove)
    engine.onHover = setHover
    refresh()
    return () => {
      map.off('movestart', onMoveStart)
      map.off('move', onMove)
      engine.onHover = undefined
      clearTimeout(moving.current)
    }
  }, [ready, engine, layers.join(), limit]) // eslint-disable-line react-hooks/exhaustive-deps

  // clicks on the globe
  useEffect(() => {
    let selection = 0
    engine.onPick = (p) => {
      const request = ++selection
      setHover(null)
      if (p.cluster >= 0) {
        corpus.expand(p.layer, p.cluster).catch(() => null).then((z) => {
          if (request !== selection) return
          const target = Math.min(16, Math.max(engine.map.getZoom() + 1.2, (z ?? engine.map.getZoom() + 2) + 0.35))
          engine.map.easeTo({ center: p.lngLat, zoom: target, duration: 900, essential: true })
        })
        return
      }
      corpus.entry(p.ref).then((row) => {
        if (request !== selection || !row) return
        const worldYr = row.collection === 'world' ? row.year : undefined
        if (opensDirectly(row)) open({ id: row.id, incident: row.incident, steps: row.steps, year: worldYr, lon: row.lon, lat: row.lat })
        else go(worldYr ? { pick: row.id, gy: String(worldYr) } : { pick: row.id })
      })
    }
    return () => {
      selection++
      engine.onPick = undefined
    }
  }, [engine, open, go])

  // on mobile, opening a pick from the map or search reveals the selected card inside the sheet
  useEffect(() => {
    if (phone && pick) setSheet(true)
  }, [phone, pick])

  // the picked record: outline on the globe, card in the panel
  useEffect(() => {
    if (!ready) return
    setHover(null)
    if (!pick) {
      setSelected(undefined)
      engine.select(null)
      return
    }
    const c = new AbortController()
    engine.select(null)
    setSelected({ id: pick })
    corpus
      .record(pick, Number(pickedYear) || undefined)
      .then(async (row) => {
        if (c.signal.aborted) return
        if (!row) {
          setSelected({ id: pick, absent: true })
          return
        }
        setSelected({ id: pick, row })
        let rings = row.rings
        if (!rings && row.steps && (row.file || row.incident)) {
          try {
            rings = (await getStudy(row, c.signal)).steps.at(-1)?.rings
          } catch {
            if (!c.signal.aborted) setSelected({id:pick,row:{...row,issues:['outline']}})
          }
        }
        if (c.signal.aborted) return
        if(rings && !row.rings) setSelected({id:pick,row:{...row,rings}})
        const hasPos = Number.isFinite(row.lon) && Number.isFinite(row.lat)
        engine.select(rings ?? null, hasPos ? [row.lon, row.lat] : undefined)
        const b = rings && bounds([{ rings, time: '', ha: 0 }])
        if (b) engine.flyToBox(b, { maxZoom: 14, bearing: 0, pitch: Math.min(45, Math.max(engine.map.getPitch(), 35)), duration: 480, extra: 70 })
        else if (hasPos) engine.flyTo([row.lon, row.lat], 11, { bearing: 0, pitch: 30, duration: 480 })
      })
      .catch((e) => !c.signal.aborted && setSelected({ id: pick, error: e.message }))
    return () => c.abort()
  }, [ready, pick, pickedYear, engine, attempt])

  const toggle = (id: LayerId) => {
    const next = layers.includes(id) ? layers.filter((l) => l !== id) : [...layers, id]
    go({ layers: LAYERS.filter((l) => next.includes(l)).join(',') || 'none' }, true)
  }
  const toggleSource = (id: string) => {
    const current = filter.expandedSources ?? []
    const next = current.length === 0 ? [id] : current.includes(id) ? current.filter((s) => s !== id) : [...current, id]
    go({ sources: next.length && next.length < EXPANDED_SOURCES.length ? next.join(',') : undefined }, true)
  }
  const openRow = (r: ListRow) => {
    const worldYr = r.collection === 'world' ? r.year : undefined
    if (opensDirectly(r)) open({ id: r.id, incident: r.incident, steps: r.steps, year: worldYr })
    else if (!Number.isFinite(r.lon) || !Number.isFinite(r.lat)) open({ id: r.id, steps: r.steps, year: worldYr })
    else go(worldYr ? { pick: r.id, gy: String(worldYr) } : { pick: r.id })
  }
  const layerActive = (key: string) =>
    key === 'event' ? layers.includes('event')
    : key === 'effis' || key === 'spain' ? layers.includes('scar')
    : key === 'expanded' ? layers.includes('expanded')
    : true
  const busyText = Object.entries(loading).filter(([key, v]) => layerActive(key) && !v.startsWith('error')).map(([, v]) => v)
  const failed = Object.keys(loading).filter((key) => loading[key].startsWith('error') && layerActive(key))
  const failedSources:Record<string,string>={hourly:'GOFER',event:'GlobFire',effis:'EFFIS',spain:'España',expanded:labels.expanded[0],evidence:t('Filtros','Filters','Filtros')}
  const totalOf = (id: LayerId) => (id === 'event' ? (totals?.worldYear === gy ? totals.event : undefined) : totals?.[id])
  const expandedOn = layers.includes('expanded')
  const activeSources = filter.expandedSources ?? []

  const count=Object.values(view.counts).reduce((a,v)=>a+(v??0),0)
  const [table,setTable]=useState(false)
  const selection=selected?.id===pick && <Selected retry={()=>retry(n=>n+1)} locale={locale} go={go} sel={selected} onClose={() => go({ pick: undefined, gy: q.get('gy') ?? undefined })} onOpen={(r) => open({ id: r.id, steps: r.steps, year: r.collection === 'world' ? r.year : undefined, incident: r.incident })} />
  const layersPanel=<><section className="fa-layers" aria-label={t('Capas','Map layers','Camadas')}>
       <h2 className="plate-heading">{t('Qué se muestra en el mapa','On the map','O que se mostra no mapa')}<small>{t('Pulsa una fila para mostrarla u ocultarla','Choose a row to show or hide it','Selecione uma linha para a ver ou ocultar')}</small></h2>
        {LAYERS.map(id=>{
          const on=layers.includes(id)
          const value=on?view.counts[id]:totalOf(id)
          const [title,subtitle]=labels[id]
          return <button key={id} className={'fa-chip '+id+(on?' on':'')} aria-pressed={on} onClick={()=>toggle(id)}>
            <i className="fa-dot"/>
            <span><span className="fa-chip-t">{title}{id==='expanded'&&on&&activeSources.length>0&&<em> · {activeSources.length}/{EXPANDED_SOURCES.length}</em>}</span>
             <small><b>{!on?t('Oculto','Hidden','Oculto'):value===undefined?'…':n(value)}</b>{on&&value!==undefined?' '+(value===1?t('registro','record','registo'):t('registros','records','registos')):''} · {subtitle}{id==='event'&&<em> {gy}</em>}</small>
            </span>
          </button>
        })}
      </section>
      {expandedOn && (
        <div role="group" aria-label={t('Fuentes de archivos regionales','Regional archive sources','Fontes de arquivos regionais')} className="fa-sources">
          <button className="fa-pill" aria-pressed={activeSources.length === 0} onClick={() => go({ sources: undefined }, true)}>
            {t("Todas","All 9","Todas")}
          </button>
          {EXPANDED_SOURCES.map((s) => {
            const picked = activeSources.includes(s.id)
            const cnt = totals?.expandedBySource?.[s.id]
            return (
              <button
                key={s.id}
                className="fa-pill"
                aria-pressed={picked}
                title={s.region + ' · ' + s.label + (cnt != null ? ' (' + n(cnt) + t(' registros)',' records)',' registos)') : '')}
                onClick={() => toggleSource(s.id)}
              >
                {s.label}
              </button>
            )
          })}
        </div>
      )}
   </>
   const filters=<><EvidenceFilters mask={filter.evidence ?? 0} layers={layers} go={go} lang={q.get('lang')} toggle={toggle} />
      <div className="fa-filters">
        {(codes.length > 0 || filter.country) && (
          <select aria-label={t('País','Country','País')} className="fa-country" title={filter.country ? country(filter.country,locale) : t('Cualquier país','Any country','Qualquer país')}
            value={filter.country} onChange={e => go({ country: e.target.value || undefined, pick: undefined })}>
            <option value="">{t('Todos los países','All countries','Todos os países')}</option>
            {filter.country && !codes.includes(filter.country) && <option value={filter.country}>{country(filter.country,locale)}</option>}
            {codes.map(code => <option key={code} value={code}>{country(code,locale)}</option>)}
          </select>
        )}
        <select aria-label={t('Área mínima','Minimum area','Área mínima')} value={filter.minHa} onChange={(e) => go({ min: e.target.value === '0' ? undefined : e.target.value })}>
          <option value="0">{t('Cualquier área','Any size','Qualquer área')}</option>
          {[10, 100, 1000, 10000].map((a) => (
            <option key={a} value={a}>
              ≥ {n(a)} ha
            </option>
          ))}
        </select>
      </div>
    </>
    const index=<><div className="fa-inview" aria-live="polite"><b>{n(count)}</b> {count===1?t('registro en esta parte del mapa','record in this part of the map','registo nesta parte do mapa'):t('registros en esta parte del mapa','records in this part of the map','registos nesta parte do mapa')}
      <small>{t('Un incendio puede figurar en varias fuentes.','Several sources may cover the same fire.','Um incêndio pode constar de várias fontes.')}</small></div>
      <div className="fa-list" ref={listRef} role="region" aria-label={t('Registros visibles','Records in view','Registos visíveis')}>
        {!view.list.length && <p className="fa-empty">{busyText.length ? t('Cargando registros…','Loading records…','A carregar registos…') : t('Sin resultados. Aleja el mapa o cambia los filtros.','No records here. Zoom out or adjust filters.','Sem resultados. Afaste o mapa ou altere os filtros.')}</p>}
        {!!view.list.length && (table && !phone ?
          <table className="plate-register">
            <thead><tr><th scope="col">{t('Registro','Record','Registo')}</th><th scope="col">{t('Fuente','Source','Fonte')}</th><th scope="col">{t('Área','Area','Área')}</th></tr></thead>
            <tbody>{view.list.map(r=><tr key={r.ref}>
              <th scope="row"><button onClick={()=>openRow(r)}>{r.name}</button><small>{r.country?country(r.country,locale)+' · ':''}{range(r,locale)}</small></th>
              <td>{r.source.split(' · ')[0]}</td>
              <td>{hectares(r.ha,locale)}<small>{recordLabel(r,locale,true)}</small></td>
            </tr>)}</tbody>
          </table> :
          <div role="list">{view.list.map((r) => (
            <div key={r.ref} role="listitem"><Row locale={locale} r={r} onOpen={openRow} engine={engine} /></div>
          ))}</div>)}
        {view.list.length >= limit && (
          <button className="fa-more" onClick={() => setLimit(limit + 60)}>
            {t('Ver más registros','Show more in view','Ver mais registos')}
          </button>
        )}
      </div>
    </>
    const years=<Years locale={locale} hist={hist} filter={filter} go={go} gy={gy} layers={layers} />
    const intro=<header className="plate-intro">
      <h1>{t('Incendios forestales del pasado en el mapa','Explore wildfire history','Incêndios florestais do passado no mapa')}</h1>
      <p>{t('Mira qué superficie quemó cada incendio, en qué fechas y, si hay mapas de varios días, cómo avanzó sobre el relieve. Cada dato indica de dónde sale.', 'See how much land burned and when. Follow changes across the terrain where successive maps exist. Each record identifies its sources.', 'Veja a área ardida, as datas e, quando há vários mapas, como o incêndio avançou sobre o relevo. Cada dado indica a sua origem.')}</p>
      <ol><li>{t('Busca un lugar o mueve el globo.','Search for a place or move the globe.','Procure um lugar ou mova o globo.')}</li>
      <li>{t('Pulsa un punto para ver su ficha.','Select a point to open its record.','Selecione um ponto para abrir a ficha.')}</li>
      <li>{t('Los puntos rojos se reproducen en 3D.','Red points open 3D replays.','Os pontos vermelhos têm reprodução 3D.')}</li></ol>
      <small>{t('Archivo histórico sin alertas ni predicciones en tiempo real.','Historical archive without live alerts or forecasts.','Arquivo histórico sem alertas nem previsões em tempo real.')}</small>
    </header>
    const key=<>{layersPanel}<Guide locale={locale}/>{!selection && <Bench go={go} locale={locale}/>}</>
    const credits=<footer className="plate-attribution"><strong>{t('Mapa base','Basemap','Mapa base')}</strong> <Credits phone={false} locale={locale}/></footer>
    const listing=<>{filters}{index}</>
    const tablet=layout==='tablet'
  return (
    <>
      {(busyText.length > 0 || failed.length > 0) && (
        <div className="fa-toast" role="status">
          {failed.length ? (
            <>{t('Faltan registros.','Some records did not load.','Faltam registos.')} {failed.map(key=>failedSources[key]).join(' · ')} <button onClick={() => reload(n=>n+1)}>{t('Reintentar','Retry','Tentar novamente')}</button></>
          ) : (
            <>
              <span className="fa-spin" /> {t("Cargando","Loading","A carregar")} {busyText.join(' · ')}…
            </>
          )}
        </div>
      )}
      {hover && !phone && <Tip h={hover} locale={locale} mapEl={engine.map.getContainer()} />}
      {phone ? <section className={'fa-sheet'+(sheet?' open':'')}>
         <button className="fa-sheet-h" onClick={()=>setSheet(!sheet)} aria-expanded={sheet}>
          <b>{selected?.row?.name??t('Explorar el archivo','Explore fires','Explorar o arquivo')}</b>
          <small>{n(count)} {count===1?t('registro','record','registo'):t('registros','records','registos')} {sheet?'↓':'↑'}</small>
         </button>
         <section className="fa-sheet-body" ref={margin}>{selection}{!selection && intro}{years}{key}{listing}</section>
        </section>:<>
        <aside className={'fa-panel'+(table?' is-table':'')} ref={tablet?margin:undefined} aria-label={t('Explorar','Explore','Explorar')}>
          {tablet&&selection}
          {!table && <>{intro}{tablet && key}{filters}</>}
          {index}
          <button className="plate-toggle" aria-pressed={table} onClick={()=>{setTable(!table);listRef.current?.scrollTo(0,0);if(tablet)margin.current?.scrollTo(0,0)}}>
           {table?t('Volver a los filtros','Back to filters','Voltar aos filtros'):t('Ver la lista en tabla','View as a table','Ver a lista em tabela')} →
           <small>{n(Math.min(view.list.length,count))} {t('de','of','de')} {n(count)}</small>
          </button>
          {tablet&&credits}
        </aside>
        {years}
        {!tablet && <aside ref={margin} className="fa-key" aria-label={t('Leyenda','Legend','Legenda')}>{selection}{key}{credits}</aside>}
        </>}
    </>
  )
}

function Guide({locale}:{locale:Locale}){
 const t=translate(locale)
 return <section className="plate-guide">
 <h2 className="plate-heading">{t('Cómo leer el globo','Reading the globe','Como ler o globo')}</h2>
 <div><i>54</i>{t('Varios registros. Acércate para separarlos.','Multiple records. Zoom in to separate them.','Vários registos. Aproxime para os separar.')}</div>
 <div><i/>{t('Un incendio con mapas sucesivos.','A fire with successive maps.','Um incêndio com mapas sucessivos.')}</div>
 <div><i/>{t('El registro que tienes abierto.','The selected record.','O registo selecionado.')}</div>
 </section>
}
function Bench({ go,locale }: { go: Go;locale:Locale }) {
  const t=translate(locale)
  const tools=[
   ['twoClocks',t('Cuándo se publicó cada mapa','When each map was published','Quando se publicou cada mapa'),'Copernicus'],
   ['compare',t('Incendios similares','Similar fires','Incêndios semelhantes'),t('Por forma','By shape','Pela forma')],
   ['lab',t('Evaluación de modelos','Model evaluation','Avaliação de modelos'),t('Resultados','Scores','Resultados')]
  ]
  return <nav className="fa-bench" aria-label={t('Análisis','Research tools','Análise')}>
    <h2 className="plate-heading">{t('Herramientas de análisis','Analysis tools','Ferramentas de análise')}<small>Ourense 2025 · Copernicus EMSR837</small></h2>
    <div className="fa-bench-g ruled-list">{tools.map(([tool,label,note])=>
      <a key={tool} href={'?case=ourense&tool='+tool+'&lang='+locale} onClick={event=>{
       if(event.metaKey||event.ctrlKey||event.altKey||event.shiftKey)return
       event.preventDefault()
       go({case:'ourense',tool,pick:undefined,gy:undefined})
      }}>{label}<small>{note}</small></a>)}</div>
   </nav>
}

function Row({ r, onOpen, engine, locale }: { locale: Locale; r: ListRow; onOpen: (r: ListRow) => void; engine: Engine }) {
  const t=translate(locale)
  const replay = capabilities(r).mode==='sequence'
  const hasPos = Number.isFinite(r.lon) && Number.isFinite(r.lat)
  return (
    <button
      className={'fa-row ' + r.layer}

      onClick={() => onOpen(r)}
      onMouseEnter={() => hasPos && engine.highlight([r.lon, r.lat], replay ? 9 : 5)}
      onMouseLeave={() => engine.highlight(null)}
      onFocus={() => hasPos && engine.highlight([r.lon, r.lat], 6)}
      onBlur={() => engine.highlight(null)}
      title={replay ? t('Ver en 3D','Open the 3D replay','Ver em 3D') : t('Ver ficha','Show this record','Ver ficha')}
    >
      <i className="fa-dot" />
      <span className="fa-row-main">
        <b>{r.name}</b>
        <small>
          {r.collection !== 'spain' && r.country ? country(r.country,locale) + ' · ' : ''}
          {range(r,locale)}
        </small>
        <small className="fa-src">
          {t('Fuente','Source','Fonte')} · {r.source.split(' · ')[0]}
          {r.report?t(' · informe',' · report',' · relatório'):r.sequence?t(' · secuencia',' · replay',' · sequência'):''}
        </small>
      </span>
      <span className="fa-row-side">
        <b>{hectares(r.ha,locale)}</b>
        <small>{recordLabel(r,locale,true)}</small>
      </span>
    </button>
  )
}

function Tip({ h, locale, mapEl }: { h: Hover; locale: Locale; mapEl: HTMLElement }) {
  const t = translate(locale)
  const w = mapEl.clientWidth || 600
  const bh = mapEl.clientHeight || 400
  const flipX = h.x > w - 290
  const x = Math.max(8, Math.min(w - 8, h.x))
  const top = Math.max(30, Math.min(bh - 30, h.y))
  const pos = flipX ? { right: Math.max(8, w - x + 14), top } : { left: x, top }
  return (
    <div className={'hovertip fa-tip' + (flipX ? ' flip-x' : '')} style={pos}>
      <b>{h.n > 1 ? number(locale, h.n) + ' ' + atlasLabels(locale)[h.layer][0] : h.name}</b>
      <div className="c">
        {h.n > 1
          ? t('Pulsa para acercarte', 'Select to zoom in', 'Selecione para aproximar')
          : (h.date || t('Sin fecha', 'Undated', 'Sem data')) + ' · ' + hectares(h.ha, locale) + ' · ' + atlasLabels(locale)[h.layer][0]}
      </div>
    </div>
  )
}

function recordLayer(r?: Entry): LayerId {
  if (!r) return 'replay'
  if (r.collection === 'world') return 'event'
  if (r.collection === 'expanded') return 'expanded'
  if (capabilities(r).mode === 'sequence') return 'replay'
  return 'scar'
}

function Selected({ sel, onClose, onOpen, go, locale, retry }: { locale:Locale; retry:()=>void; go: Go; sel: { id: string; row?: Entry; error?: string; absent?: boolean }; onClose: () => void; onOpen: (r: Entry) => void }) {
  const r = sel.row
  const t=translate(locale)
  const km=useMemo(()=>r?.rings && perimeterKm(r.rings),[r?.rings])
  const angle=(v:number,positive:string,negative:string)=> number(locale,Math.abs(v),3)+'° '+(v>=0?positive:negative)
  const err = sel.absent ? t('No se encuentra la ficha en esta edición.','This record is absent from this edition.','Registo ausente nesta edição.') : sel.error
  return (
    <section className={'fa-selected ' + recordLayer(r)} aria-label={t('Ficha seleccionada','Selected record','Ficha selecionada')}>
      <div className="fa-line">
        <small>{r ? recordLabel(r,locale) : t('Ficha','Record','Ficha')}</small>
        <button aria-label={t('Cerrar ficha','Close record','Fechar ficha')} onClick={onClose}>
          <Icon name="x" size={12} />
        </button>
      </div>
      {err ? (
        <p role="alert">{err} <button onClick={retry}>{t('Reintentar','Retry','Tentar novamente')}</button></p>
      ) : !r ? (
        <p>{t('Abriendo ficha…','Reading record…','A abrir a ficha…')}</p>
      ) : (
        <>
          <h2>{r.name}</h2>
          <LoadNotice issues={r.issues} locale={locale} retry={retry} />
          <p className="fa-meta">
            {r.collection !== 'spain' && r.country ? country(r.country,locale) + ' · ' : ''}
            {range(r,locale)}
          </p>
          <div className="fa-kv">
            <span>
              {t('Superficie','Area','Área')}<b>{hectares(r.ha,locale)}</b>
            </span>
            <span>
              {t('Fuente','Source','Fonte')}<b>{r.source.split(' · ')[0]}</b>
            </span>
            {km!=null&&km>0&&<span>{t('Borde aproximado','Approx. outline','Contorno aprox.')}<b>{number(locale,km,km<1?3:1)} km</b></span>}
            <span>{t('Coordenadas','Position','Coordenadas')}<b>{Number.isFinite(r.lat)&&Number.isFinite(r.lon)?angle(r.lat,'N','S')+' · '+angle(r.lon,'E',locale==='en'?'W':'O'):t('No disponibles','Unavailable','Indisponíveis')}</b></span>
          </div>
          {capabilities(r).mode==='perimeter'&&!r.issues?.length&&r.collection!=='world'&&!r.sequence&&<p className="fa-note">{t('Un único contorno muestra el área cartografiada. El avance se desconoce.','One outline shows the mapped area. The timing of spread is unknown.','Um único contorno mostra a área cartografada. Desconhece-se a progressão.')}</p>}
          {r.notes && <p className="fa-note">{recordNote(r,locale)}</p>}
          <div className="fa-actions">
            {['perimeter','sequence'].includes(capabilities(r).mode) ? (
              <button className="btn-red" onClick={() => onOpen(r)}>
                <Icon name="layers" size={13} /> {t('Ver en el relieve 3D','Open in 3D','Ver no relevo 3D')}
              </button>
            ) : r.collection === 'expanded' || (Number.isFinite(r.lat) && Number.isFinite(r.lon)) ? (
              <button className="btn-red" onClick={() => onOpen(r)}>
                <Icon name="layers" size={13} /> {t('Ver ficha','Open record','Ver ficha')}
              </button>
            ) : null}
            {r.sequence && (
              <a className="btn-ghost" href={'?case=' + encodeURIComponent(r.sequence) + '&fx=1&lang=' + locale} onClick={event => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                event.preventDefault()
                go({ case: r.sequence, fx: '1', pick: undefined, gy: undefined, step: undefined, time: undefined, against: undefined })
              }}>
                {t('Reproducir la secuencia →','Replay the dated sequence →','Reproduzir a sequência →')}
              </a>
            )}
            {r.report && (
              <a className="btn-ghost" href={r.report} target="_blank" rel="noreferrer">
                {t('Informe oficial ↗','Official report ↗','Relatório oficial ↗')}
              </a>
            )}
            {r.url && <a className="btn-ghost" href={r.url} target="_blank" rel="noreferrer">
              {t('Datos de origen ↗','Source ↗','Dados de origem ↗')}
            </a>}
          </div>
        </>
      )}
    </section>
  )
}

function Years({ hist, filter, go, gy, layers,locale }: { locale:Locale; hist: Hist; filter: CorpusFilter; go: Go; gy: number; layers: LayerId[] }) {
  const years = useMemo(() => Array.from({ length: LAST_YEAR - FIRST_YEAR + 1 }, (_, i) => FIRST_YEAR + i), [])
  const expandedOn = layers.includes('expanded')
  const total = (y: number) => (layers.includes('scar') ? (hist.scar?.[y] ?? 0) : 0) +
    (layers.includes('replay') ? (hist.replay?.[y] ?? 0) : 0) + (expandedOn ? (hist.expanded?.[y] ?? 0) : 0)
  const peak = Math.max(1, ...years.map(total))
  const events = layers.includes('event') && !(filter.evidence && (filter.country || filter.minHa)) && (!filter.evidence || !!Object.values(hist.event ?? {}).some(Boolean))
  const ePeak = Math.max(1, ...years.map((y) => hist.event?.[y] ?? 0))
  const t=translate(locale)
  const n=(v:number)=>number(locale,v)
  const all=t('Todos los años','All years','Todos os anos')
  const label = filter.year ?? all
  return (
    <nav className="fa-years" aria-label={t('Año','Year','Ano')}>
      <div className="fa-years-h">
        <b>{label}</b>
        <small>{filter.year ? n(total(filter.year)) + t(' registros',' records',' registos') + (events && hist.event?.[filter.year] ? ' · ' + n(hist.event[filter.year]) + ' GlobFire' : '') : t('Pulsa una barra para filtrar','Select a bar to filter','Selecione uma barra para filtrar')}</small>
        {events && !filter.year && (
          <span className="fa-years-key" aria-hidden="true">
            <i className="r" />
            {t("Registros","Records","Registos")}
            <i className="g" />
            GlobFire
          </span>
        )}
        {filter.year != null && (
          <button
            className="fa-pill"
            onClick={() =>
              go({
                year: undefined,
                gy: filter.year != null && filter.year >= WORLD_YEARS[0] && filter.year <= WORLD_YEARS[1] ? String(filter.year) : undefined,
              })
            }
          >
            {all} ×
          </button>
        )}
      </div>
      <div className="fa-bars">
        {events && (
          <em
            className="fa-gf"
            aria-hidden="true"
            style={{ left: (100 * (WORLD_YEARS[0] - FIRST_YEAR)) / years.length + '%', width: (100 * (WORLD_YEARS[1] - WORLD_YEARS[0] + 1)) / years.length + '%' }}
          >
            <span>GlobFire · {WORLD_YEARS.join("–")} · {t("en el globo","on globe","no globo")} {gy}</span>
          </em>
        )}
        {years.map((y) => {
          const v = total(y),
            on = filter.year === y
          return (
            <button
              key={y}
              aria-pressed={on}
              aria-label={y + ' · ' + n(v) + t(' registros',' records',' registos')}
              title={y + ' · ' + n(v) + t(' registros',' records',' registos') + (layers.includes('replay') && hist.replay?.[y] ? ' · ' + hist.replay[y] + t(' secuencias',' replays',' sequências') : '') + (events && hist.event?.[y] ? ' · ' + n(hist.event[y]) + ' GlobFire' : '')}
              className={(on ? 'on' : '') + (events && y === gy && !filter.year ? ' gy' : '')}
              onClick={() => go({ year: on ? undefined : String(y), gy: undefined, pick: undefined })}
            >
              {events && hist.event?.[y] ? <s style={{ height: 'calc((100% - 38px) * ' + Math.sqrt((hist.event[y] ?? 0) / ePeak).toFixed(3) + ')' }} /> : null}
              <i style={{ height: v ? Math.max(5, 100 * Math.sqrt(v / peak)) + '%' : 0 }} />
              {hist.replay?.[y] ? <u /> : null}
              <span>{y % 5 === 0 ? y : ''}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
