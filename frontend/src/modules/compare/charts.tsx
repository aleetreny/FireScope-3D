import { useMemo, useState } from 'react'
import { identity, observed, quantile, type Curve, type Hit, type Results, type Variable } from './engine'
import type { CaseToolsProps } from '../../contracts/atlasV2'

export interface Text {
  t: (es: string, en: string, pt: string) => string
  num: (x: number | null | undefined, digits?: number) => string
}

const fireName = (r: Results['query']) => r.name || (r.year ? 'GlobFire #' : '') + r.id

// Short, concrete comparisons before the detailed table of weights. Only use
// dimensions actually shared in this search, never impute missing observations.
export function Pair({results, hit, labels, t, num}: Text & {
  results: Results; hit: Hit; labels: Record<Variable, string>
}) {
  const sorted = results.keys.filter(k => hit.parts[k] != null)
    .sort((a, b) => hit.parts[a]! - hit.parts[b]!)
  const closest = sorted[0], farthest = sorted[sorted.length - 1]
  const keySet = new Set<Variable>([closest, farthest])
  if (sorted.includes('ha')) keySet.add('ha')
  const display = (key:Variable, n:number | null) => key === 'year' && n != null ? String(n) : num(n)
  return <div className="an-pair" aria-live="polite">
    <table>
      <caption>{t('Comparación directa', 'Side by side', 'Comparação direta')}</caption>
      <thead><tr><th>{t('Dato', 'Measure', 'Dado')}</th>
        <th className="an-red">{fireName(results.query)}</th>
        <th className="an-teal">{fireName(hit.row)}</th></tr></thead>
      <tbody>{[...keySet].map(k => <tr key={k}>
        <th scope="row">{labels[k]}</th>
        <td>{display(k, results.ref[k])}</td><td>{display(k, hit.features[k])}</td>
      </tr>)}</tbody>
    </table>
    <p>{t('Datos en común', 'Shared measures', 'Dados comuns')} {hit.shared}/{results.keys.length}.
      {hit.parts[closest] !== hit.parts[farthest] && <> {t('En la escala de la búsqueda, la mayor diferencia está en', 'On the search scale, the largest difference is in', 'Na escala da pesquisa, a maior diferença está em')} <b>{labels[farthest]}</b>.</>}
    </p>
  </div>
}

const VAR_COLORS: Record<Variable, string> = {
  ha: '#176767',
  month: '#c97b2c',
  lat: '#4c6d9a',
  span: '#8c4b6e',
  year: '#6d7a4f',
  slope: '#9e5c3a',
  elevation: '#5c6b73',
  wind: '#2b7a9b',
  temp: '#bc3823',
  rh: '#3f8a6b',
  trees: '#4b7a3f',
  forest: '#3d7042',
  natura: '#6e8c3d',
  compact: '#7a5c8c',
}

export function Distribution({ stats, t, num }: { stats: Results['stats'] } & Text) {
  const label = t('Candidatos', 'Candidates', 'Candidatos')
  const close = t('Parecidos', 'Matches', 'Parecidos')
  const max = Math.max(
    ...stats.base.map((n) => n / (stats.all.n || 1)),
    ...stats.selected.map((n) => n / (stats.matched.n || 1)),
    0.001,
  )
  return (
    <>
      {stats.all.n > 0 && (
        <>
          <svg
            viewBox="0 0 300 75"
            role="img"
            aria-label={t('Frecuencia relativa por intervalo', 'Relative frequency per bin', 'Frequência relativa por intervalo')}
          >
            {stats.base.map((v, i) => {
              const h = (69 * v) / stats.all.n / max
              const s = (69 * stats.selected[i]) / (stats.matched.n || 1) / max
              return (
                <g key={i}>
                  <title>
                    {label} {v} · {close} {stats.selected[i]}
                  </title>
                  <rect x={i * 25 + 1} y={72 - h} width={22} height={h} fill="#bdb5a7" />
                  <rect x={i * 25 + 7} y={72 - s} width={10} height={s} fill="#176767" />
                </g>
              )
            })}
            <path d="M0 72H300" stroke="#786d60" />
          </svg>
          <div className="an-edge">
            <span>{num(stats.min)}</span>
            <span>{stats.log ? 'log₁₀(1+x)' : t('escala lineal', 'linear scale', 'escala linear')}</span>
            <span>{num(stats.max)}</span>
          </div>
        </>
      )}
      <p>{t(
        'Cada barra muestra qué parte de un grupo cae en ese intervalo. Compara el gris de los candidatos con el verde de los resultados.',
        'Each bar shows the share of a group in that range. Compare all candidates in grey with matches in green.',
        'Cada barra mostra a fração de um grupo nesse intervalo. Compare os candidatos a cinzento com os resultados a verde.',
      )}</p>
      <table>
        <thead>
          <tr>
            <th>{t('Con dato', 'With data', 'Com dado')}</th>
            <th>P25</th>
            <th>P50</th>
            <th>P75</th>
            <th>{t('Sin dato', 'No data', 'Sem dado')}</th>
          </tr>
        </thead>
        <tbody>
          {[stats.all, stats.matched].map((r, i) => (
            <tr key={i}>
              <th scope="row">
                <span className={i ? 'an-teal' : 'an-grey'}>{i ? close : label}</span> {num(r.n)}
              </th>
              {r.quartiles.map((v, j) => (
                <td key={j}>{num(v)}</td>
              ))}
              <td>{num(r.missing)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

export function Scatter({
  results,
  hit,
  metrics,
  open,
  setOpen,
  labels,
  onAxes,
  onPick,
  t,
  num,
}: {
  results: Results
  hit: Hit | undefined
  metrics: Variable[]
  open: boolean
  setOpen: (open:boolean) => void
  labels: Record<Variable, string>
  onAxes: (x: Variable, y: Variable) => void
  onPick: (key: string) => void
} & Text) {
  const sc = results.scatter
  const tx = (v: number) => (sc.xLog ? Math.log10(Math.max(0, v) + 1) : v)
  const ty = (v: number) => (sc.yLog ? Math.log10(Math.max(0, v) + 1) : v)

  const qx = results.ref[sc.xKey]
  const qy = results.ref[sc.yKey]
  const hitPts = results.best
    .map((h) => ({ h, x: h.features[sc.xKey], y: h.features[sc.yKey] }))
    .filter((p): p is { h: Hit; x: number; y: number } => p.x != null && p.y != null)

  const allX: number[] = []
  const allY: number[] = []
  if (sc.pairCount > 0) {
    allX.push(sc.xMin, sc.xMax)
    allY.push(sc.yMin, sc.yMax)
  }
  if (qx != null && qy != null) {
    allX.push(qx)
    allY.push(qy)
  }
  for (const p of hitPts) {
    allX.push(p.x)
    allY.push(p.y)
  }
  const hasRange = allX.length > 0 && allY.length > 0
  const xMin = hasRange ? Math.min(...allX) : 0
  const xMax = hasRange ? Math.max(...allX) : 1
  const yMin = hasRange ? Math.min(...allY) : 0
  const yMax = hasRange ? Math.max(...allY) : 1
  const txMin = tx(xMin)
  const txSpan = tx(xMax) - txMin || 1
  const tyMin = ty(yMin)
  const tySpan = ty(yMax) - tyMin || 1
  const px = (v: number) => 12 + (276 * (tx(v) - txMin)) / txSpan
  const py = (v: number) => 148 - (136 * (ty(v) - tyMin)) / tySpan

  const matchXs = hitPts.map((p) => p.x).sort((a, b) => a - b)
  const matchYs = hitPts.map((p) => p.y).sort((a, b) => a - b)
  const hitKey = hit ? identity(hit.row) : ''

  return (
    <details open={open} onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>
        {t('Gráfico de dos datos', 'Two-figure chart', 'Gráfico de dois dados')} · {labels[sc.xKey]} × {labels[sc.yKey]}
      </summary>
      <div className="an-grid">
        <label>
          {t('Eje X', 'X axis', 'Eixo X')}
          <select value={sc.xKey} onChange={(e) => onAxes(e.target.value as Variable, sc.yKey)}>
            {metrics.map((k) => (
              <option key={k} value={k}>
                {labels[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Eje Y', 'Y axis', 'Eixo Y')}
          <select value={sc.yKey} onChange={(e) => onAxes(sc.xKey, e.target.value as Variable)}>
            {metrics.map((k) => (
              <option key={k} value={k}>
                {labels[k]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!hasRange || (!sc.pairCount && !hitPts.length) ? (
        <p>
          {t(
            'Ningún registro tiene estos dos datos a la vez.',
            'No record has both of these figures.',
            'Nenhum registo tem estes dois dados ao mesmo tempo.',
          )}
        </p>
      ) : (
        <>
          <svg
            viewBox="0 0 300 160"
            role="img"
            className="an-scatter"
            aria-label={t(
              'Candidatos y más parecidos según los dos datos elegidos',
              'Candidates and closest matches by the two chosen figures',
              'Candidatos e mais parecidos segundo os dois dados escolhidos',
            )}
          >
            {[12, 80, 148].map((y) => (
              <path key={y} d={`M12 ${y}H288`} stroke="#e2dcd2" strokeDasharray="3 3" />
            ))}
            {[12, 150, 288].map((x) => (
              <path key={x} d={`M${x} 12V148`} stroke="#e2dcd2" strokeDasharray="3 3" />
            ))}
            <path d="M12 12V148H288" fill="none" stroke="#786d60" />
            {sc.background.map(([x, y], i) => (
              <circle key={i} cx={px(x)} cy={py(y)} r={2.1} fill="#bdb5a7" opacity={0.62} />
            ))}
            {hitPts
              .slice()
              .sort((a, b) => Number(identity(a.h.row) === hitKey) - Number(identity(b.h.row) === hitKey))
              .map(({ h, x, y }) => {
              const k = identity(h.row)
              const active = k === hitKey
              return (
                <circle
                  key={k}
                  cx={px(x)}
                  cy={py(y)}
                  r={active ? 5.6 : 4}
                  fill={active ? '#ffb624' : '#176767'}
                  stroke={active ? '#28241f' : '#fff8ed'}
                  strokeWidth={active ? 1.8 : 1.1}
                  className="an-dot"
                  tabIndex={0}
                  role="button"
                  aria-label={`${h.row.name || 'GlobFire #' + h.row.id} · d ${num(h.distance, 3)}`}
                  onClick={() => onPick(k)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onPick(k)
                    }
                  }}
                >
                  <title>
                    {(h.row.name || 'GlobFire #' + h.row.id) +
                      ` (${h.row.country} ${h.row.start.slice(0, 4)}) · ${num(x)} × ${num(y)} · d ${num(h.distance, 3)}`}
                  </title>
                </circle>
              )
            })}
            {qx != null && qy != null && (
              <g>
                <title>
                  {t('Ficha', 'Case', 'Ficha')}: {num(qx)} × {num(qy)}
                </title>
                <path
                  d={`M${px(qx) - 6} ${py(qy)}H${px(qx) + 6}M${px(qx)} ${py(qy) - 6}V${py(qy) + 6}`}
                  stroke="#bc3823"
                  strokeWidth={2}
                />
                <circle cx={px(qx)} cy={py(qy)} r={3.2} fill="#bc3823" stroke="#fff8ed" strokeWidth={1.2} />
              </g>
            )}
          </svg>
          <div className="an-edge">
            <span>
              X: {num(xMin)}–{num(xMax)}
              {sc.xLog ? ' (log)' : ''}
            </span>
            <span>
              Y: {num(yMin)}–{num(yMax)}
              {sc.yLog ? ' (log)' : ''}
            </span>
          </div>
          <p>
            <b className="an-red">{t('Ficha', 'Case', 'Ficha')}</b> {num(qx)} × {num(qy)} ·{' '}
            <b className="an-teal">{t('Mediana de los parecidos', 'Median of matches', 'Mediana dos parecidos')}</b>{' '}
            {num(quantile(matchXs, 0.5))} × {num(quantile(matchYs, 0.5))}
            <br />
            {sc.pairCount > sc.background.length
              ? t(
                  `Gris: muestra fija de ${num(sc.background.length)} de los ${num(sc.pairCount)} candidatos con ambos datos. Verde: los más parecidos; pulsa uno para seleccionarlo.`,
                  `Grey: fixed sample of ${num(sc.background.length)} from ${num(sc.pairCount)} candidates with both figures. Teal: closest matches; select one to choose it.`,
                  `Cinzento: amostra fixa de ${num(sc.background.length)} dos ${num(sc.pairCount)} candidatos com ambos os dados. Verde: os mais parecidos; selecione um para o escolher.`,
                )
              : t(
                  `Gris: los ${num(sc.pairCount)} candidatos con ambos datos. Verde: los más parecidos; pulsa uno para seleccionarlo.`,
                  `Grey: all ${num(sc.pairCount)} candidates with both figures. Teal: closest matches; select one to choose it.`,
                  `Cinzento: os ${num(sc.pairCount)} candidatos com ambos os dados. Verde: os mais parecidos; selecione um para o escolher.`,
                )}
          </p>
        </>
      )}
    </details>
  )
}

type SortBy = 'distance' | 'ha' | 'span' | 'year'

export function MultivariableList({
  results,
  hit,
  labels,
  onPick,
  t,
  num,
}: {
  results: Results
  hit: Hit
  labels: Record<Variable, string>
  onPick: (key: string) => void
} & Text) {
  const [sortBy, setSortBy] = useState<SortBy>('distance')
  const totalW = useMemo(
    () => results.keys.reduce((s, k) => s + (results.weights[k] ?? 1), 0) || 1,
    [results.keys, results.weights],
  )
  const ordered = useMemo(() => {
    const arr = results.best.map((h, rankIdx) => ({ h, rankIdx }))
    if (sortBy === 'distance') return arr
    return arr.sort((a, b) => {
      if (sortBy === 'ha') return (b.h.features.ha ?? -1) - (a.h.features.ha ?? -1)
      if (sortBy === 'span') return (b.h.features.span ?? -1) - (a.h.features.span ?? -1)
      return (b.h.features.year ?? -1) - (a.h.features.year ?? -1)
    })
  }, [results.best, sortBy])

  const hitKey = identity(hit.row)
  const sortLabels: Record<SortBy, string> = {
    distance: t('Parecido', 'Likeness', 'Semelhança'),
    ha: 'ha',
    span: t('Horas', 'Hours', 'Horas'),
    year: t('Año', 'Year', 'Ano'),
  }

  return (
    <details>
      <summary>
        {t('En qué se diferencia cada uno', 'How each one differs', 'Em que difere cada um')} · {results.best.length}
      </summary>
      <div className="an-pills" role="group" aria-label={t('Ordenar lista', 'Sort list', 'Ordenar lista')}>
        {(['distance', 'ha', 'span', 'year'] as SortBy[]).map((s) => (
          <button key={s} type="button" aria-pressed={sortBy === s} onClick={() => setSortBy(s)}>
            {sortLabels[s]}
          </button>
        ))}
      </div>
      <div className="an-legend">
        {results.keys.map((k) => (
          <span key={k}>
            <i style={{ background: VAR_COLORS[k] }} />
            {labels[k].replace(/\s*\([^)]*\)/, '')}
            {(results.weights[k] ?? 1) !== 1 ? ` ×${results.weights[k]}` : ''}
          </span>
        ))}
      </div>
      <div className="an-list">
        {ordered.map(({ h, rankIdx }) => {
          const k = identity(h.row)
          const active = k === hitKey
          return (
            <button
              key={k}
              type="button"
              className="an-row"
              aria-pressed={active}
              onClick={() => onPick(k)}
            >
              <span className="an-row-top">
                <b>
                  #{rankIdx + 1} {h.row.name || 'GlobFire #' + h.row.id}
                </b>
                <span>
                  {h.row.country} · {h.row.start.slice(0, 4)} · {num(h.row.ha, 0)} ha
                  {h.km != null ? ` · ${num(h.km, 0)} km` : ''} · d {num(h.distance, 3)}
                </span>
              </span>
              <span className="an-bar" aria-hidden="true">
                {results.keys.map((v) => {
                  const w = results.weights[v] ?? 1
                  const part = h.parts[v] ?? 1
                  const pct = ((w * part) / totalW) * 100
                  return (
                    <i
                      key={v}
                      style={{ width: pct + '%', background: VAR_COLORS[v], opacity: h.parts[v] == null ? 0.35 : 0.9 }}
                      title={`${labels[v]}: ${num(h.parts[v], 3)}`}
                    />
                  )
                })}
              </span>
            </button>
          )
        })}
      </div>
      <p>
        {t(
          'Cada color es un dato. Cuanto más larga la barra, más se diferencia de este incendio (barra completa = d 1).',
          'Each colour is one figure. The longer the bar, the more it differs from this fire (full width = d 1).',
          'Cada cor é um dado. Quanto mais longa a barra, mais difere deste incêndio (barra cheia = d 1).',
        )}
      </p>
    </details>
  )
}

export function Sync({
  results,
  hit,
  steps,
  clockMs,
  seek,
  t,
  num,
}: Text & Pick<CaseToolsProps, 'steps' | 'clockMs' | 'seek'> & { results: Results; hit: Hit }) {
  const [cursor, setCursor] = useState<number | 'follow' | null>(null)
  const { query, best } = results
  const group = best.filter((x) => (x.row.curve?.length ?? 0) > 1)
  const curves = [query.curve ?? [], ...group.map((x) => x.row.curve!)]
  const last = Math.max(...curves.map((c) => c[c.length - 1]?.[0] ?? 0))
  if (!group.length || last <= 0 || (query.curve?.length ?? 0) < 2)
    return (
      <p>
        {t(
          'Solo se puede comparar la evolución si hay al menos dos mapas con fecha de este fuego y de otro. Puedes comparar los demás datos en la tabla.',
          'To compare changes over time, both fires need at least two dated maps. You can still compare the other figures in the table.',
          'Para comparar a evolução são precisos pelo menos dois mapas datados de cada fogo. Pode comparar os outros dados na tabela.',
        )}
      </p>
    )
  const epoch = Date.parse(query.year ? query.start : (steps[0]?.time ?? query.start))
  const hours = (clockMs - epoch) / 3600000
  const linked = steps.length > 1 && Number.isFinite(hours)
  // Do not silently move the case clock on opening the panel. Preview the
  // nearest shared instant if its current time is outside one of the series.
  const a = query.curve!
  const b = hit.row.curve
  const start = Math.max(a[0][0], b?.[0]?.[0] ?? 0)
  const end = Math.min(a[a.length - 1][0], b?.[b.length - 1]?.[0] ?? last)
  const overlap = (b?.length ?? 0) > 1 && start <= end
  const current = linked ? hours : 0
  const preview = overlap ? Math.max(start, Math.min(current, end)) : Math.max(0, Math.min(current, last))
  const at = typeof cursor === 'number' ? Math.min(cursor, last) : cursor === 'follow' ? current : preview
  const following = linked && (cursor === 'follow' || (cursor == null && preview === current))
  const values = group.flatMap((x) => observed(x.row.curve, at)?.[1] ?? []).sort((a, b) => a - b)
  const own = observed(query.curve, at)
  const peer = observed(hit.row.curve, at)
  const top = Math.max(1, ...curves.map((c) => Math.max(0, ...c.map((pt) => pt[1]))))
  const x = (hour: number) => 2 + (296 * hour) / last
  const y = (ha: number) => 107 - (102 * Math.log1p(ha)) / Math.log1p(top)
  const line = (curve: Curve, color: string, width: number) => (
    <path
      fill="none"
      strokeWidth={width}
      stroke={color}
      d={curve.map(([h, v], i) => (i ? 'H' + x(h) + 'V' + y(v) : 'M' + x(h) + ' ' + y(v))).join('')}
    />
  )
  function move(h: number) {
    setCursor(h)
    if (!linked) return
    const i = steps.reduce((index, s, k) => ((Date.parse(s.time) - epoch) / 3600000 <= h ? k : index), -1)
    if (i >= 0) seek(i)
  }
  return (
    <div className="an-sync">
      <div className="an-edge">
        <b>{t('Área según las horas desde el inicio', 'Area by hours since the start', 'Área segundo as horas desde o início')}</b>
        <b>{num(at, 1)} h</b>
      </div>
      <svg
        viewBox="0 0 300 112"
        role="img"
        aria-label={t(
          'Último mapa por hora, escala logarítmica',
          'Last map by elapsed hour, logarithmic scale',
          'Último mapa por hora, escala logarítmica',
        )}
      >
        {[5, 56, 107].map((v) => (
          <path key={v} d={'M2 ' + v + 'H298'} stroke="#d7d0c6" strokeDasharray="3 3" />
        ))}
        {group.map((h) => (
          <g key={identity(h.row)}>{line(h.row.curve!, '#abaaa0', 0.85)}</g>
        ))}
        {hit.row.curve && line(hit.row.curve, '#176767', 2.2)}
        {query.curve && line(query.curve, '#bc3823', 2.1)}
        {at >= 0 && at <= last && <path d={'M' + x(at) + ' 0V110'} stroke="#28241f" strokeDasharray="3 2" />}
      </svg>
      <input
        type="range"
        aria-label={t('Horas transcurridas', 'Elapsed hours', 'Horas decorridas')}
        min={0}
        max={last}
        step="any"
        aria-valuetext={num(at, 1) + ' h'}
        value={Math.max(0, Math.min(at, last))}
        onChange={(e) => move(+e.target.value)}
      />
      <div className="an-edge">
        <span>0 h</span>
        <span>log(1 + ha) · 0–{num(top)} ha</span>
        <span>{num(last)} h</span>
      </div>
      <p>
        <b className="an-red">
          {fireName(query)} · {own ? num(own[1]) + '\u00a0ha (' + num(own[0], 1) + '\u00a0h)' : t('Sin mapa a esta hora', 'No map at this hour', 'Sem mapa nesta hora')}
        </b><br />
        <b className="an-teal">
          {fireName(hit.row)} · {peer ? num(peer[1]) + '\u00a0ha (' + num(peer[0], 1) + '\u00a0h)' : t('Sin mapa a esta hora', 'No map at this hour', 'Sem mapa nesta hora')}
        </b>
      </p>
      <p>
        {t('Parecidos con dato', 'Matches with data', 'Parecidos com dado')} · {values.length}/
        {best.length}
        {values.length > 0 && <> · {t('mediana', 'median', 'mediana')} {num(quantile(values, 0.5))} ha · {t('mitad central', 'middle half', 'metade central')}{' '}
          {num(quantile(values, 0.25))}–{num(quantile(values, 0.75))} ha</>}
      </p>
      {cursor === null && linked && !following && overlap && <p role="status">
        {t('El gráfico muestra una hora con datos de los dos incendios. El mapa sigue en', 'The chart shows a time with data for both fires. The map remains at', 'O gráfico mostra uma hora com dados dos dois incêndios. O mapa continua em')} {num(hours,1)} h.
      </p>}
      {overlap && (!own || !peer) && <button type="button" onClick={() => move(end)}>
        {t('Última hora en común', 'Last shared hour', 'Última hora em comum')} · {num(end,1)} h
      </button>}
      {linked && (
        <button type="button" aria-pressed={following} onClick={() => setCursor(following ? at : 'follow')}>
          {t('Seguir la línea de tiempo', 'Follow the timeline', 'Seguir a linha do tempo')}
        </button>
      )}
      <p>
        {t(
          'Arrastra para ver el último mapa de cada fuego a esa hora. La hora de ese mapa figura entre paréntesis. El gris muestra los demás incendios. Las horas cuentan desde el primer mapa o el inicio registrado por MODIS. Entre dos mapas se mantiene el último valor. No todos tienen dato a todas las horas.',
          'Drag to see the latest map of each fire at that hour. Its time is in parentheses. Other fires are grey. Hours count from the first map or the start recorded by MODIS. Between maps the last value is held. Not all have data at every hour.',
          'Arraste para ver o último mapa de cada fogo nessa hora. A hora do mapa aparece entre parênteses. Os outros incêndios aparecem a cinzento. As horas contam desde o primeiro mapa ou o início registado pelo MODIS. Entre dois mapas mantém-se o último valor. Nem todos têm dado a todas as horas.',
        )}
      </p>
    </div>
  )
}
