import { useEffect, useState } from 'react'
import type { Text } from './charts'

interface Year {
  year: number
  total: number
  sample: number
  areaBins: number[]
}

// Kept separate from the sampled neighbour search. These are complete
// published-register counts, not expansions of a sample or of filtered peers.
export function Annual({ url, t, num }: { url: string } & Text) {
  const [rows, setRows] = useState<Year[]>([])
  const [bad, fail] = useState(false)
  const [threshold, choose] = useState(2)
  useEffect(() => {
    const ctrl = new AbortController()
    fetch(url, { signal: ctrl.signal })
      .then((r) => r.json())
      .then((index) => {
        if (!Array.isArray(index.annual)) throw Error()
        if (!ctrl.signal.aborted) setRows(index.annual)
      })
      .catch(() => {
        if (!ctrl.signal.aborted) fail(true)
      })
    return () => ctrl.abort()
  }, [url])
  const counts = rows.map((y) => y.areaBins.slice(threshold).reduce((a, b) => a + b, 0))
  const max = Math.max(1, ...counts)
  return (
    <details>
      <summary>{t('Registro mundial completo', 'Full world register', 'Registo mundial completo')}</summary>
      {bad ? (
        <p role="alert">{t('Totales no disponibles', 'Totals unavailable', 'Totais indisponíveis')}</p>
      ) : !rows.length ? (
        <p>…</p>
      ) : (
        <>
          <p>
            {t(
              'Las búsquedas usan una muestra. Estos totales anuales incluyen todos los registros y solo aplican el umbral siguiente.',
              'Search uses a sample. These annual totals cover all records and apply only the threshold below.',
              'A pesquisa usa uma amostra. Estes totais anuais incluem todos os registos e só aplicam o limiar seguinte.',
            )}
          </p>
          <label>
            {t('Área mínima', 'Minimum area', 'Área mínima')}
            <select value={threshold} onChange={(e) => choose(+e.target.value)}>
              {[0, 200, 1000, 10000].map((v, i) => (
                <option key={v} value={i}>
                  {num(v)} ha
                </option>
              ))}
            </select>
          </label>
          <p>
            {num(counts.reduce((s, v) => s + v, 0))} / {num(rows.reduce((s, r) => s + r.total, 0))} · GlobFire
          </p>
          {rows.map((r, i) => (
            <div className="an-year" key={r.year}>
              <span>{r.year}</span>
              <i style={{ width: (counts[i] / max) * 100 + '%' }} />
              <span>{num(counts[i])}</span>
              <span>{num((100 * counts[i]) / r.total, 1)}%</span>
            </div>
          ))}
          <p>
            {t(
              'Cambian la cobertura y la detección. Los recuentos no miden por sí solos el riesgo.',
              'Coverage and detection vary. Counts alone do not measure risk.',
              'A cobertura e a deteção variam. As contagens por si só não medem o risco.',
            )}
          </p>
        </>
      )}
    </details>
  )
}
