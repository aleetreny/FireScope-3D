import { useEffect, useRef, useState } from 'react'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import { translate, utc } from '../../i18n/field'
import { csv, download, useGrid } from '../twin3d/shared'
import { snapshot, type Imported, type Note } from './records'
import notices from './licenses.txt?url'
import { terrainTiff } from './tiff'

const formats = {
  pdf: 'application/pdf',
  geojson: 'application/geo+json',
  gpkg: 'application/geopackage+sqlite3',
  tif: 'image/tiff',
  csv: 'text/csv;charset=utf-8',
  parquet: 'application/vnd.apache.parquet',
}
type Format = keyof typeof formats
export function Exports({ p, notes, file }: { p: CaseToolsProps; notes: Note[]; file?: Imported }) {
  const grid = useGrid(p)
  const t = translate(p.locale)
  const [include, check] = useState(false)
  const [busy, work] = useState<Format>()
  const [failed, error] = useState(false)
  const active = useRef<Worker | null>(null)
  useEffect(() => () => active.current?.terminate(), [])
  const name = p.entry.id + '-' + Math.max(0, p.step + 1)
  function run(format: Format) {
    error(false)
    work(format)
    const done = (bytes?: BlobPart) => {
      active.current?.terminate()
      active.current = null
      if (bytes) download(name + '.' + format, bytes, formats[format])
      else error(true)
      work(undefined)
    }
    try {
      if (format === 'tif') return done(grid ? terrainTiff(grid) : undefined)
      const data = snapshot(p, include ? notes : [], include ? file : undefined)
      if (format === 'geojson')
        return done(JSON.stringify({ type: 'FeatureCollection', as_of: data.asOf, features: data.features }))
      if (format === 'csv') return done(csv([Object.keys(data.rows[0]), ...data.rows.map((r) => Object.values(r))]))
      const worker = (active.current =
        format === 'pdf'
          ? new Worker(new URL('./report.worker.ts', import.meta.url), { type: 'module' })
          : new Worker(new URL('./gis.worker.ts', import.meta.url), { type: 'module' }))
      worker.onmessage = (e) => done(e.data.bytes)
      worker.onerror = () => done()
      worker.postMessage(format === 'pdf' ? data : { format, features: data.features })
    } catch {
      done()
    }
  }
  function button(format: Format, label: string, ok = true) {
    return (
      <button disabled={!!busy || !ok} onClick={() => run(format)}>
        {label}
        {format === busy ? ' …' : ''}
      </button>
    )
  }
  return (
    <div className="ft-block">
      <h3>
        {t('Descargas', 'Downloads', 'Transferências')}
        <small>{utc(p.clockMs)}</small>
      </h3>
      <p>
        {p.steps[p.step]?.rings.length
          ? t('Referencia y perímetro del paso actual', 'Reference and current outline', 'Referência e perímetro atual')
          : t(
              'Solo referencia, sin perímetro vectorial',
              'Reference only, no vector outline',
              'Só referência, sem perímetro vetorial',
            )}{' '}
        · WGS 84
      </p>
      {(notes.length > 0 || file) && (
        <label className="ft-consent">
          <input type="checkbox" checked={include} onChange={(e) => check(e.target.checked)} />
          {t(
            'Incluir notas en PDF y vectores, e importación en vectores',
            'Include notes in PDF and vectors, and imports in vectors',
            'Incluir notas no PDF e vetores, e importação nos vetores',
          )}
        </label>
      )}
      <div className="ft-actions">
        {button('geojson', 'GeoJSON')}
        {button('gpkg', 'GeoPackage')}
        {button('parquet', 'GeoParquet')}
      </div>
      <p>{t('Informe y serie hasta este paso', 'Report and series up to this step', 'Relatório e série até este passo')}</p>
      <div className="ft-actions">
        {button('pdf', t('Informe PDF', 'PDF report', 'Relatório PDF'))}
        {button('csv', 'CSV', p.step >= 0)}
      </div>
      <p>
        {t('Elevación', 'Elevation', 'Elevação')} ·{' '}
        {grid
          ? 'AWS Terrain Tiles · ' + grid.width + ' × ' + grid.height + ' · m'
          : grid === undefined
            ? '…'
            : t('Sin malla publicada', 'No published grid', 'Sem grelha publicada')}
      </p>
      {button('tif', 'GeoTIFF', !!grid)}
      <p>
        <a download="fireline-licenses.txt" href={notices}>
          {t('Licencias de software', 'Software licences', 'Licenças de software')}
        </a>
      </p>
      {failed && (
        <p role="alert">
          {t(
            'No se pudo crear el archivo. Comprueba la conexión y vuelve a intentarlo.',
            'Could not create this file. Check your connection and retry.',
            'Não foi possível criar o ficheiro. Verifique a ligação e tente de novo.',
          )}
        </p>
      )}
    </div>
  )
}
