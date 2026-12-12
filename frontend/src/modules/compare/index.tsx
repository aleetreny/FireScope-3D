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
import { Distribution, MultivariableList, Scatter, Sync } from './charts'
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
    span: t('Intervalo', 'Span', 'Intervalo') + ' (h)',
    year: t('Año', 'Year', 'Ano'),
    wind: t('Viento', 'Wind', 'Vento') + ' (km/h)',
    temp: 'T (°C)',
    rh: t('Humedad', 'Humidity', 'Humidade') + ' (%)',
    slope: t('Pendiente', 'Slope', 'Declive') + ' (°)',
    elevation: t('Elevación', 'Elevation', 'Elevação') + ' (m)',
    trees: t('Árboles', 'Trees', 'Árvores') + ' (%)',
    forest: 'CORINE (%)',
    natura: 'Natura 2000 (%)',
    compact: t('Compacidad', 'Compactness', 'Compacidade'),
  }

  const pools: Record<Pool, string> = {
    studies: t('Estudios y GOFER', 'Studies and GOFER', 'Estudos e GOFER'),
    regional: 'EGIF · Bombers',
    effis: 'EFFIS',
    world: t('GlobFire · muestra (49k)', 'GlobFire · sample (49k)', 'GlobFire · amostra (49k)'),
    'world-full': t('GlobFire · completo (12,57 M)', 'GlobFire · full (12.57M)', 'GlobFire · completo (12,57 M)'),
  }

  const metrics = variables(pool)
  const poolPresets = presets(pool)
  const filters = {
    country: t('Mismo país', 'Same country', 'Mesmo país'),
    before: t('Anteriores al inicio', 'Ended before start', 'Anteriores ao início'),
    multiple: t('Varios mapas', 'Multiple maps', 'Vários mapas'),
    complete: t('Sin ausentes', 'Complete data', 'Dados completos'),
  }
  const ranges: Partial<Record<'minHa' | 'maxHa' | 'from' | 'to', string>> =
    pool === 'world-full'
      ? { minHa: 'Min ha', maxHa: 'Max ha' }
      : {
          minHa: 'Min ha',
          maxHa: 'Max ha',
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
    <section className="an-v2" lang={locale} aria-label={t('Análogos', 'Similar records', 'Análogos')}>
      <label>
        {t('Comparar con', 'Compare with', 'Comparar com')}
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
              'Registro GlobFire completo (2002–2025, 12.567.011 eventos) bajo demanda por año o rango desde los binarios anuales. Solo usa variables presentes en el registro puntual (área, mes, latitud, intervalo y año).',
              'Full GlobFire register (2002–2025, 12,567,011 events) on demand by year or range from annual binaries. Uses only variables available in the point register (area, month, latitude, span and year).',
              'Registo GlobFire completo (2002–2025, 12.567.011 eventos) a pedido por ano ou intervalo a partir dos binários anuais. Usa apenas variáveis do registo pontual (área, mês, latitude, intervalo e ano).',
            )
          : pool === 'world'
            ? t(
                'Muestra aleatoria anual ≈1/256 de GlobFire (49.102 eventos), 2002–2025. Rápida e incluye trayectorias MODIS diarias precalculadas.',
                'Annual random sample ≈1/256 of GlobFire (49,102 events), 2002–2025. Fast and includes precomputed daily MODIS trajectories.',
                'Amostra anual aleatória ≈1/256 do GlobFire (49.102 eventos), 2002–2025. Rápida e inclui trajetórias MODIS diárias pré-calculadas.',
              )
            : pool === 'studies'
              ? t(
                  'PT-FireSprd, MedEU y GOFER. Relieve, arbolado y meteorología del primer mapa cuando existen.',
                  'PT-FireSprd, MedEU and GOFER. Terrain, tree cover and weather at first map where available.',
                  'PT-FireSprd, MedEU e GOFER. Relevo, arvoredo e meteorologia do primeiro mapa quando disponíveis.',
                )
              : pool === 'effis'
                ? t(
                    'Huella EFFIS y fechas cartográficas. CORINE agrupa los tres tipos de bosque. Puede incluir quemas prescritas.',
                    'EFFIS footprint and mapping dates. CORINE sums three forest classes. May include prescribed burns.',
                    'Área EFFIS e datas cartográficas. CORINE soma três classes florestais. Pode incluir queimas prescritas.',
                  )
                : t(
                    'EGIF con puntos aproximados y Bombers con año sin mes.',
                    'Approximate EGIF points and year-only Bombers records.',
                    'Pontos aproximados EGIF e Bombers apenas com ano.',
                  )}
      </p>

      {pool === 'world-full' && (
        <div className="an-box" aria-label={t('Alcance GlobFire completo', 'Full GlobFire scope', 'Alcance GlobFire completo')}>
          <div className="an-pills" role="group" aria-label={t('Rango rápido', 'Quick range', 'Intervalo rápido')}>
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
              2002–2025 (12,57 M)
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
              {t('Índice anual no disponible.', 'Annual index unavailable.', 'Índice anual indisponível.')}{' '}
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
                ? t('en caché local', 'in local cache', 'em cache local')
                : `~${num(Math.max(0.1, scopeInfo.mb), 1)} MB`}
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
              <span>{t('Criterios modificados', 'Criteria changed', 'Critérios alterados')}</span>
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
                      `Escaneando ${progress.currentYear} · ${progress.doneYears}/${progress.totalYears} años`,
                      `Scanning ${progress.currentYear} · ${progress.doneYears}/${progress.totalYears} years`,
                      `A analisar ${progress.currentYear} · ${progress.doneYears}/${progress.totalYears} anos`,
                    )
                  : t('Finalizando…', 'Finalizing…', 'A finalizar…')}
                {results?.coverage ? ` · ${num(results.coverage.scannedRecords, 0)} reg.` : ''}
              </p>
            </>
          )}
        </div>
      )}

      <details>
        <summary>
          {t('Filtros y distancia', 'Filters and distance', 'Filtros e distância')} · {c.chosen.length}
        </summary>
        {poolPresets.length > 1 && (
          <>
            <b>{t('Perfil de variables', 'Variable profile', 'Perfil de variáveis')}</b>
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
              'El límite mínimo supera al máximo; no habrá coincidencias.',
              'Minimum bound exceeds maximum; no records can match.',
              'O limite mínimo excede o máximo; não haverá resultados.',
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
              'El filtro "Varios mapas" requiere los archivos diarios FLC1 (153 MB); usa la muestra rápida para filtrar por trayectoria o carga trayectorias para los análogos hallados.',
              'The "Multiple maps" filter requires daily FLC1 files (153 MB); use the fast sample to filter by trajectory or load trajectories for matched analogs.',
              'O filtro "Vários mapas" requer ficheiros diários FLC1 (153 MB); use a amostra rápida ou carregue trajetórias para os análogos encontrados.',
            )}
          </p>
        )}
        {hasMonth && (
          <>
            <b>{t('Ventana estacional', 'Seasonal window', 'Janela sazonal')}</b>
            <div className="an-pills">
              {[null, 1, 2, 3].map((w) => (
                <button
                  key={String(w)}
                  type="button"
                  aria-pressed={(c.monthWindow ?? null) === w}
                  onClick={() => set({ ...c, monthWindow: w })}
                >
                  {w == null ? t('Todos', 'Any', 'Todos') : `±${w} ${t('m', 'mo', 'm')}`}
                </button>
              ))}
            </div>
          </>
        )}
        {hasCoords && (
          <>
            <b>{t('Radio geográfico', 'Geographic radius', 'Raio geográfico')}</b>
            <div className="an-pills">
              {[null, 250, 500, 1000, 2500].map((r) => (
                <button
                  key={String(r)}
                  type="button"
                  aria-pressed={(c.maxKm ?? null) === r}
                  onClick={() => set({ ...c, maxKm: r })}
                >
                  {r == null ? t('Global', 'Global', 'Global') : `≤${num(r, 0)} km`}
                </button>
              ))}
            </div>
          </>
        )}
        <b>{t('Cantidad de análogos (top k)', 'Match count (top k)', 'Número de análogos (top k)')}</b>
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
        <b>{t('Variables y pesos de distancia', 'Distance variables & weights', 'Variáveis e pesos de distância')}</b>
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
                'Elige año o rango arriba y pulsa "Buscar en GlobFire". No se descargan binarios anuales hasta que lo solicites.',
                'Choose a year or range above and click "Search GlobFire". No annual binaries download until requested.',
                'Escolha um ano ou intervalo acima e clique em "Pesquisar no GlobFire". Nenhum binário é descarregado automaticamente.',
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
              {results.coverage.requestedYears.length} {t('años', 'yrs', 'anos')} ·{' '}
              {num(results.coverage.scannedRecords, 0)} / {num(results.coverage.totalGlobFire, 0)} (
              {num((100 * results.coverage.scannedRecords) / Math.max(1, results.coverage.totalGlobFire), 1)}%) ·{' '}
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
            {num(results.eligible, 0)} / {num(results.total, 0)} {t('candidatos', 'eligible', 'candidatos')} ·{' '}
            {num(results.missing, 0)}{' '}
            {t('excluidos por ausentes', 'excluded for missing values', 'excluídos por ausências')}
          </p>
          {!hit ? (
            <p>
              {t(
                'Sin resultados. Activa variables con datos o amplía los filtros.',
                'No matches. Choose observed variables or broaden filters.',
                'Sem resultados. Selecione variáveis com dados ou amplie os filtros.',
              )}
            </p>
          ) : (
            <>
              <div className="an-edge">
                <b>
                  {t('Comparables', 'Matches', 'Comparáveis')} · {results.best.length}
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
              <select
                aria-label={t('Seleccionar análogo', 'Choose match', 'Selecionar análogo')}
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
              <p>
                <b>
                  {title(hit.row)} · {hit.row.start.slice(0, 10)} · {num(hit.row.ha)} ha
                </b>
                {hit.km != null ? ` · ${num(hit.km, 0)} km` : ''} · {hit.sources.join(', ')} · {identity(hit.row)}
              </p>
              {hit.row.dated != null && (
                <p>
                  {t('Fracción fechada', 'Dated share', 'Fração datada')} · {num(100 * hit.row.dated)}%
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
                <button type="button" onClick={audit}>
                  ↓ JSON
                </button>
              </div>
              <MultivariableList results={results} hit={hit} labels={labels} onPick={pick} {...{ t, num }} />
              <details>
                <summary>
                  {t('Cómo se parecen', 'Why this match', 'Semelhança')} · d {num(hit.distance, 4)} · {hit.shared}/
                  {results.keys.length}
                </summary>
                <table>
                  <thead>
                    <tr>
                      <th></th>
                      <th>{t('Ficha', 'Case', 'Ficha')}</th>
                      <th>{t('Par', 'Peer', 'Par')}</th>
                      <th>Δ</th>
                      <th>÷ / ×</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.chosen.map((k) => {
                      const w = weightOf(c, k)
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
                    'Media ponderada de diferencias absolutas divididas por la escala (÷), con tope 1. Mes circular, log₁₀ de ha y de 1 + horas. Se omiten variables sin dato en la ficha. Cada ausencia en el par vale 1. Se exige al menos la mitad en común.',
                    'Weighted mean of absolute differences divided by scale (÷), capped at 1. Circular month, log₁₀ of ha and 1 + hours. Missing case variables omitted. Each missing peer value costs 1. At least half must overlap.',
                    'Média ponderada das diferenças absolutas divididas pela escala (÷), até 1. Mês circular, log₁₀ de ha e de 1 + horas. Omitem-se variáveis sem dados na ficha. Cada ausência no par vale 1. Pelo menos metade em comum.',
                  )}
                </p>
                {results.keys.length > 1 &&
                  (!sensitivity ? (
                    <button
                      type="button"
                      disabled={scanning}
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
                          'Análogos que se mantienen al quitar una variable y repetir la búsqueda.',
                          'Matches retained when dropping one variable and rerunning the search.',
                          'Análogos mantidos ao retirar uma variável e repetir a pesquisa.',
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
                    `Trayectorias FLC1 no disponibles para: ${curvesError.join(', ')}.`,
                    `FLC1 trajectories unavailable for: ${curvesError.join(', ')}.`,
                    `Trajetórias FLC1 indisponíveis para: ${curvesError.join(', ')}.`,
                  )}{' '}
                  <button type="button" onClick={loadTrajectories}>
                    {t('Reintentar', 'Retry', 'Tentar de novo')}
                  </button>
                </div>
              )}
              <Sync key={pool} {...{ results, hit, steps, clockMs, seek, t, num }} />
            </>
          )}
          <Scatter
            results={results}
            hit={hit}
            metrics={metrics}
            labels={labels}
            onAxes={(xMetric, yMetric) => set({ ...c, xMetric, yMetric })}
            onPick={pick}
            {...{ t, num }}
          />
          <label>
            {t('Distribución relativa', 'Relative distribution', 'Distribuição relativa')}
            <select value={c.metric} onChange={(e) => set({ ...c, metric: e.target.value as Variable })}>
              {metrics.map((k) => (
                <option key={k} value={k}>
                  {labels[k]}
                </option>
              ))}
            </select>
          </label>
          <Distribution stats={results.stats} {...{ t, num }} />
          <p>
            {t(
              'P25–75 mide dispersión entre registros. Los filtros y la similitud reducen la variación. No es un intervalo predictivo.',
              'P25–75 describes variation across records. Filters and matching narrow the spread. This is not a prediction interval.',
              'P25–75 mede a dispersão dos registos. Filtros e semelhança reduzem a variação. Não é um intervalo preditivo.',
            )}
          </p>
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
