import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import {
  chronicleCurve,
  defaults,
  identity,
  presets,
  resultLimit,
  scales,
  variables,
  weightOf,
  type Criteria,
  type Curve,
  type Pool,
  type RecordRow,
  type Results,
  type Stability,
  type Variable,
} from './engine'
import type { FullYearIndex } from './globfire'
import { markers, locate } from './map'
import { Distribution, MultivariableList, Pair, Scatter, Sync } from './charts'
import { Annual } from './annual'
import './style.css'

const MIN_GLOBFIRE_YEAR = 2002
const MAX_GLOBFIRE_YEAR = 2025
const WEIGHT_CYCLE = [1, 2, 3, 0.5]
const BYTES_PER_RECORD_EST = 11.82

function targetRow(
  entry: CaseToolsProps['entry'],
  steps: CaseToolsProps['steps'],
  analysis?: CaseToolsProps['analysis'],
  profile?: CaseToolsProps['profile'],
): RecordRow {
  const { id, start, end, country, name, source, lon, lat, year, ha } = entry
  const base: RecordRow = { id, start, end, country, name, source, lon, lat, year, ha: ha > 0 ? ha : null }
  const epoch = Date.parse(year ? start : steps[0]?.time)
  if (steps.length > 1 && Number.isFinite(epoch)) {
    base.curve = steps.map((s) => [(Date.parse(s.time) - epoch) / 3600000, s.ha])
  } else if (entry.chronicle && ha > 0) {
    const ch = chronicleCurve(entry.chronicle.d, ha)
    if (ch.curve.length) base.curve = ch.curve
    if (ch.dated != null) base.dated = ch.dated
  }
  const first = analysis?.steps?.[0]
  if (first) {
    if (first.meanSlopeDeg != null) base.slope = first.meanSlopeDeg
    if (first.meanElevationM != null) base.elevation = first.meanElevationM
    if (first.windKmh != null) base.wind = first.windKmh
    if (first.tempC != null) base.temp = first.tempC
    if (first.rhPct != null) base.rh = first.rhPct
    if (first.coverPct?.Trees != null) base.trees = first.coverPct.Trees
  }
  if (profile) {
    const cover = profile.cover
    if (cover && cover.length >= 3 && cover.slice(0, 3).every((v) => v != null && v >= 0 && v <= 100)) {
      const f = cover[0] + cover[1] + cover[2]
      if (f <= 100) base.forest = f
    }
    if (profile.naturaPct != null && profile.naturaPct >= 0 && profile.naturaPct <= 100) base.natura = profile.naturaPct
    if (profile.areaHa && profile.perimeterM) {
      base.compact = Math.round(((4 * Math.PI * profile.areaHa * 10000) / profile.perimeterM ** 2) * 1e5) / 1e5
    }
  }
  return base
}

const title = (r: RecordRow) => r.name || 'GlobFire #' + r.id

function initialPool({ collection, id }: CaseToolsProps['entry']): Pool {
  if (collection === 'effis' || id.startsWith('es-effis-')) return 'effis'
  if (collection === 'world') return 'world'
  if (collection === 'spain') return 'regional'
  return 'studies'
}

function defaultFullYear(entry: CaseToolsProps['entry']): number {
  const y = entry.year ?? Number(entry.start.slice(0, 4))
  if (!Number.isInteger(y)) return MAX_GLOBFIRE_YEAR
  return Math.max(MIN_GLOBFIRE_YEAR, Math.min(MAX_GLOBFIRE_YEAR, y))
}

interface FullMeta {
  years: FullYearIndex[]
  totalGlobFire: number
  cachedYears: number[]
}

interface FullProgress {
  currentYear: number | null
  doneYears: number
  totalYears: number
  cachedYears: number[]
}

export default function Compare(props: CaseToolsProps) {
  return <Panel key={props.entry.id + '-' + props.entry.year} {...props} />
}

function Panel({ engine, entry, steps, analysis, profile, seek, go, assetUrl, clockMs, locale }: CaseToolsProps) {
  const t = (es: string, en: string, pt: string) => ({ es, en, pt })[locale]
  const num = (x: number | null | undefined, digits = 2) =>
    x == null ? '—' : x.toLocaleString(locale, { maximumFractionDigits: digits })

  const [pool, setPool] = useState<Pool>(() => initialPool(entry))
  const [c, set] = useState<Criteria>(() => defaults(initialPool(entry)))
  // A new axis/metric refreshes the worker. Keep the reader's disclosure open
  // through that refresh and never label a previous scan with a new metric.
  const [barsOpen, setBarsOpen] = useState(false)
  const [scatterOpen, setScatterOpen] = useState(false)
  const [selected, pick] = useState('')
  const [results, update] = useState<Results>()
  const [sensitivity, saveCheck] = useState<Stability>()
  const [error, fail] = useState<string | false>(false)
  const [retry, reset] = useState(0)

  // Full GlobFire on-demand state
  const initYear = useMemo(() => defaultFullYear(entry), [entry])
  const [fullFrom, setFullFrom] = useState<number>(initYear)
  const [fullTo, setFullTo] = useState<number>(initYear)
  const [fullMeta, setFullMeta] = useState<FullMeta>()
  const [metaError, setMetaError] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [progress, setProgress] = useState<FullProgress>()
  const [fullStale, setFullStale] = useState(false)
  const [curvesBusy, setCurvesBusy] = useState(false)
  const [curvesError, setCurvesError] = useState<number[] | null>(null)

  const target = useMemo(() => targetRow(entry, steps, analysis, profile), [entry, steps, analysis, profile])
  const worker = useRef<Worker | undefined>(undefined)
  const token = useRef(0)
  const metaToken = useRef(0)
  const curvesToken = useRef(0)
  const hasFullScanned = useRef(false)
  const lastScannedYearsKey = useRef('')

  const atlasBase = useMemo(() => {
    const raw = new URL(assetUrl('atlas/'), document.baseURI).href
    return raw.endsWith('/') ? raw : raw + '/'
  }, [assetUrl])

  const poolUrl = useMemo(
    () =>
      pool === 'world-full'
        ? ''
        : new URL(assetUrl('atlas/v2/analogs/' + pool + '.json.gz'), document.baseURI).href,
    [assetUrl, pool],
  )

  // Persistent worker lifecycle per panel (preserves static pool & bounded GlobFire year caches)
  useEffect(() => {
    const job = new Worker(new URL('./compare.worker.ts', import.meta.url), { type: 'module' })
    worker.current = job
    job.onmessage = ({ data }) => {
      if (data.meta && data.id === metaToken.current) {
        setMetaError(false)
        setFullMeta(data.meta)
        return
      }
      if (data.metaError && data.id === metaToken.current) {
        setMetaError(true)
        return
      }
      if (data.curves && data.id === curvesToken.current) {
        setCurvesBusy(false)
        const failed: number[] = data.failedYears ?? []
        setCurvesError(failed.length ? failed : null)
        const map = data.curves as Record<string, { curve: Curve; dated: number | null }>
        update((prev) => {
          if (!prev) return prev
          const best = prev.best.map((h) => {
            const extra = map[identity(h.row)]
            if (!extra) return h
            return { ...h, row: { ...h.row, curve: extra.curve, dated: extra.dated } }
          })
          const coverage = prev.coverage
            ? {
                ...prev.coverage,
                bytesLoaded: prev.coverage.bytesLoaded + (data.bytesLoaded ?? 0),
                trajectoriesLoaded: Object.keys(map).length > 0 || !failed.length,
              }
            : prev.coverage
          return { ...prev, best, coverage }
        })
        return
      }
      if (data.id !== token.current) return
      if (data.error) {
        setScanning(false)
        fail(Array.isArray(data.failedYears) ? data.failedYears.join(', ') : 'load')
        return
      }
      if (data.progress) {
        setProgress(data.progress)
        if (Array.isArray(data.progress.cachedYears)) {
          setFullMeta((prev) => (prev ? { ...prev, cachedYears: data.progress.cachedYears } : prev))
        }
      }
      if (data.sensitivity) {
        saveCheck(data.sensitivity)
        return
      }
      if (data.results) {
        update(data.results)
      }
      if (data.done) {
        setScanning(false)
        setFullStale(false)
      }
    }
    job.onerror = () => {
      setScanning(false)
      setCurvesBusy(false)
      fail('worker')
    }
    return () => {
      job.terminate()
      worker.current = undefined
    }
  }, [retry])

  // Load tiny GlobFire index (~7 KB) when entering world-full; never fetches points/ automatically
  useEffect(() => {
    if (pool !== 'world-full') return
    setMetaError(false)
    const id = ++metaToken.current
    worker.current?.postMessage({ kind: 'full-meta', id, atlasBase })
  }, [pool, atlasBase, retry])

  const selectedFullYears = useMemo(() => {
    if (
      !Number.isInteger(fullFrom) ||
      !Number.isInteger(fullTo) ||
      fullFrom < MIN_GLOBFIRE_YEAR ||
      fullTo > MAX_GLOBFIRE_YEAR ||
      fullFrom > fullTo
    ) {
      return []
    }
    const list: number[] = []
    for (let y = fullTo; y >= fullFrom; y--) list.push(y)
    return list
  }, [fullFrom, fullTo])

  const rangeInvalid = selectedFullYears.length === 0

  const scopeInfo = useMemo(() => {
    const byYear = new Map(fullMeta?.years.map((y) => [y.year, y.count]) ?? [])
    const cached = new Set(fullMeta?.cachedYears ?? [])
    let records = 0
    let uncachedRecords = 0
    let cachedCount = 0
    for (const y of selectedFullYears) {
      const n = byYear.get(y) ?? 520000
      records += n
      if (cached.has(y)) cachedCount++
      else uncachedRecords += n
    }
    return {
      years: selectedFullYears.length,
      records,
      mb: (uncachedRecords * BYTES_PER_RECORD_EST) / 1e6,
      allCached: selectedFullYears.length > 0 && cachedCount === selectedFullYears.length,
      cachedCount,
    }
  }, [fullMeta, selectedFullYears])

  const startFullScan = useCallback(
    (years: number[], criteria: Criteria) => {
      if (!years.length) return
      fail(false)
      saveCheck(undefined)
      setCurvesError(null)
      setCurvesBusy(false)
      setFullStale(false)
      setScanning(true)
      hasFullScanned.current = true
      lastScannedYearsKey.current = years.join(',')
      const id = ++token.current
      const syncedCriteria: Criteria = {
        ...criteria,
        multiple: false,
        from: Math.min(...years),
        to: Math.max(...years),
      }
      setProgress({
        currentYear: years[0],
        doneYears: 0,
        totalYears: years.length,
        cachedYears: fullMeta?.cachedYears ?? [],
      })
      worker.current?.postMessage({
        kind: 'full-scan',
        id,
        atlasBase,
        years,
        target,
        criteria: syncedCriteria,
      })
    },
    [atlasBase, fullMeta?.cachedYears, target],
  )

  // Static pools run automatically; world-full NEVER downloads uncached years automatically
  useEffect(() => {
    if (pool === 'world-full') {
      if (!hasFullScanned.current || scanning) return
      const key = selectedFullYears.join(',')
      if (key && key === lastScannedYearsKey.current && scopeInfo.allCached) {
        startFullScan(selectedFullYears, c)
      } else {
        setFullStale(true)
      }
      return
    }
    hasFullScanned.current = false
    setScanning(false)
    setFullStale(false)
    setCurvesBusy(false)
    setCurvesError(null)
    fail(false)
    update(undefined)
    saveCheck(undefined)
    const id = ++token.current
    worker.current?.postMessage({ kind: 'pool', id, url: poolUrl, pool, target, criteria: c })
  }, [pool, poolUrl, target, c, retry]) // eslint-disable-line react-hooks/exhaustive-deps

  // Flag stale if user edits year range after a full scan
  useEffect(() => {
    if (pool !== 'world-full' || !hasFullScanned.current || scanning) return
    if (selectedFullYears.join(',') !== lastScannedYearsKey.current) setFullStale(true)
  }, [pool, selectedFullYears, scanning])

  const hit = results?.best.find((h) => identity(h.row) === selected) ?? results?.best[0]

  useLayoutEffect(() => {
    const m = engine.map
    const view = { center: m.getCenter(), zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing() }
    return () => {
      m.stop()
      m.jumpTo(view)
    }
  }, [engine])

  useEffect(() => {
    if (results && hit) {
      return markers(
        engine,
        results.query,
        results.best.map((h) => h.row),
        hit.row,
        pick,
      )
    }
  }, [engine, results, hit])

  const labels: Record<Variable, string> = {
    ha: t('Área', 'Area', 'Área') + ' (ha)',
    month: t('Mes', 'Month', 'Mês'),
    lat: t('Latitud', 'Latitude', 'Latitude') + ' (°)',
    span: t('Horas entre fechas', 'Hours between dates', 'Horas entre datas'),
    year: t('Año', 'Year', 'Ano'),
    wind: t('Viento', 'Wind', 'Vento') + ' (km/h)',
    temp: t('Temperatura', 'Temperature', 'Temperatura') + ' (°C)',
    rh: t('Humedad', 'Humidity', 'Humidade') + ' (%)',
    slope: t('Pendiente', 'Slope', 'Declive') + ' (°)',
    elevation: t('Elevación', 'Elevation', 'Elevação') + ' (m)',
    trees: t('Arbolado', 'Tree cover', 'Arvoredo') + ' (%)',
    forest: t('Bosque', 'Forest', 'Floresta') + ' (% · CORINE)',
    natura: 'Natura 2000 (%)',
    compact: t('Forma compacta', 'Compact shape', 'Forma compacta') + ' (1 = ' + t('círculo', 'circle', 'círculo') + ')',
  }

  const pools: Record<Pool, string> = {
    studies: t('Estudios detallados', 'Detailed studies', 'Estudos detalhados') + ' (PT-FireSprd, MedEU, GOFER)',
    regional: t('Archivos españoles', 'Spanish archives', 'Arquivos espanhóis') + ' (EGIF, Bombers)',
    effis: t('Europa', 'Europe', 'Europa') + ' (EFFIS)',
    world: t('Todo el mundo · muestra rápida', 'Worldwide · quick sample', 'Todo o mundo · amostra rápida') + ' (GlobFire)',
    'world-full': t('Todo el mundo · archivo completo', 'Worldwide · full archive', 'Todo o mundo · arquivo completo') + ' (GlobFire)',
  }

  const metrics = variables(pool)
  const poolPresets = presets(pool)
  const several = t('Solo con varios mapas', 'Only with several maps', 'Só com vários mapas')
  const filters = {
    country: t('Mismo país', 'Same country', 'Mesmo país'),
    before: t('Solo anteriores a este', 'Only earlier than this one', 'Só anteriores a este'),
    multiple: several,
    complete: t('Solo con todos los datos', 'Only with complete data', 'Só com todos os dados'),
  }
  const minHa = t('Superficie mín. (ha)', 'Smallest area (ha)', 'Superfície mín. (ha)')
  const maxHa = t('Superficie máx. (ha)', 'Largest area (ha)', 'Superfície máx. (ha)')
  const ranges: Partial<Record<'minHa' | 'maxHa' | 'from' | 'to', string>> =
    pool === 'world-full'
      ? { minHa, maxHa }
      : {
          minHa,
          maxHa,
          from: t('Desde año', 'First year', 'Ano inicial'),
          to: t('Hasta año', 'Last year', 'Ano final'),
        }

  const switchPool = (next: Pool) => {
    if (scanning) {
      worker.current?.postMessage({ kind: 'cancel', id: token.current })
      setScanning(false)
    }
    hasFullScanned.current = false
    lastScannedYearsKey.current = ''
    setFullStale(false)
    setCurvesBusy(false)
    setCurvesError(null)
    update(undefined)
    saveCheck(undefined)
    fail(false)
    setBarsOpen(false)
    setScatterOpen(false)
    setPool(next)
    set(defaults(next))
    pick('')
  }

  const cancelScan = () => {
    worker.current?.postMessage({ kind: 'cancel', id: token.current })
  }

  const loadTrajectories = () => {
    if (!results?.best.length) return
    const targets = results.best
      .filter((h) => h.row.year != null && h.row.regIndex != null && (h.row.ha ?? 0) > 0)
      .map((h) => ({
        key: identity(h.row),
        year: h.row.year!,
        regIndex: h.row.regIndex!,
        ha: h.row.ha!,
      }))
    if (!targets.length) return
    setCurvesBusy(true)
    setCurvesError(null)
    const id = ++curvesToken.current
    worker.current?.postMessage({ kind: 'full-curves', id, atlasBase, targets })
  }

  const trajYears = useMemo(() => {
    if (pool !== 'world-full' || !results?.best.length) return []
    return [...new Set(results.best.map((h) => h.row.year).filter((y): y is number => y != null))].sort((a, b) => b - a)
  }, [pool, results])

  const cycleWeight = (k: Variable) => {
    const cur = weightOf(c, k)
    const idx = WEIGHT_CYCLE.indexOf(cur)
    const next = WEIGHT_CYCLE[(idx + 1) % WEIGHT_CYCLE.length]
    set({ ...c, weights: { ...c.weights, [k]: next } })
  }

  const audit = () => {
    if (!results) return
    const data = {
      sensitivity,
      schema: 'fireline/2',
      pool,
      criteria: c,
      scales,
      weights: results.weights,
      coverage: results.coverage,
      query: results.query,
      keys: results.keys,
      eligible: results.eligible,
      excludedMissing: results.missing,
      matches: results.best,
      stats: results.stats,
      scatter: results.scatter,
    }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    link.download = 'analogs-' + entry.id + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }

  const hasCoords = Number.isFinite(target.lat) && Number.isFinite(target.lon)
  const hasMonth = target.start.length >= 10 && Number(target.start.slice(5, 7)) > 0
  const activeLimit = resultLimit(c)
  const rangeOrderBad = pool !== 'world-full' && c.from != null && c.to != null && c.from > c.to
  const areaOrderBad = c.minHa != null && c.maxHa != null && c.minHa > c.maxHa

  return (
    <section className="an-v2" lang={locale} aria-label={t('Incendios similares', 'Similar fires', 'Incêndios semelhantes')}>
      <p>
        {t(
          '¿Qué otros incendios se parecen a este? Elige un archivo y compara los resultados. En los filtros puedes dar más importancia al tamaño, la época o el lugar.',
          'Which fires are like this one? Choose an archive and compare the results. Use filters to give more weight to size, season or location.',
          'Que outros incêndios se parecem com este? Escolha um arquivo e compare os resultados. Nos filtros pode dar mais importância à dimensão, à época ou ao local.',
        )}
      </p>
      <label>
        {t('Buscar entre', 'Search in', 'Procurar em')}
        <select value={pool} onChange={(e) => switchPool(e.target.value as Pool)}>
          {(Object.keys(pools) as Pool[]).map((p) => (
            <option value={p} key={p}>
              {pools[p]}
            </option>
          ))}
        </select>
      </label>
      <p>
        {pool === 'world-full'
          ? t(
              'Los 12.567.011 registros de GlobFire (2002–2025), que se descargan por años cuando lo pidas. Compara por área, mes, latitud, horas entre fechas y año.',
              'All 12,567,011 GlobFire records (2002–2025), downloaded by year on request. Compares area, month, latitude, hours between dates and year.',
              'Os 12.567.011 registos do GlobFire (2002–2025), descarregados por anos a pedido. Compara por área, mês, latitude, horas entre datas e ano.',
            )
          : pool === 'world'
            ? t(
                'Muestra al azar de ≈1 de cada 256 registros de GlobFire por año (49.102, 2002–2025). Rápida, con el crecimiento diario según MODIS.',
                'Random sample of ≈1 in 256 GlobFire records per year (49,102, 2002–2025). Fast, with daily growth from MODIS.',
                'Amostra ao acaso de ≈1 em cada 256 registos do GlobFire por ano (49.102, 2002–2025). Rápida, com o crescimento diário segundo o MODIS.',
              )
            : pool === 'studies'
              ? t(
                  'Añaden relieve, arbolado y meteorología del primer mapa cuando existen.',
                  'They add terrain, tree cover and weather at the first map where available.',
                  'Acrescentam relevo, arvoredo e meteorologia do primeiro mapa quando disponíveis.',
                )
              : pool === 'effis'
                ? t(
                    'Áreas quemadas cartografiadas por EFFIS y fechas de sus mapas. «Bosque» suma los tres tipos de bosque de CORINE. Puede incluir quemas prescritas.',
                    'Burned areas mapped by EFFIS and their mapping dates. “Forest” adds the three CORINE forest classes. May include prescribed burns.',
                    'Áreas ardidas cartografadas pelo EFFIS e datas dos mapas. «Floresta» soma as três classes florestais do CORINE. Pode incluir queimas prescritas.',
                  )
                : t(
                    'EGIF sitúa cada incendio con un punto aproximado. Bombers solo indica el año, sin mes.',
                    'EGIF places each fire with an approximate point. Bombers gives only the year, not the month.',
                    'O EGIF situa cada incêndio com um ponto aproximado. O Bombers só indica o ano, sem mês.',
                  )}
      </p>

      {pool === 'world-full' && (
        <div className="an-box" aria-label={t('Años que buscar en GlobFire', 'Years to search in GlobFire', 'Anos a pesquisar no GlobFire')}>
          <div className="an-pills" role="group" aria-label={t('Años', 'Years', 'Anos')}>
            <button
              type="button"
              disabled={scanning}
              aria-pressed={fullFrom === initYear && fullTo === initYear}
              onClick={() => {
                setFullFrom(initYear)
                setFullTo(initYear)
              }}
            >
              {t(`Año ${initYear}`, `Year ${initYear}`, `Ano ${initYear}`)}
            </button>
            <button
              type="button"
              disabled={scanning}
              aria-pressed={fullFrom === 2023 && fullTo === 2025}
              onClick={() => {
                setFullFrom(2023)
                setFullTo(2025)
              }}
            >
              {t('3 años', '3 years', '3 anos')}
            </button>
            <button
              type="button"
              disabled={scanning}
              aria-pressed={fullFrom === 2021 && fullTo === 2025}
              onClick={() => {
                setFullFrom(2021)
                setFullTo(2025)
              }}
            >
              {t('5 años', '5 years', '5 anos')}
            </button>
            <button
              type="button"
              disabled={scanning}
              aria-pressed={fullFrom === MIN_GLOBFIRE_YEAR && fullTo === MAX_GLOBFIRE_YEAR}
              onClick={() => {
                setFullFrom(MIN_GLOBFIRE_YEAR)
                setFullTo(MAX_GLOBFIRE_YEAR)
              }}
            >
              2002–2025 ({t('todo', 'all', 'tudo')})
            </button>
          </div>
          <div className="an-grid">
            <label>
              {t('Desde año', 'From year', 'Ano inicial')}
              <input
                type="number"
                min={MIN_GLOBFIRE_YEAR}
                max={MAX_GLOBFIRE_YEAR}
                step={1}
                disabled={scanning}
                value={fullFrom}
                onChange={(e) => setFullFrom(Number(e.target.value))}
              />
            </label>
            <label>
              {t('Hasta año', 'To year', 'Ano final')}
              <input
                type="number"
                min={MIN_GLOBFIRE_YEAR}
                max={MAX_GLOBFIRE_YEAR}
                step={1}
                disabled={scanning}
                value={fullTo}
                onChange={(e) => setFullTo(Number(e.target.value))}
              />
            </label>
          </div>
          {metaError && (
            <div role="alert">
              {t('No se pudo cargar el recuento por años.', 'The yearly counts could not be loaded.', 'Não foi possível carregar a contagem por anos.')}{' '}
              <button
                type="button"
                onClick={() => {
                  setMetaError(false)
                  const id = ++metaToken.current
                  worker.current?.postMessage({ kind: 'full-meta', id, atlasBase })
                }}
              >
                {t('Reintentar', 'Retry', 'Tentar de novo')}
              </button>
            </div>
          )}
          {rangeInvalid ? (
            <div role="alert">
              {t(
                'El rango debe estar entre 2002 y 2025 con año inicial ≤ final.',
                'Year range must be within 2002–2025 with start ≤ end.',
                'O intervalo deve estar entre 2002 e 2025 com ano inicial ≤ final.',
              )}
            </div>
          ) : (
            <p>
              {scopeInfo.years} {scopeInfo.years === 1 ? t('año', 'year', 'ano') : t('años', 'years', 'anos')} ·{' '}
              <b>{num(scopeInfo.records, 0)}</b> {t('registros', 'records', 'registos')} ·{' '}
              {scopeInfo.allCached
                ? t('ya descargados', 'already downloaded', 'já descarregados')
                : t('descarga de unos', 'about', 'descarga de cerca de') +
                  ` ${num(Math.max(0.1, scopeInfo.mb), 1)} MB` +
                  t('', ' to download', '')}
            </p>
          )}
          <div className="an-edge">
            {scanning ? (
              <button type="button" onClick={cancelScan}>
                {t('Cancelar búsqueda', 'Cancel search', 'Cancelar pesquisa')}
              </button>
            ) : (
              <button
                type="button"
                className="an-primary"
                disabled={rangeInvalid || areaOrderBad}
                onClick={() => startFullScan(selectedFullYears, c)}
              >
                {fullStale
                  ? t('Actualizar búsqueda', 'Update search', 'Atualizar pesquisa')
                  : t('Buscar en GlobFire', 'Search GlobFire', 'Pesquisar no GlobFire')}
              </button>
            )}
            {fullStale && !scanning && (
              <span>{t('Has cambiado la búsqueda', 'The search has changed', 'A pesquisa foi alterada')}</span>
            )}
          </div>
          {scanning && progress && (
            <>
              <div className="an-prog" role="progressbar" aria-valuenow={progress.doneYears} aria-valuemax={progress.totalYears}>
                <i style={{ width: `${(100 * progress.doneYears) / Math.max(1, progress.totalYears)}%` }} />
              </div>
              <p aria-live="polite">
                {progress.currentYear != null
                  ? t(
                      `Leyendo ${progress.currentYear} · ${progress.doneYears}/${progress.totalYears} años`,
                      `Reading ${progress.currentYear} · ${progress.doneYears}/${progress.totalYears} years`,
                      `A ler ${progress.currentYear} · ${progress.doneYears}/${progress.totalYears} anos`,
                    )
                  : t('Terminando…', 'Finishing…', 'A terminar…')}
                {results?.coverage
                  ? ` · ${num(results.coverage.scannedRecords, 0)} ${t('registros', 'records', 'registos')}`
                  : ''}
              </p>
            </>
          )}
        </div>
      )}

      <details>
        <summary>
          {t('Filtros y datos que se comparan', 'Filters and figures compared', 'Filtros e dados comparados')} · {c.chosen.length}
        </summary>
        {poolPresets.length > 1 && (
          <>
            <b>{t('Comparar sobre todo por', 'Compare mainly by', 'Comparar sobretudo por')}</b>
            <div className="an-pills">
              {poolPresets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => set({ ...c, chosen: p.chosen, weights: p.weights })}
                >
                  {p.label[locale]}
                </button>
              ))}
            </div>
          </>
        )}
        <div className="an-grid">
          {(Object.keys(ranges) as (keyof typeof ranges)[]).map((k) => (
            <label key={k}>
              {ranges[k]}
              <input
                type="number"
                min="0"
                step="any"
                value={c[k] ?? ''}
                onChange={(e) => set({ ...c, [k]: e.target.value === '' ? null : +e.target.value })}
              />
            </label>
          ))}
        </div>
        {(areaOrderBad || rangeOrderBad) && (
          <div role="alert">
            {t(
              'El mínimo es mayor que el máximo: no habrá resultados.',
              'The minimum is above the maximum: nothing can match.',
              'O mínimo é superior ao máximo: não haverá resultados.',
            )}
          </div>
        )}
        <div className="an-grid">
          {(Object.keys(filters) as (keyof typeof filters)[])
            .filter((k) => k !== 'multiple' || pool === 'world' || pool === 'studies')
            .map((k) => (
              <label key={k}>
                <input type="checkbox" checked={c[k]} onChange={() => set({ ...c, [k]: !c[k] })} />
                {filters[k]}
              </label>
            ))}
        </div>
        {pool === 'world-full' && (
          <p>
            {t(
              `«${several}» no se puede aplicar aquí: necesitaría los archivos diarios (FLC1, 153 MB). Usa la muestra rápida o carga el crecimiento diario de los resultados.`,
              `“${several}” cannot be applied here: it would need the daily files (FLC1, 153 MB). Use the quick sample or load daily growth for the results.`,
              `«${several}» não pode ser aplicado aqui: precisaria dos ficheiros diários (FLC1, 153 MB). Use a amostra rápida ou carregue o crescimento diário dos resultados.`,
            )}
          </p>
        )}
        {hasMonth && (
          <>
            <b>{t('Época del año', 'Time of year', 'Época do ano')}</b>
            <div className="an-pills">
              {[null, 1, 2, 3].map((w) => (
                <button
                  key={String(w)}
                  type="button"
                  aria-pressed={(c.monthWindow ?? null) === w}
                  onClick={() => set({ ...c, monthWindow: w })}
                >
                  {w == null
                    ? t('Cualquiera', 'Any', 'Qualquer')
                    : `±${w} ${w > 1 ? t('meses', 'months', 'meses') : t('mes', 'month', 'mês')}`}
                </button>
              ))}
            </div>
          </>
        )}
        {hasCoords && (
          <>
            <b>{t('Distancia máxima a este incendio', 'Farthest distance from this fire', 'Distância máxima a este incêndio')}</b>
            <div className="an-pills">
              {[null, 250, 500, 1000, 2500].map((r) => (
                <button
                  key={String(r)}
                  type="button"
                  aria-pressed={(c.maxKm ?? null) === r}
                  onClick={() => set({ ...c, maxKm: r })}
                >
                  {r == null ? t('Sin límite', 'No limit', 'Sem limite') : `≤${num(r, 0)} km`}
                </button>
              ))}
            </div>
          </>
        )}
        <b>{t('Cuántos resultados mostrar', 'How many results to show', 'Quantos resultados mostrar')}</b>
        <div className="an-pills">
          {[10, 20, 50].map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={activeLimit === k}
              onClick={() => set({ ...c, limit: k })}
            >
              {k}
            </button>
          ))}
        </div>
        <b>{t('Qué datos se comparan y cuánto cuenta cada uno', 'Which figures are compared and how much each counts', 'Que dados se comparam e quanto conta cada um')}</b>
        <div className="an-grid">
          {metrics.map((k) => {
            const on = c.chosen.includes(k)
            const w = weightOf(c, k)
            return (
              <div key={k} className="an-var-row">
                <label>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() =>
                      set({
                        ...c,
                        chosen: on ? c.chosen.filter((x) => x !== k) : [...c.chosen, k],
                      })
                    }
                  />
                  {labels[k]} {results && results.ref[k] == null ? '—' : ''}
                </label>
                {on && (
                  <button
                    type="button"
                    className="an-wt"
                    title={t('Cambiar peso (1×, 2×, 3×, 0,5×)', 'Cycle weight (1×, 2×, 3×, 0.5×)', 'Alterar peso (1×, 2×, 3×, 0,5×)')}
                    aria-label={`${labels[k]} ${w}×`}
                    onClick={() => cycleWeight(k)}
                  >
                    {w}×
                  </button>
                )}
              </div>
            )
          })}
        </div>
        <button type="button" onClick={() => set(defaults(pool))}>
          {t('Restablecer', 'Reset', 'Repor')}
        </button>
      </details>

      {error ? (
        <div role="alert">
          {t('Catálogo no disponible', 'Catalogue unavailable', 'Catálogo indisponível')}
          {error !== 'load' && error !== 'worker' ? ` (${error})` : ''}{' '}
          <button
            type="button"
            onClick={() => {
              fail(false)
              if (pool === 'world-full') startFullScan(selectedFullYears, c)
              else reset((i) => i + 1)
            }}
          >
            {t('Reintentar', 'Retry', 'Tentar de novo')}
          </button>
        </div>
      ) : !results ? (
        pool === 'world-full' ? (
          !scanning && (
            <p role="status">
              {t(
                'Elige arriba un año o un rango y pulsa «Buscar en GlobFire». No se descarga nada hasta entonces.',
                'Choose a year or range above and select “Search GlobFire”. Nothing downloads until then.',
                'Escolha acima um ano ou intervalo e selecione «Pesquisar no GlobFire». Nada é descarregado até lá.',
              )}
            </p>
          )
        ) : (
          <p role="status">{t('Buscando…', 'Searching…', 'A procurar…')}</p>
        )
      ) : (
        <>
          {results.coverage && (
            <div className="an-cov">
              {t('Cobertura', 'Coverage', 'Cobertura')}: {results.coverage.scannedYears.length}/
              {results.coverage.requestedYears.length} {t('años', 'years', 'anos')} ·{' '}
              {num(results.coverage.scannedRecords, 0)} / {num(results.coverage.totalGlobFire, 0)}{' '}
              {t('registros', 'records', 'registos')} (
              {num((100 * results.coverage.scannedRecords) / Math.max(1, results.coverage.totalGlobFire), 1)} %) ·{' '}
              {num(results.coverage.bytesLoaded / 1e6, 1)} MB
              {results.coverage.cancelled && (
                <>
                  <br />
                  {t(
                    'Búsqueda detenida: resultados parciales sobre los años ya leídos.',
                    'Search stopped: partial results over already scanned years.',
                    'Pesquisa interrompida: resultados parciais sobre os anos lidos.',
                  )}
                </>
              )}
            </div>
          )}
          {results.coverage && results.coverage.failedYears.length > 0 && (
            <div role="alert">
              {t(
                `No se pudieron leer algunos años: ${results.coverage.failedYears.join(', ')}. Los resultados excluyen esos años.`,
                `Some years could not be read: ${results.coverage.failedYears.join(', ')}. Results exclude those years.`,
                `Não foi possível ler alguns anos: ${results.coverage.failedYears.join(', ')}. Resultados excluem esses anos.`,
              )}
            </div>
          )}
          <p role="status">
            {num(results.eligible, 0)} / {num(results.total, 0)}{' '}
            {t('candidatos pasan los filtros', 'candidates pass the filters', 'candidatos passam os filtros')} ·{' '}
            {num(results.missing, 0)}{' '}
            {t('descartados por falta de datos', 'left out for missing data', 'excluídos por falta de dados')}
          </p>
          {!hit ? (
            <p>
              {t(
                'Sin resultados. Marca datos que este incendio tenga o amplía los filtros.',
                'No matches. Tick figures this fire has, or widen the filters.',
                'Sem resultados. Marque dados que este incêndio tenha ou amplie os filtros.',
              )}
            </p>
          ) : (
            <>
              <div className="an-edge">
                <b>
                  {t('Los más parecidos', 'Closest matches', 'Os mais parecidos')} · {results.best.length}
                </b>
                <button
                  type="button"
                  onClick={() =>
                    locate(
                      engine,
                      results.query,
                      results.best.map((x) => x.row),
                    )
                  }
                >
                  {t('Ver en mapa', 'Map all', 'Ver no mapa')}
                </button>
              </div>
              <p>
                {t(
                  'Elige otro incendio en la lista o pulsa un punto del mapa. Cuanto menor sea «d», más se parecen en los datos elegidos.',
                  'Choose a fire in the list or a point on the map. Smaller “d” means a closer match on the chosen measures.',
                  'Escolha um incêndio na lista ou um ponto no mapa. Quanto menor o «d», mais se parecem nos dados escolhidos.',
                )}
              </p>
              <select
                aria-label={t('Elegir incendio parecido', 'Choose match', 'Escolher incêndio parecido')}
                title={title(hit.row)}
                value={identity(hit.row)}
                onChange={(e) => pick(e.target.value)}
              >
                {results.best.map((h, i) => (
                  <option key={identity(h.row)} value={identity(h.row)}>
                    {i + 1} · {title(h.row)} · {h.row.country} · {h.row.start.slice(0, 4)} · d {num(h.distance, 3)}
                  </option>
                ))}
              </select>
              <Pair {...{results, hit, labels, t, num}} />
              <p>
                <b>{[hit.row.start.slice(0,10), hit.row.ha != null ? num(hit.row.ha) + ' ha' : null].filter(Boolean).join(' · ')}</b>
                {hit.km != null ? ` · ${t('a', '', 'a')} ${num(hit.km, 0)} km${t('', ' away', '')}` : ''} · {hit.sources.join(', ')} ·{' '}
                {identity(hit.row)}
              </p>
              {hit.row.dated != null && (
                <p>
                  {t('Superficie con fecha conocida', 'Area with a known date', 'Área com data conhecida')} · {num(100 * hit.row.dated)} %
                </p>
              )}
              <div className="an-edge">
                <button type="button" onClick={() => locate(engine, hit.row, [])}>
                  {t('Localizar', 'Locate', 'Localizar')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    go({
                      case: hit.id,
                      gy: hit.row.year?.toString(),
                      step: undefined,
                      time: undefined,
                      clock: undefined,
                      against: undefined,
                      pick: undefined,
                    })
                  }
                >
                  {t('Abrir ficha', 'Open case', 'Abrir ficha')} ↗
                </button>
                <button
                  type="button"
                  disabled={scanning || fullStale}
                  onClick={audit}
                >
                  ↓ JSON
                </button>
              </div>
              <MultivariableList results={results} hit={hit} labels={labels} onPick={pick} {...{ t, num }} />
              <details>
                <summary>
                  {t('Cómo se parecen', 'Why this match', 'Semelhança')} · d {num(hit.distance, 4)} · {hit.shared}/
                  {results.keys.length}
                </summary>
                <p>{t(
                  'La distancia d es la media ponderada de las diferencias. Cada una va de 0 (igual) a 1 (diferencia máxima de la escala). Un dato ausente en el resultado suma 1 antes de aplicar su peso.',
                  'Distance d is the weighted average of differences. Each ranges from 0 (same) to 1 (maximum on the scale). A missing value in a match counts as 1 before weighting.',
                  'A distância d é a média ponderada das diferenças. Cada uma vai de 0 (igual) a 1 (máximo da escala). Um dado em falta no resultado conta como 1 antes de aplicar o peso.',
                )}</p>
                <table>
                  <thead>
                    <tr>
                      <th></th>
                      <th>{t('Este', 'This fire', 'Este')}</th>
                      <th>{t('El otro', 'The other', 'O outro')}</th>
                      <th>{t('Dif. 0–1', 'Diff. 0–1', 'Dif. 0–1')}</th>
                      <th>{t('Escala · peso', 'Scale · weight', 'Escala · peso')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.keys.map((k) => {
                      const w = results.weights[k] ?? 1
                      return (
                        <tr key={k}>
                          <th scope="row">{labels[k]}</th>
                          <td>{num(results.ref[k])}</td>
                          <td>{num(hit.features[k])}</td>
                          <td>{num(hit.parts[k], 3)}</td>
                          <td>
                            {scales[k]}
                            {w !== 1 ? ` · ${w}×` : ''}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                <p>
                  {t(
                    '«d» es la media ponderada de las diferencias, cada una dividida por su escala y con tope 1. Mes circular, log₁₀ de ha y de 1 + horas. No cuentan los datos que faltan en este incendio; los que faltan en el otro valen 1. Deben compartir al menos la mitad.',
                    '“d” is the weighted mean of the differences, each divided by its scale and capped at 1. Circular month, log₁₀ of ha and 1 + hours. Figures this fire lacks do not count; those the other lacks cost 1. They must share at least half.',
                    '«d» é a média ponderada das diferenças, cada uma dividida pela sua escala e até 1. Mês circular, log₁₀ de ha e de 1 + horas. Não contam os dados em falta neste incêndio; os em falta no outro valem 1. Devem partilhar pelo menos metade.',
                  )}
                </p>
                {results.keys.length > 1 &&
                  (!sensitivity ? (
                    <button
                      type="button"
                      disabled={scanning || fullStale}
                      onClick={() => {
                        saveCheck([])
                        if (pool === 'world-full') {
                          worker.current?.postMessage({ kind: 'full-sensitivity', id: token.current })
                        } else {
                          worker.current?.postMessage({
                            kind: 'pool',
                            id: token.current,
                            url: poolUrl,
                            pool,
                            target,
                            criteria: c,
                            check: true,
                          })
                        }
                      }}
                    >
                      {t('Probar sin cada variable', 'Test dropping each variable', 'Testar sem cada variável')}
                    </button>
                  ) : !sensitivity.length ? (
                    <p role="status">…</p>
                  ) : (
                    <>
                      <p>
                        {t(
                          'Resultados que siguen en la lista al quitar un dato y repetir la búsqueda.',
                          'Results that stay on the list when one figure is dropped and the search rerun.',
                          'Resultados que se mantêm na lista ao retirar um dado e repetir a pesquisa.',
                        )}
                      </p>
                      {sensitivity.map((s) => (
                        <div key={s.key} className="an-edge">
                          {labels[s.key]}
                          <b>
                            {s.retained}/{results.best.length}
                          </b>
                        </div>
                      ))}
                    </>
                  ))}
              </details>
              {pool === 'world-full' && !results.coverage?.trajectoriesLoaded && !scanning && trajYears.length > 0 && (
                <div className="an-edge">
                  <button type="button" disabled={curvesBusy} onClick={loadTrajectories}>
                    {curvesBusy
                      ? t('Cargando trayectorias MODIS…', 'Loading MODIS trajectories…', 'A carregar trajetórias MODIS…')
                      : t(
                          `Cargar trayectorias MODIS (${trajYears.length} ${trajYears.length === 1 ? 'año' : 'años'} · ~${trajYears.length * 6} MB)`,
                          `Load MODIS trajectories (${trajYears.length} ${trajYears.length === 1 ? 'yr' : 'yrs'} · ~${trajYears.length * 6} MB)`,
                          `Carregar trajetórias MODIS (${trajYears.length} ${trajYears.length === 1 ? 'ano' : 'anos'} · ~${trajYears.length * 6} MB)`,
                        )}
                  </button>
                </div>
              )}
              {curvesError && (
                <div role="alert">
                  {t(
                    `No se pudo cargar el crecimiento diario (FLC1) de: ${curvesError.join(', ')}.`,
                    `Daily growth (FLC1) could not be loaded for: ${curvesError.join(', ')}.`,
                    `Não foi possível carregar o crescimento diário (FLC1) de: ${curvesError.join(', ')}.`,
                  )}{' '}
                  <button type="button" onClick={loadTrajectories}>
                    {t('Reintentar', 'Retry', 'Tentar de novo')}
                  </button>
                </div>
              )}
              <Sync key={pool + identity(hit.row)} {...{ results, hit, steps, clockMs, seek, t, num }} />
            </>
          )}
          <Scatter
            results={results}
            hit={hit}
            metrics={metrics}
            open={scatterOpen} setOpen={setScatterOpen}
            labels={labels}
            onAxes={(xMetric, yMetric) => set({ ...c, xMetric, yMetric })}
            onPick={pick}
            {...{ t, num }}
          />
          <details open={barsOpen} onToggle={e => setBarsOpen(e.currentTarget.open)}>
          <summary>{t('Cómo se reparte', 'How it is distributed', 'Como se distribui')} · {labels[c.metric]}</summary>
          <label>
            {t('Dato de las barras', 'Measure to plot', 'Dado das barras')}
            <select value={c.metric} onChange={(e) => set({ ...c, metric: e.target.value as Variable })}>
              {metrics.map((k) => (
                <option key={k} value={k}>
                  {labels[k]}
                </option>
              ))}
            </select>
          </label>
          {pool === 'world-full' && fullStale
            ? <p>{t('Actualiza la búsqueda para ver estas barras.', 'Update the search to see these bars.', 'Atualize a pesquisa para ver estas barras.')}</p>
            : <Distribution stats={results.stats} {...{ t, num }} />}
          <p>
            {t(
              'P50 es la mediana (la mitad queda por debajo); entre P25 y P75 está la mitad central. Describen estos registros: no son una predicción.',
              'P50 is the median (half fall below); the middle half lies between P25 and P75. They describe these records, not a prediction.',
              'P50 é a mediana (metade fica abaixo); entre P25 e P75 está a metade central. Descrevem estes registos: não são uma previsão.',
            )}
          </p>
          </details>
        </>
      )}
      {(pool === 'world' || pool === 'world-full') && (
        <Annual
          url={assetUrl('atlas/v2/analogs/index.json')}
          onOpenFull={pool === 'world' ? () => switchPool('world-full') : undefined}
          {...{ t, num }}
        />
      )}
      <p>
        {t(
          'Comparación retrospectiva con áreas finales. Fechas, cobertura y sensores varían por fuente. El intervalo entre fechas no mide duración real. Puede haber varios registros del mismo incendio.',
          'Retrospective comparison using final areas. Dates, coverage and sensors vary by source. Date spans do not measure fire duration. A fire can have several records.',
          'Comparação retrospetiva com áreas finais. Datas, cobertura e sensores variam por fonte. O intervalo não mede a duração real. Pode haver vários registos do mesmo incêndio.',
        )}
      </p>
    </section>
  )
}
