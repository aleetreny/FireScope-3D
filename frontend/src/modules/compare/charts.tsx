import { useState } from 'react'
import { observed, quantile, type Curve, type Hit, type Results } from './engine'
import type { CaseToolsProps } from '../../contracts/atlasV2'

export interface Text {
  t: (es: string, en: string, pt: string) => string
  num: (x: number | null | undefined, digits?: number) => string
}

export function Distribution({ stats, t, num }: { stats: Results['stats'] } & Text) {
  const label = t('Candidatos', 'Candidates', 'Candidatos')
  const close = t('Análogos', 'Matches', 'Análogos')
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
            <span>{stats.log ? 'log₁₀(1+x)' : '×1'}</span>
            <span>{num(stats.max)}</span>
          </div>
        </>
      )}
      <table>
        <thead>
          <tr>
            <th>n</th>
            <th>P25</th>
            <th>P50</th>
            <th>P75</th>
            <th>{t('Faltan', 'Missing', 'Faltam')}</th>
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

export function Sync({
  results,
  hit,
  steps,
  clockMs,
  seek,
  t,
  num,
}: Text & Pick<CaseToolsProps, 'steps' | 'clockMs' | 'seek'> & { results: Results; hit: Hit }) {
  const [cursor, setCursor] = useState<number | null>(null)
  const { query, best } = results
  const group = best.filter((x) => (x.row.curve?.length ?? 0) > 1)
  const curves = [query.curve ?? [], ...group.map((x) => x.row.curve!)]
  const last = Math.max(...curves.map((c) => c[c.length - 1]?.[0] ?? 0))
  if (!group.length || last <= 0)
    return (
      <p>
        {t(
          'Sin series comparables. Un único perímetro no permite reconstruir una trayectoria.',
          'No comparable series. A single outline cannot establish a trajectory.',
          'Sem séries comparáveis. Um só perímetro não permite reconstruir uma trajetória.',
        )}
      </p>
    )
  const epoch = Date.parse(query.year ? query.start : (steps[0]?.time ?? query.start))
  const hours = (clockMs - epoch) / 3600000
  const linked = steps.length > 1 && Number.isFinite(hours)
  const at = cursor === null && linked ? hours : Math.min(last, cursor ?? 0)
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
        <b>{t('Horas desde el inicio de la serie', 'Hours from series start', 'Horas desde o início da série')}</b>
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
          <g key={h.id}>{line(h.row.curve!, '#abaaa0', 0.85)}</g>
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
          {t('Ficha', 'Case', 'Ficha')} {num(own?.[1])} ha
        </b>{' '}
        ·{' '}
        <b className="an-teal">
          {t('Selección', 'Selection', 'Seleção')} {num(peer?.[1])} ha
        </b>
        <br />
        {t('Última observación', 'Last observation', 'Última observação')} · {num(own?.[0])} h / {num(peer?.[0])} h
      </p>
      <p>
        n = {values.length}/{best.length} · P50 {num(quantile(values, 0.5))} ha · P25–75 {num(quantile(values, 0.25))}–
        {num(quantile(values, 0.75))} ha
      </p>
      {linked && (
        <button aria-pressed={cursor === null} onClick={() => setCursor(null)}>
          {t('Seguir reloj de ficha', 'Follow case clock', 'Seguir relógio da ficha')}
        </button>
      )}
      <p>
        {t(
          'Desde el primer mapa o inicio registrado MODIS. Se conserva la última observación solo entre mapas. La composición cambia con la hora.',
          'From first map or MODIS register start. Last observation held only between maps. Group composition changes over time.',
          'Desde o primeiro mapa ou início registado MODIS. Última observação mantida só entre mapas. A composição muda com a hora.',
        )}
      </p>
    </div>
  )
}
