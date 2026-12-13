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
export function Annual({ url, t, num, onOpenFull }: { url: string; onOpenFull?: () => void } & Text) {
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
        <p role="alert">{t('No se pudieron cargar los recuentos.', 'The counts could not be loaded.', 'Não foi possível carregar as contagens.')}</p>
      ) : !rows.length ? (
        <p>…</p>
      ) : (
        <>
          <p>
            {t(
              'La muestra rápida usa ≈1 de cada 256 registros por año. Estos recuentos incluyen los 12.567.011 registros y solo aplican el área mínima elegida abajo.',
              'The quick sample uses ≈1 in 256 records per year. These counts cover all 12,567,011 records and apply only the minimum area chosen below.',
              'A amostra rápida usa ≈1 em cada 256 registos por ano. Estas contagens incluem os 12.567.011 registos e só aplicam a área mínima escolhida abaixo.',
            )}
          </p>
          {onOpenFull && (
            <p>
              <button type="button" onClick={onOpenFull}>
                {t('Buscar en el archivo completo', 'Search the full archive', 'Pesquisar no arquivo completo')}
              </button>
            </p>
          )}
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
            {num(counts.reduce((s, v) => s + v, 0))} / {num(rows.reduce((s, r) => s + r.total, 0))}{' '}
            {t('registros', 'records', 'registos')} · GlobFire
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
              'Cada fila: año, registros con al menos esa área y su parte del año. La cobertura y la detección cambian: los recuentos no miden por sí solos el riesgo.',
              'Each row: year, records with at least that area and their share of the year. Coverage and detection vary: counts alone do not measure risk.',
              'Cada linha: ano, registos com pelo menos essa área e a sua parte do ano. A cobertura e a deteção variam: as contagens por si só não medem o risco.',
            )}
          </p>
        </>
      )}
    </details>
  )
}
