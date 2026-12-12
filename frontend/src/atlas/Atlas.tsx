import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Icon, Logo } from '../components/Icon'
import AtlasMap, { type Cell } from './AtlasMap'
import {
  area,
  country,
  effis,
  n,
  plain,
  range,
  records,
  worldYear,
  type Entry,
  type Region,
  type Registry,
} from './data'
import './atlas.css'

const Case = lazy(() => import('./StudyView'))
const regions: Record<Region, string> = { europe: 'Fire progressions', spain: 'Spain', effis: 'EFFIS', world: 'World' }
const descriptions: Record<Region, string> = {
  europe: 'Track how past fires grew and compare their footprints at the same scale.',
  spain: 'Historical selection · Bombers, EGIF and the Spanish subset of EFFIS. Some records overlap.',
  effis: 'Satellite burn scars · Europe and neighbouring countries. Includes the same Spanish EFFIS records.',
  world: 'GlobFire · 12,567,011 satellite events across 24 years. Open a cell or choose a record.',
}
const EMPTY: Entry[] = []
type Go = (changes: Record<string, string | undefined>, replace?: boolean) => void
interface Catalogue {
  rows: Entry[]
  registry?: Registry
}

export default function Atlas() {
  const [q, change] = useState(() => new URLSearchParams(location.search))
  const key = q.get('atlas') as Region
  const region = Object.prototype.hasOwnProperty.call(regions, key) ? key : 'europe'
  const year =
    region === 'world' &&
    Number(q.get('year')) >= 2002 &&
    Number(q.get('year')) <= 2025 &&
    Number.isInteger(+q.get('year')!)
      ? Number(q.get('year'))
      : 2025
  const [dataset, load] = useState<Catalogue>()
  const [error, setError] = useState('')
  const [retry, again] = useState(0)
  const [copied, copy] = useState('')
  useEffect(() => {
    const pop = () => change(new URLSearchParams(location.search))
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])
  function go(changes: Record<string, string | undefined>, replace = false) {
    const next = new URLSearchParams(q)
    for (const [key, value] of Object.entries(changes)) {
      if (!value) next.delete(key)
      else next.set(key, value)
    }
    history[replace ? 'replaceState' : 'pushState'](null, '', '?' + next)
    change(next)
  }
  useEffect(() => {
    const controller = new AbortController(),
      s = controller.signal
    load(undefined)
    setError('')
    const task =
      region === 'world'
        ? worldYear(year, s).then((registry) => ({ rows: registry.sample, registry }))
        : (region === 'effis' ? effis(s) : records(region, s)).then((rows) => ({ rows }))
    task
      .then((d) => {
        if (!s.aborted) load(d)
      })
      .catch((err) => {
        if (!s.aborted) setError(err.message)
      })
    return () => controller.abort()
  }, [region, year, retry])
  const id = q.get('case') ?? ''
  const row = useMemo(
    () => (id ? (dataset?.registry ? dataset.registry.find(id) : dataset?.rows.find((r) => r.id === id)) : undefined),
    [dataset, id],
  )
  useEffect(() => {
    document.title = (row ? row.name + ' · ' : '') + 'Fireline Atlas · Wildfire history'
  }, [row])
  useEffect(() => {
    document.querySelector('.fa-app')?.scrollTo(0, 0)
  }, [id])
  const back = () => go({ case: undefined, against: undefined, step: undefined, clock: undefined })
  const share = async () => {
    try {
      await navigator.clipboard.writeText(location.href)
      copy('Link copied')
    } catch {
      copy('Copy the address bar')
    }
    setTimeout(() => copy(''), 2500)
  }
  return (
    <div className="fa-app">
      <header className="fa-bar">
        <a className="brand" href="./">
          <Logo />
          Fireline Atlas
        </a>
        <nav aria-label="Workspaces">
          <a className="active" href={'?atlas=' + region}>
            <Icon name="map" />
            Atlas
          </a>
          <a href="?incident=larouco-2025-08">
            <Icon name="layers" />
            Larouco 3D
          </a>
          <a href="?incident=pinhao-2019-03-01">
            <Icon name="drone" />
            Pinhão UAV
          </a>
        </nav>
        <span className="fa-spacer" />
        <button onClick={share}>
          <Icon name="share" />
          {copied || 'Share'}
        </button>
        <a href="./methods.html#atlas">
          <Icon name="info" />
          Methods
        </a>
      </header>
      <div className="fa-sub">
        {id ? (
          <>
            <button className="fa-back" onClick={back}>
              ← {regions[region]}
            </button>
            <h1>{row?.name ?? 'Record'}</h1>
            <span>{row && country(row.country)}</span>
          </>
        ) : (
          <>
            <div className="fa-tabs">
              {(Object.keys(regions) as Region[]).map((k) => (
                <a key={k} aria-current={region === k ? 'page' : undefined} href={'?atlas=' + k}>
                  {regions[k]}
                </a>
              ))}
            </div>
            <span className="fa-spacer" />
            <span className="fa-caution">Historical observations · research and training</span>
          </>
        )}
      </div>
      {error ? (
        <div role="alert" className="fa-status">
          {error} <button onClick={() => again(retry + 1)}>Try again</button>
        </div>
      ) : !dataset ? (
        <div role="status" className="fa-status">
          Loading {regions[region]}…
        </div>
      ) : id ? (
        row ? (
          <Suspense fallback={<div className="fa-status">Opening record…</div>}>
            <Case key={row.id} row={row} all={dataset.rows} q={q} go={go} />
          </Suspense>
        ) : (
          <div className="fa-status">
            This record is absent from this collection or year. <button onClick={back}>Return to results</button>
          </div>
        )
      ) : (
        <Explorer key={region + year} region={region} data={dataset} q={q} go={go} />
      )}
    </div>
  )
}

function download(rows: Entry[]) {
  const quoted = (v: string | number) =>
    '"' + (typeof v === 'string' ? v.replace(/^[=+@-]/, "'$&").replace(/"/g, '""') : v) + '"'
  const body = [
    'id,name,country,first_date,last_date,area_ha,lon,lat,maps,source,url,notes',
    ...rows.map((r) =>
      [r.id, r.name, r.country, r.start, r.end, r.ha || '', r.lon, r.lat, r.steps, r.source, r.url, r.notes ?? '']
        .map(quoted)
        .join(','),
    ),
  ]
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([body.join('\r\n')], { type: 'text/csv;charset=utf-8' }))
  a.download = 'fireline-atlas.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function Explorer({ region, data, q, go }: { region: Region; data: Catalogue; q: URLSearchParams; go: Go }) {
  const { rows, registry } = data,
    world = !!registry
  const [hover, hovered] = useState('')
  const [limit, show] = useState(40)
  const year = q.get('year') || '',
    search = q.get('q') ?? '',
    code = q.get('country') || ''
  const layer = q.get('with') ?? '',
    min = Number(q.get('min')) || 0
  const order = q.get('sort') || (region === 'europe' ? 'depth' : 'area')
  const cell = q.has('cell') && registry?.grid[Number(q.get('cell'))] ? Number(q.get('cell')) : -1
  const bin = !world ? q.get('bin') : null
  const cellInfo = useMemo<Cell | undefined>(() => {
    if (registry) return registry.grid[cell]
    if (!bin || !/^[-0-9.]+,[-0-9.]+$/.test(bin)) return
    const [x, y] = bin.split(',').map(Number)
    if (Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 90) return [x, y, 0]
  }, [registry, cell, bin])
  const change = (k: string, v: string, replace = false) => {
    show(40)
    hovered('')
    go({ [k]: v, ...(k === 'year' && world ? { cell: undefined } : {}) }, replace)
  }
  const countries = useMemo(
    () =>
      [...(registry?.regions ?? new Set(rows.map((r) => r.country)))].sort((a, b) =>
        country(a).localeCompare(country(b)),
      ),
    [registry, rows],
  )
  const years = useMemo(() => {
    if (registry) return registry.years.map((y) => [String(y.year), y.count] as const)
    const out = new Map<string, number>()
    for (const row of rows) {
      const y = row.start.slice(0, 4)
      out.set(y, (out.get(y) ?? 0) + 1)
    }
    return [...out.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [registry, rows])
  const highest = Math.max(...years.map((y) => y[1]))
  const result = useMemo(() => {
    if (registry) return registry.filter(code, min, search.trim(), cell, layer === 'outlines', order)
    const keys = plain(search).trim().split(/\s+/).filter(Boolean)
    const totals = new Map<string, number>()
    const list = rows.filter((r) => {
      if ((code && code !== r.country) || r.ha < min) return false
      if (
        cellInfo &&
        (Math.floor(r.lon * 2) / 2 + 0.25 !== cellInfo[0] || Math.floor(r.lat * 2) / 2 + 0.25 !== cellInfo[1])
      )
        return false
      if (
        (layer === 'photos' && !r.features?.after) ||
        (layer === 'series' && r.steps < 2) ||
        (layer === 'reports' && !r.report) ||
        (layer === 'outlines' && !r.steps) ||
        (layer === 'linked' && !r.sequence) ||
        (layer === 'ems' && r.id !== 'ourense')
      )
        return false
      if (keys.length) {
        const title = plain([r.name, r.id, r.source, r.tags?.join(' '), r.start.slice(0, 4)].join(' '))
        if (!keys.every((k) => title.includes(k))) return false
      }
      const y = r.start.slice(0, 4)
      totals.set(y, (totals.get(y) ?? 0) + 1)
      return !year || y === year
    })
    list.sort((a, b) =>
      order === 'area'
        ? b.ha - a.ha
        : order === 'date'
          ? b.start.localeCompare(a.start)
          : Number(!!b.features?.before) - Number(!!a.features?.before) || b.steps - a.steps || b.ha - a.ha,
    )
    let grid: Cell[] | undefined
    if (!cellInfo && list.length > 500) {
      const bins = new Map<number, Cell>()
      for (const r of list) {
        const x = Math.floor(r.lon * 2),
          y = Math.floor(r.lat * 2),
          key = x * 1000 + y
        const bin = bins.get(key)
        if (bin) bin[2]++
        else bins.set(key, [x / 2 + 0.25, y / 2 + 0.25, 1])
      }
      grid = [...bins.values()]
    }
    return { length: list.length, at: (i: number) => list[i], list, totals, grid }
  }, [rows, registry, code, min, search, cell, layer, order, year, cellInfo])
  const visible = useMemo(
    () => Array.from({ length: Math.min(result.length, limit) }, (_, i) => result.at(i)),
    [result, limit],
  )
  const markers = useMemo(
    () =>
      'list' in result
        ? result.list
        : cellInfo
          ? Array.from({ length: result.length }, (_, i) => result.at(i))
          : visible,
    [result, cellInfo, visible],
  )
  const open = (r: Entry) => go({ case: r.id })
  const focus = (v: Cell) =>
    registry
      ? change('cell', String(registry.grid.findIndex((c) => c[0] === v[0] && c[1] === v[1])))
      : change('bin', v[0] + ',' + v[1])
  const options =
    region === 'europe'
      ? [
          ['photos', 'Sentinel-2 pairs'],
          ['series', 'Multiple maps'],
          ['ems', 'EMS deliveries'],
        ]
      : region === 'spain'
        ? [
            ['reports', 'Official reports'],
            ['outlines', 'Perimeters'],
          ]
        : [['outlines', 'Perimeters'], ...(region === 'effis' ? [['linked', 'With progression']] : [])]
  const hasFilter = search || code || min || layer || (!world && year)
  return (
    <main className="fa-layout">
      <section className="fa-left">
        <AtlasMap
          key={[bin ?? cell, code, search, layer, year, min].join('|')}
          fit={!!(code || search || layer === 'ems')}
          region={region}
          records={markers ?? EMPTY}
          hover={hover}
          cells={'grid' in result ? result.grid : undefined}
          onOpen={open}
          activeCell={cellInfo}
          onCell={focus}
        />
        <div className="fa-years">
          <div className="fa-line">
            <b>{world ? 'GlobFire events' : 'Source records'} by year</b>
            <small>
              {registry
                ? 'All countries · ' + n(registry.info.shown) + ' outlines in ' + registry.info.year
                : 'Selection in orange · all records in grey'}
            </small>
          </div>
          <div className="fa-hist">
            {years.map(([y, total], i) => (
              <button
                key={y}
                aria-label={y + ' · ' + n(total) + ' records'}
                title={y + ' · ' + ('totals' in result ? n(result.totals.get(y) ?? 0) + ' of ' : '') + n(total)}
                aria-pressed={y === (world ? String(registry?.info.year) : year)}
                onClick={() => change('year', y === year && !world ? '' : y)}
              >
                <i style={{ height: Math.max(4, (100 * total) / highest) + '%' }} />
                {'totals' in result && <em style={{ height: (100 * (result.totals.get(y) ?? 0)) / highest + '%' }} />}
                <span>
                  {i === 0 ||
                  i === years.length - 1 ||
                  (i % Math.ceil(years.length / 8) === 0 && years.length - i > Math.ceil(years.length / 13))
                    ? y
                    : ''}
                </span>
              </button>
            ))}
          </div>
        </div>
      </section>
      <aside className="fa-side">
        <section className="fa-controls">
          <div className="fa-line">
            <h1>
              {world
                ? 'Global archive'
                : region === 'europe'
                  ? 'Case library'
                  : region === 'spain'
                    ? 'Spanish archive'
                    : 'European burn scars'}
            </h1>
            {hasFilter ? (
              <a href={'?atlas=' + region + (world ? '&year=' + registry?.info.year : '')}>Clear filters</a>
            ) : null}
          </div>
          <p>{descriptions[region]}</p>
          {region === 'europe' && (
            <div className="fa-summary">
              <span>
                <b>238</b> sequences
              </span>
              <span>
                <b>18</b> image pairs
              </span>
              <span>
                <b>1,348</b> research maps
              </span>
            </div>
          )}
          {region === 'europe' && (
            <a className="fa-ems" href="?atlas=europe&case=ourense">
              + Ourense · 10 EMS maps by capture or delivery →
            </a>
          )}
          {region === 'effis' && <small>Through 11 Dec 2026 · detection changed in 2018</small>}
          {cellInfo && (
            <button className="fa-back" onClick={() => change(world ? 'cell' : 'bin', '')}>
              ← All cells · {cellInfo[0]}°, {cellInfo[1]}°
            </button>
          )}
          <input
            type="search"
            aria-label="Search records"
            placeholder={world ? 'Find a GlobFire ID this year' : 'Search a place, source, ID or tag'}
            value={search}
            onChange={(e) => change('q', e.target.value, true)}
          />
          <div className="fa-selects">
            {region !== 'spain' && (
              <select value={code} onChange={(e) => change('country', e.target.value)} aria-label="Country">
                <option value="">All countries</option>
                {countries.map((c) => (
                  <option key={c} value={c}>
                    {country(c)}
                  </option>
                ))}
              </select>
            )}
            <select
              value={registry?.info.year ?? year}
              onChange={(e) => change('year', e.target.value)}
              aria-label="Year"
            >
              {!world && <option value="">All years</option>}
              {years
                .slice()
                .reverse()
                .map(([y]) => (
                  <option key={y}>{y}</option>
                ))}
            </select>
            <select value={min} onChange={(e) => change('min', e.target.value)} aria-label="Minimum area">
              <option value="0">Any area</option>
              {[100, 500, 1000, 5000, 10000, 50000].map((a) => (
                <option value={a} key={a}>
                  ≥ {area(a)}
                </option>
              ))}
            </select>
            <select value={layer} onChange={(e) => change('with', e.target.value)} aria-label="Evidence">
              <option value="">All evidence</option>
              {options.map(([k, title]) => (
                <option key={k} value={k}>
                  {title}
                </option>
              ))}
            </select>
          </div>
        </section>
        <div className="fa-count">
          <strong aria-live="polite">{n(result.length)} records</strong>
          <select aria-label="Sort records" value={order} onChange={(e) => change('sort', e.target.value, true)}>
            {region === 'europe' && <option value="depth">Richest evidence</option>}
            <option value="date">Latest first</option>
            <option value="area">Largest first</option>
          </select>
          {result.length > 0 && result.length <= 15000 ? (
            <button
              title="Export filtered records as CSV"
              onClick={() => download(Array.from({ length: result.length }, (_, i) => result.at(i)))}
            >
              CSV <Icon name="download" size={12} />
            </button>
          ) : registry ? (
            <a href={registry.info.download} title="Original annual GeoPackage">
              GPKG ↓
            </a>
          ) : null}
        </div>
        <div className="fa-list" key={q.toString()}>
          {!result.length && <p className="fa-status">No matches. Try a wider search.</p>}
          {visible.map((r) => (
            <button
              className="fa-result"
              key={r.id}
              onMouseEnter={() => hovered(r.id)}
              onMouseLeave={() => hovered('')}
              onFocus={() => hovered(r.id)}
              onBlur={() => hovered('')}
              onClick={() => open(r)}
            >
              {r.profile && <img alt="" loading="lazy" src={'data:image/png;base64,' + r.profile.png} />}
              <span>
                <b>{r.name}</b>
                <small>
                  {region !== 'spain' && country(r.country) + ' · '}
                  {range(r)}
                </small>
                <small>
                  {r.source.split(' · ')[0]}
                  {r.report ? ' · Report ↗' : r.sequence ? ' · Progression' : r.features?.after ? ' · Sentinel-2' : ''}
                </small>
              </span>
              <span>
                <b>{area(r.ha)}</b>
                {r.profile && r.steps > 1 && <Spark trend={r.profile.trend} />}
                <small>{r.steps > 1 ? r.steps + ' maps' : r.steps ? 'Perimeter' : 'Point only'}</small>
              </span>
            </button>
          ))}
          {limit < result.length && (
            <button className="fa-more" onClick={() => show(limit + 50)}>
              Load more records ↓
            </button>
          )}
        </div>
      </aside>
    </main>
  )
}

function Spark({ trend }: { trend: [number, number][] }) {
  const end = trend[trend.length - 1][0] || 1,
    peak = Math.max(...trend.map((t) => t[1]))
  return (
    <svg width="64" height="16" aria-hidden="true">
      <polyline
        points={trend.map(([t, v]) => [(t * 62) / end + 1, 15 - (14 * v) / peak].join(',')).join(' ')}
        fill="none"
        stroke="#d76522"
        strokeWidth="1.6"
      />
    </svg>
  )
}
