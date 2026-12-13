import type { Locale } from '../contracts/atlasV2'
import { capabilities, recordLabel } from './capabilities'
import { LoadNotice } from './LoadNotice'
import { evidenceMask } from './evidence'
import { EvidenceFilters } from './EvidenceFilters'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import { useLayout } from '../lib/layout'
import { corpus, type CorpusFilter, type Hist, type LayerId, type ListRow, type Totals } from './corpus'
import { area, bounds, country, getStudy, haShort, json, n, range, short, type Entry } from './data'
import { EXPANDED_SOURCES } from './expanded'
import type { Engine, Hover } from './map/engine'
import type { Go } from './Atlas'

const LAYERS: { id: LayerId; label: string; sub: string; hint: string }[] = [
  { id: 'replay', label: 'Dated replays', sub: 'Research sequences · hourly · 3D', hint: 'Fires with dated maps you can play on 3D terrain' },
  { id: 'scar', label: 'Burn scars', sub: 'EFFIS · Spanish archives', hint: 'EFFIS, Spanish archives and single research perimeters' },
  { id: 'event', label: 'Satellite events', sub: 'GlobFire MODIS · 24 years, 2002–2025', hint: 'GlobFire: every MODIS burned-area event of one year, worldwide' },
  { id: 'expanded', label: 'Regional archives', sub: '9 sources · on demand', hint: 'ICNF, Canada, Australia, MTBS, NIFC, FEDS, NBAC, CEMS and ICS-209 (loaded on demand)' },
]
// One worked case carries every research tool: the Copernicus EMS deliveries over Ourense and Larouco (EMSR837).
const BENCH: { tool: string; label: string; sub: string; icon: string; hint: string }[] = [
  { tool: 'twoClocks', label: 'Copernicus', sub: 'timeline', icon: 'calendar', hint: 'Copernicus EMS maps by capture and delivery time' },
  { tool: 'compare', label: 'Similar', sub: 'fires', icon: 'compare', hint: 'Analogue fires ranked by shape, size and season' },
  { tool: 'lab', label: 'Prediction', sub: 'lab', icon: 'spark', hint: 'Spread models scored against the observed maps' },
]
const VALID_EXPANDED_SOURCES = new Set<string>(EXPANDED_SOURCES.map((s) => s.id))
export const FIRST_YEAR = 2000,
  ARCHIVE_FIRST_YEAR = 1898,
  LAST_YEAR = 2026,
  WORLD_YEARS: [number, number] = [2002, 2025]

export function parseLayers(q: URLSearchParams, phone: boolean): LayerId[] {
  const raw = q.get('layers')
  if (raw != null) return LAYERS.map((l) => l.id).filter((id) => raw.split(',').includes(id))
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
  const pickedYear = q.get('gy')
  const [codes, setCodes] = useState<string[]>([])
  useEffect(() => {
    const cancel = new AbortController()
    json<string[]>('geography/countries.json', cancel.signal)
      .then(rows => setCodes(rows.filter(c => /^[A-Z]{2}$/.test(c)).sort((a, b) => country(a).localeCompare(country(b)))))
      .catch(() => { /* The atlas remains usable without the optional list. */ })
    return () => cancel.abort()
  }, [])
  const [selected, setSelected] = useState<{ id: string; row?: Entry; error?: string }>()
  const filterKey = JSON.stringify(filter)
  const sourcesKey = filter.expandedSources?.join(',') ?? ''
  const filterSeq = useRef(0)
  const moving = useRef(0)

  // the floating cards cover part of the map: camera moves keep targets clear of them
  useEffect(() => {
    engine.setInsets(phone ? { top: 0, right: 0, bottom: 150, left: 0 } : { top: 0, right: 0, bottom: 108, left: layout === 'tablet' ? 312 : 352 })
  }, [engine, phone, layout])

  // load the registers each visible layer needs
  useEffect(() => {
    if (!ready) return
    const off = corpus.on((p) => {
      const key = p.name === 'world' ? 'event' : p.name
      setLoading((s) => {
        const next = { ...s }
        if (p.state === 'loading')
          next[key] =
            p.name === 'world'
              ? 'GlobFire ' + p.year
              : p.name === 'effis'
                ? 'EFFIS burn scars'
                : p.name === 'spain'
                  ? 'Spanish archives'
                  : p.name === 'expanded'
                    ? 'regional archives'
                    : 'records'
        else if (p.state === 'error') next[key] = 'error: ' + p.message
        else delete next[key]
        return next
      })
      if (p.hist) setHist(p.hist)
      if (p.totals) setTotals(p.totals)
      if (p.state === 'ready') refresh()
    })
    if (layers.includes('scar')) {
      corpus.load('effis').catch(() => {})
      corpus.load('spain').catch(() => {})
    }
    if (layers.includes('event')) corpus.load('world', gy).catch(() => {})
    if (layers.includes('expanded')) corpus.load('expanded', undefined, filter.expandedSources).catch(() => {})
    else
      setLoading((s) => {
        if (!s.expanded) return s
        const next = { ...s }
        delete next.expanded
        return next
      })
    return off
  }, [ready, layers.join(), gy, sourcesKey]) // eslint-disable-line react-hooks/exhaustive-deps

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
  }, [ready, filterKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // the clustered corpus follows the camera
  const layersRef = useRef(layers)
  layersRef.current = layers
  const limitRef = useRef(limit)
  limitRef.current = limit
  const busy = useRef(false)
  const again = useRef(false)
  function refresh() {
    if (busy.current) {
      again.current = true
      return
    }
    busy.current = true
    corpus
      .view(engine.viewBox(), engine.map.getZoom(), layersRef.current, limitRef.current)
      .then((v) => {
        engine.setCorpus(v.clusters)
        setView({ list: v.list, counts: v.counts })
      })
      .catch(() => {})
      .finally(() => {
        busy.current = false
        if (again.current) {
          again.current = false
          refresh()
        }
      })
  }
  useEffect(() => {
    if (!ready) return
    const map = engine.map
    let last = 0
    const onMove = () => {
      const now = performance.now()
      if (now - last > 140) {
        last = now
        refresh()
      }
      clearTimeout(moving.current)
      moving.current = window.setTimeout(refresh, 160)
    }
    map.on('move', onMove)
    engine.onHover = setHover
    refresh()
    return () => {
      map.off('move', onMove)
      engine.onHover = undefined
      clearTimeout(moving.current)
    }
  }, [ready, engine, layers.join(), limit]) // eslint-disable-line react-hooks/exhaustive-deps

  // clicks on the globe
  useEffect(() => {
    engine.onPick = (p) => {
      if (p.cluster >= 0) {
        corpus.expand(p.layer, p.cluster).then((z) => {
          const target = Math.min(16, Math.max(engine.map.getZoom() + 1.2, (z ?? engine.map.getZoom() + 2) + 0.35))
          engine.map.easeTo({ center: p.lngLat, zoom: target, duration: 900, essential: true })
        })
        return
      }
      corpus.entry(p.ref).then((row) => {
        if (!row) return
        const worldYr = row.collection === 'world' ? row.year : undefined
        if (row.incident || row.steps > 1) open({ id: row.id, incident: row.incident, steps: row.steps, year: worldYr, lon: row.lon, lat: row.lat })
        else go(worldYr ? { pick: row.id, gy: String(worldYr) } : { pick: row.id })
      })
    }
    return () => {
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
          setSelected({ id: pick, error: 'This record is absent from the loaded registers.' })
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
        const hasPos = Number.isFinite(row.lon) && Number.isFinite(row.lat)
        engine.select(rings ?? null, hasPos ? [row.lon, row.lat] : undefined)
        const b = rings && bounds([{ rings, time: '', ha: 0 }])
        if (b) engine.flyToBox(b, { maxZoom: 14, pitch: Math.max(engine.map.getPitch(), 35), duration: 480, extra: 70 })
        else if (hasPos) engine.flyTo([row.lon, row.lat], 11, { pitch: 30, duration: 480 })
      })
      .catch((e) => !c.signal.aborted && setSelected({ id: pick, error: e.message }))
    return () => c.abort()
  }, [ready, pick, pickedYear, engine, attempt])

  const toggle = (id: LayerId) => {
    const next = layers.includes(id) ? layers.filter((l) => l !== id) : [...layers, id]
    go({ layers: LAYERS.map((l) => l.id).filter((l) => next.includes(l)).join(',') || 'none' }, true)
  }
  const toggleSource = (id: string) => {
    const current = filter.expandedSources ?? []
    const next = current.length === 0 ? [id] : current.includes(id) ? current.filter((s) => s !== id) : [...current, id]
    go({ sources: next.length && next.length < EXPANDED_SOURCES.length ? next.join(',') : undefined }, true)
  }
  const openRow = (r: ListRow) => {
    const worldYr = r.collection === 'world' ? r.year : undefined
    if (r.incident || r.steps > 1) open({ id: r.id, incident: r.incident, steps: r.steps, year: worldYr })
    else if (!Number.isFinite(r.lon) || !Number.isFinite(r.lat)) open({ id: r.id, steps: r.steps, year: worldYr })
    else go(worldYr ? { pick: r.id, gy: String(worldYr) } : { pick: r.id })
  }
  const busyText = Object.values(loading).filter((v) => !v.startsWith('error'))
  const failed = Object.values(loading).filter((v) => v.startsWith('error'))
  const totalOf = (id: LayerId) => (id === 'event' ? (totals?.worldYear === gy ? totals.event : undefined) : totals?.[id])
  const expandedOn = layers.includes('expanded')
  const activeSources = filter.expandedSources ?? []

  const panel = (
    <>
      {selected && <Selected retry={()=>retry(n=>n+1)} locale={locale} go={go} sel={selected} onClose={() => go({ pick: undefined, gy: q.get('gy') ?? undefined })} onOpen={(r) => open({ id: r.id, steps: r.steps, year: r.collection === 'world' ? r.year : undefined, incident: r.incident })} />}
      <section className="fa-layers" aria-label="Map layers">
        {LAYERS.map((l) => {
          const on = layers.includes(l.id)
          const total = totalOf(l.id)
          return (
            <button key={l.id} className={'fa-chip ' + l.id + (on ? ' on' : '')} aria-pressed={on} title={l.hint} onClick={() => toggle(l.id)}>
              <i />
              <span>
                <span className="fa-chip-t">
                  {l.label}
                  {l.id === 'event' && <em> · {gy}</em>}
                  {l.id === 'expanded' && on && activeSources.length > 0 && <em> · {activeSources.length}/{EXPANDED_SOURCES.length}</em>}
                </span>
                <small>{l.sub}</small>
              </span>
              <b>{on && view.counts[l.id] != null ? short(view.counts[l.id]!) : total != null ? short(total) : l.id === 'expanded' && !on ? 'Off' : '…'}</b>
            </button>
          )
        })}
      </section>
      {expandedOn && (
        <div role="group" aria-label="Regional archive sources" className="fa-sources">
          <button className="fa-pill" aria-pressed={activeSources.length === 0} onClick={() => go({ sources: undefined }, true)}>
            All 9
          </button>
          {EXPANDED_SOURCES.map((s) => {
            const picked = activeSources.includes(s.id)
            const cnt = totals?.expandedBySource?.[s.id]
            return (
              <button
                key={s.id}
                className="fa-pill"
                aria-pressed={picked}
                title={s.region + ' · ' + s.label + (cnt != null ? ' (' + n(cnt) + ' records)' : '')}
                onClick={() => toggleSource(s.id)}
              >
                {s.label}
              </button>
            )
          })}
        </div>
      )}
      <EvidenceFilters mask={filter.evidence ?? 0} layers={layers} go={go} lang={q.get('lang')} toggle={toggle} />
      <div className="fa-filters">
        <span className="fa-inview" aria-live="polite">
          <b>{n(Object.entries(view.counts).reduce((a, [, v]) => a + (v ?? 0), 0))}</b> in view
        </span>
        {(codes.length > 0 || filter.country) && (
          <select aria-label="Country" className="fa-country" title={filter.country ? country(filter.country) : 'Any country'}
            value={filter.country} onChange={e => go({ country: e.target.value || undefined, pick: undefined })}>
            <option value="">All countries</option>
            {filter.country && !codes.includes(filter.country) && <option value={filter.country}>{country(filter.country)}</option>}
            {codes.map(code => <option key={code} value={code}>{country(code)}</option>)}
          </select>
        )}
        <select aria-label="Minimum area" value={filter.minHa} onChange={(e) => go({ min: e.target.value === '0' ? undefined : e.target.value })}>
          <option value="0">Any size</option>
          {[10, 100, 1000, 10000].map((a) => (
            <option key={a} value={a}>
              ≥ {n(a)} ha
            </option>
          ))}
        </select>
      </div>
      <div className="fa-list" role="list" aria-label="Records in view">
        {!view.list.length && <p className="fa-empty">{busyText.length ? 'Loading records…' : 'No records here with these filters. Zoom out or change the year.'}</p>}
        {view.list.map((r) => (
          <Row locale={locale} key={r.ref} r={r} onOpen={openRow} engine={engine} />
        ))}
        {view.list.length >= limit && (
          <button className="fa-more" onClick={() => setLimit(limit + 60)}>
            Show more in view
          </button>
        )}
      </div>
    </>
  )

  const bench = <Bench go={go} />

  return (
    <>
      {(busyText.length > 0 || failed.length > 0) && (
        <div className="fa-toast" role="status">
          {failed.length ? (
            <>Could not load part of the corpus. <button onClick={() => location.reload()}>Retry</button></>
          ) : (
            <>
              <span className="fa-spin" /> Loading {busyText.join(' · ')}…
            </>
          )}
        </div>
      )}
      {hover && !phone && <Tip h={hover} />}
      {phone ? (
        <div className={'fa-sheet' + (sheet ? ' open' : '')}>
          <button className="fa-sheet-h" onClick={() => setSheet(!sheet)} aria-expanded={sheet}>
            <span className="fa-grip" />
            <b>{selected?.row ? selected.row.name : 'Explore fires'}</b>
            <small>{n(Object.entries(view.counts).reduce((a, [, v]) => a + (v ?? 0), 0))} in view</small>
          </button>
          <Years hist={hist} filter={filter} go={go} gy={gy} layers={layers} />
          <div className="fa-sheet-body">
            {!selected && bench}
            {panel}
          </div>
        </div>
      ) : (
        <>
          <aside className="fa-panel" aria-label="Explore">
            <header>
              <h1>Fire history, mapped</h1>
              <p>
                {totals ? n(totals.research - 1) : '258'} dated studies{totals?.hourly ? ', ' + totals.hourly + ' hourly reconstructions' : ''}, {totals?.effis ? n(totals.effis) : '109,675'} EFFIS records,{' '}
                {totals?.spain ? n(totals.spain) : '10,956'} Spanish records, 12.6M GlobFire perimeters and nine regional archives. Open a red marker to replay it in 3D.
              </p>
              {bench}
            </header>
            {panel}
          </aside>
          <Years hist={hist} filter={filter} go={go} gy={gy} layers={layers} />
        </>
      )}
    </>
  )
}

function Bench({ go }: { go: Go }) {
  return (
    <nav className="fa-bench" aria-label="Research bench">
      <div className="fa-bench-h">
        <b>Research bench</b>
        <small>Ourense 2025 · Copernicus EMSR837</small>
      </div>
      <div className="fa-bench-g">
        {BENCH.map((b) => (
          <a
            key={b.tool}
            href={'?case=ourense&tool=' + b.tool}
            title={b.hint}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
              event.preventDefault()
              go({ case: 'ourense', tool: b.tool, pick: undefined, gy: undefined })
            }}
          >
            <Icon name={b.icon} size={15} />
            <span>
              {b.label}
              <small>{b.sub}</small>
            </span>
          </a>
        ))}
      </div>
    </nav>
  )
}

function Row({ r, onOpen, engine, locale }: { locale: Locale; r: ListRow; onOpen: (r: ListRow) => void; engine: Engine }) {
  const replay = r.incident || r.steps > 1
  const hasPos = Number.isFinite(r.lon) && Number.isFinite(r.lat)
  return (
    <button
      className={'fa-row ' + r.layer}
      role="listitem"
      onClick={() => onOpen(r)}
      onMouseEnter={() => hasPos && engine.highlight([r.lon, r.lat], r.steps > 1 || r.incident ? 9 : 5)}
      onMouseLeave={() => engine.highlight(null)}
      onFocus={() => hasPos && engine.highlight([r.lon, r.lat], 6)}
      onBlur={() => engine.highlight(null)}
      title={replay ? 'Open the 3D replay' : 'Show this record'}
    >
      <i className="fa-dot" />
      <span className="fa-row-main">
        <b>{r.name}</b>
        <small>
          {r.collection !== 'spain' && r.country ? country(r.country) + ' · ' : ''}
          {range(r as unknown as Entry)}
        </small>
        <small className="fa-src">
          {r.incident ? '3D reconstruction · ' + r.source.split(' · ')[0] : r.collection === 'gofer' ? n(r.steps) + ' hourly extents · ' + r.source : r.collection === 'world' ? r.source : r.source.split(' · ')[0]}
          {r.report ? ' · official report' : r.sequence ? ' · has a replay' : ''}
        </small>
      </span>
      <span className="fa-row-side">
        <b>{r.ha ? haShort(r.ha) : '—'}</b>
        <small>{recordLabel(r,locale,true)}</small>
      </span>
    </button>
  )
}

function Tip({ h }: { h: Hover }) {
  const what =
    h.layer === 'replay'
      ? ['dated replay', 'dated replays']
      : h.layer === 'scar'
        ? ['burn scar', 'burn scars']
        : h.layer === 'expanded'
          ? ['regional record', 'regional records']
          : ['satellite event', 'satellite events']
  return (
    <div className="hovertip fa-tip" style={{ left: h.x, top: h.y }}>
      {h.n > 1 ? (
        <>
          <div>
            <b>{n(h.n)}</b> {what[1]}
          </div>
          <div className="c">{haShort(h.ha)} mapped · click to zoom in</div>
        </>
      ) : (
        <>
          <div>
            <b>{h.name}</b>
          </div>
          <div className="c">
            {h.date || 'Undated'} · {h.ha ? area(h.ha) : 'area unavailable'} · {what[0]}
          </div>
        </>
      )}
    </div>
  )
}

function Selected({ sel, onClose, onOpen, go, locale, retry }: { locale:Locale; retry:()=>void; go: Go; sel: { id: string; row?: Entry; error?: string }; onClose: () => void; onOpen: (r: Entry) => void }) {
  const r = sel.row
  return (
    <section className="fa-selected" aria-label="Selected record">
      <div className="fa-line">
        <small>{r ? recordLabel(r,locale) : 'Record'}</small>
        <button aria-label="Close record" onClick={onClose}>
          <Icon name="x" size={12} />
        </button>
      </div>
      {sel.error ? (
        <p role="alert">{sel.error}</p>
      ) : !r ? (
        <p>Reading record…</p>
      ) : (
        <>
          <h2>{r.name}</h2>
          <LoadNotice issues={r.issues} locale={locale} retry={retry} />
          <p className="fa-meta">
            {r.collection !== 'spain' && r.country ? country(r.country) + ' · ' : ''}
            {range(r)}
          </p>
          <div className="fa-kv">
            <span>
              Area<b>{area(r.ha)}</b>
            </span>
            <span>
              Source<b>{r.source.split(' · ')[0]}</b>
            </span>
            <span>
              Position<b>{Number.isFinite(r.lat) && Number.isFinite(r.lon) ? r.lat.toFixed(3) + '°, ' + r.lon.toFixed(3) + '°' : 'Unavailable'}</b>
            </span>
          </div>
          {r.notes && <p className="fa-note">{r.notes}</p>}
          <div className="fa-actions">
            {['perimeter','sequence'].includes(capabilities(r).mode) ? (
              <button className="btn-red" onClick={() => onOpen(r)}>
                <Icon name="layers" size={13} /> Open in 3D
              </button>
            ) : r.collection === 'expanded' || (Number.isFinite(r.lat) && Number.isFinite(r.lon)) ? (
              <button className="btn-red" onClick={() => onOpen(r)}>
                <Icon name="layers" size={13} /> Open record
              </button>
            ) : null}
            {r.sequence && (
              <a className="btn-ghost" href={'?case=' + r.sequence} onClick={event => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                event.preventDefault()
                go({ case: r.sequence, fx: '1', pick: undefined, gy: undefined, step: undefined, time: undefined, against: undefined })
              }}>
                Replay the dated sequence →
              </a>
            )}
            {r.report && (
              <a className="btn-ghost" href={r.report} target="_blank" rel="noreferrer">
                Official report ↗
              </a>
            )}
            {r.url && <a className="btn-ghost" href={r.url} target="_blank" rel="noreferrer">
              Source ↗
            </a>}
          </div>
        </>
      )}
    </section>
  )
}

function Years({ hist, filter, go, gy, layers }: { hist: Hist; filter: CorpusFilter; go: Go; gy: number; layers: LayerId[] }) {
  const years = useMemo(() => Array.from({ length: LAST_YEAR - FIRST_YEAR + 1 }, (_, i) => FIRST_YEAR + i), [])
  const expandedOn = layers.includes('expanded')
  const total = (y: number) => (layers.includes('scar') ? (hist.scar?.[y] ?? 0) : 0) +
    (layers.includes('replay') ? (hist.replay?.[y] ?? 0) : 0) + (expandedOn ? (hist.expanded?.[y] ?? 0) : 0)
  const peak = Math.max(1, ...years.map(total))
  const events = layers.includes('event') && !(filter.evidence && (filter.country || filter.minHa)) && (!filter.evidence || !!Object.values(hist.event ?? {}).some(Boolean))
  const ePeak = Math.max(1, ...years.map((y) => hist.event?.[y] ?? 0))
  const label = filter.year ?? 'All years'
  return (
    <nav className="fa-years" aria-label="Year">
      <div className="fa-years-h">
        <b>{label}</b>
        <small>{filter.year ? n(total(filter.year)) + ' records' + (events && hist.event?.[filter.year] ? ' · ' + short(hist.event[filter.year]) + ' GlobFire events' : '') : events ? 'GlobFire ' + gy + ' on the globe' : 'Pick a year'}</small>
        {events && !filter.year && (
          <span className="fa-years-key" aria-hidden="true">
            <i className="r" />
            Records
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
            All years ×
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
            <span>GlobFire · {WORLD_YEARS[1] - WORLD_YEARS[0] + 1} years</span>
          </em>
        )}
        {years.map((y) => {
          const v = total(y),
            on = filter.year === y
          return (
            <button
              key={y}
              aria-pressed={on}
              aria-label={y + ' · ' + n(v) + ' records'}
              title={y + ' · ' + n(v) + ' records' + (layers.includes('replay') && hist.replay?.[y] ? ' · ' + hist.replay[y] + ' replays' : '') + (events && hist.event?.[y] ? ' · ' + n(hist.event[y]) + ' satellite events' : '')}
              className={(on ? 'on' : '') + (events && y === gy && !filter.year ? ' gy' : '')}
              onClick={() => go({ year: on ? undefined : String(y), gy: undefined })}
            >
              {events && hist.event?.[y] ? <s style={{ height: 'calc((100% - 38px) * ' + Math.sqrt((hist.event[y] ?? 0) / ePeak).toFixed(3) + ')' }} /> : null}
              <i style={{ height: v ? Math.max(5, 100 * Math.sqrt(v / peak)) + '%' : 0 }} />
              {hist.replay?.[y] ? <u /> : null}
              <span>{y % 5 === 0 || y === LAST_YEAR ? y : ''}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
