import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import {
  defaults,
  identity,
  scales,
  variables,
  type Criteria,
  type Stability,
  type Pool,
  type RecordRow,
  type Results,
  type Variable,
} from './engine'
import { markers, locate } from './map'
import { Distribution, Sync } from './charts'
import { Annual } from './annual'
import './style.css'

function targetRow(entry: CaseToolsProps['entry'], steps: CaseToolsProps['steps']): RecordRow {
  const { id, start, end, country, name, source, lon, lat, year, ha } = entry
  const base: RecordRow = { id, start, end, country, name, source, lon, lat, year, ha: ha > 0 ? ha : null }
  const epoch = Date.parse(year ? start : steps[0]?.time)
  if (steps.length > 1 && Number.isFinite(epoch)) base.curve = steps.map((s) => [(Date.parse(s.time) - epoch) / 3600000, s.ha])
  return base
}
const title = (r: RecordRow) => r.name || 'GlobFire #' + r.id
function initialPool({ collection, id }: CaseToolsProps['entry']): Pool {
  if (collection === 'effis' || id.startsWith('es-effis-')) return 'effis'
  if (collection === 'world') return 'world'
  if (collection === 'spain') return 'regional'
  return 'studies'
}
export default function Compare(props: CaseToolsProps) {
  return <Panel key={props.entry.id + '-' + props.entry.year} {...props} />
}
function Panel({ engine, entry, steps, seek, go, assetUrl, clockMs, locale }: CaseToolsProps) {
  const t = (es: string, en: string, pt: string) => ({ es, en, pt })[locale]
  const num = (x: number | null | undefined, digits = 2) =>
    x == null ? '—' : x.toLocaleString(locale, { maximumFractionDigits: digits })
  const [pool, setPool] = useState<Pool>(() => initialPool(entry))
  const [c, set] = useState<Criteria>(() => defaults(pool))
  const [selected, pick] = useState('')
  const [results, update] = useState<Results>()
  const [sensitivity, saveCheck] = useState<Stability>()
  const [error, fail] = useState(false)
  const [retry, reset] = useState(0)
  const target = useMemo(() => targetRow(entry, steps), [entry, steps])
  const worker = useRef<Worker | undefined>(undefined)
  const token = useRef(0)
  const url = new URL(assetUrl('atlas/v2/analogs/' + pool + '.json.gz'), document.baseURI).href
  useEffect(() => {
    const job = new Worker(new URL('./compare.worker.ts', import.meta.url), { type: 'module' })
    worker.current = job
    job.onmessage = ({ data }) => {
      if (data.id !== token.current) return
      if (data.error) fail(true)
      else if (data.sensitivity) saveCheck(data.sensitivity)
      else update(data.results)
    }
    job.onerror = () => fail(true)
    return () => {
      job.terminate()
      worker.current = undefined
    }
  }, [url, retry])
  useEffect(() => {
    fail(false)
    update(undefined)
    saveCheck(undefined)
    const id = ++token.current
    worker.current?.postMessage({ id, url, pool, target, criteria: c })
  }, [url, pool, target, c, retry])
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
    if (results && hit)
      return markers(
        engine,
        results.query,
        results.best.map((h) => h.row),
        hit.row,
        pick,
      )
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
    world: t('GlobFire · muestra', 'GlobFire · sample', 'GlobFire · amostra'),
  }
  const metrics = variables(pool)
  const filters = {
    country: t('Mismo país', 'Same country', 'Mesmo país'),
    before: t('Anteriores al inicio', 'Ended before start', 'Anteriores ao início'),
    multiple: t('Varios mapas', 'Multiple maps', 'Vários mapas'),
    complete: t('Sin ausentes', 'Complete data', 'Dados completos'),
  }
  const ranges = {
    minHa: 'Min ha',
    maxHa: 'Max ha',
    from: t('Desde año', 'First year', 'Ano inicial'),
    to: t('Hasta año', 'Last year', 'Ano final'),
  }
  const audit = () => {
    if (!results) return
    const data = {
      sensitivity,
      schema: 'fireline/2',
      pool,
      criteria: c,
      scales,
      query: results.query,
      keys: results.keys,
      eligible: results.eligible,
      excludedMissing: results.missing,
      matches: results.best,
      stats: results.stats,
    }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    link.download = 'analogs-' + entry.id + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return (
    <section className="an-v2" lang={locale} aria-label={t('Análogos', 'Similar records', 'Análogos')}>
      <label>
        {t('Comparar con', 'Compare with', 'Comparar com')}
        <select
          value={pool}
          onChange={(e) => {
            const p = e.target.value as Pool
            setPool(p)
            set(defaults(p))
            pick('')
          }}
        >
          {(Object.keys(pools) as Pool[]).map((p) => (
            <option value={p} key={p}>
              {pools[p]}
            </option>
          ))}
        </select>
      </label>
      <p>
        {pool === 'world'
          ? t(
              'Muestra aleatoria anual ≈1/256 de GlobFire, 2002–2025. Hectáreas según fracción de celdas fechadas, resolución diaria.',
              'Annual random sample ≈1/256 of GlobFire, 2002–2025. Area based on dated cell share, daily resolution.',
              'Amostra anual aleatória ≈1/256 do GlobFire, 2002–2025. Área pela fração de células datadas, resolução diária.',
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
      <details>
        <summary>
          {t('Filtros y distancia', 'Filters and distance', 'Filtros e distância')} · {c.chosen.length}
        </summary>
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
        <b>{t('Variables de distancia', 'Distance variables', 'Variáveis de distância')}</b>
        <div className="an-grid">
          {metrics.map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={c.chosen.includes(k)}
                onChange={() => set({ ...c, chosen: c.chosen.includes(k) ? c.chosen.filter((x) => x !== k) : [...c.chosen, k] })}
              />
              {labels[k]} {results && results.ref[k] == null ? '—' : ''}
            </label>
          ))}
        </div>
        <button onClick={() => set(defaults(pool))}>{t('Restablecer', 'Reset', 'Repor')}</button>
      </details>
      {error ? (
        <div role="alert">
          {t('Catálogo no disponible', 'Catalogue unavailable', 'Catálogo indisponível')}{' '}
          <button onClick={() => reset((i) => i + 1)}>{t('Reintentar', 'Retry', 'Tentar de novo')}</button>
        </div>
      ) : !results ? (
        <p role="status">{t('Buscando…', 'Searching…', 'A procurar…')}</p>
      ) : (
        <>
          <p role="status">
            {num(results.eligible)} / {num(results.total)} {t('candidatos', 'eligible', 'candidatos')} · {num(results.missing)}{' '}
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
                  {hit.row.start.slice(0, 10)} · {num(hit.row.ha)} ha
                </b>{' '}
                · {hit.sources.join(', ')} · {identity(hit.row)}
              </p>
              {hit.row.dated != null && (
                <p>
                  {t('Fracción fechada', 'Dated share', 'Fração datada')} · {num(100 * hit.row.dated)}%
                </p>
              )}
              <div className="an-edge">
                <button onClick={() => locate(engine, hit.row, [])}>{t('Localizar', 'Locate', 'Localizar')}</button>
                <button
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
                <button onClick={audit}>↓ JSON</button>
              </div>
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
                      <th>÷</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.chosen.map((k) => (
                      <tr key={k}>
                        <th scope="row">{labels[k]}</th>
                        <td>{num(results.ref[k])}</td>
                        <td>{num(hit.features[k])}</td>
                        <td>{num(hit.parts[k], 3)}</td>
                        <td>{scales[k]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p>
                  {t(
                    'Media de diferencias absolutas divididas por la escala (÷), con tope 1. Mes circular, log₁₀ de ha y de 1 + horas. Se omiten variables sin dato en la ficha. Cada ausencia en el par vale 1. Se exige al menos la mitad en común.',
                    'Mean absolute differences divided by scale (÷), capped at 1. Circular month, log₁₀ of ha and 1 + hours. Missing case variables omitted. Each missing peer value costs 1. At least half must overlap.',
                    'Média das diferenças absolutas divididas pela escala (÷), até 1. Mês circular, log₁₀ de ha e de 1 + horas. Omitem-se variáveis sem dados na ficha. Cada ausência no par vale 1. Pelo menos metade em comum.',
                  )}
                </p>
                {results.keys.length > 1 &&
                  (!sensitivity ? (
                    <button
                      onClick={() => {
                        saveCheck([])
                        worker.current?.postMessage({ id: token.current, url, pool, target, criteria: c, check: true })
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
              <Sync key={pool} {...{ results, hit, steps, clockMs, seek, t, num }} />
            </>
          )}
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
      {pool === 'world' && <Annual url={assetUrl('atlas/v2/analogs/index.json')} {...{ t, num }} />}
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
