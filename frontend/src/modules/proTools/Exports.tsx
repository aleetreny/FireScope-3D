import { useEffect, useRef, useState } from 'react'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import { translate, utc } from '../../i18n/field'
import {spectralPair,opticalSummary} from '../../atlas/spectralPair'
import {completeSequence} from '../survey/support'
import { csv, download, useGrid } from '../twin3d/shared'
import { fieldTime, snapshot, type Imported, type Note } from './records'
import notices from './licenses.txt?url'
import { gridLabel } from '../twin3d/terrain'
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
  const pair = completeSequence(p) ? spectralPair(p.spectral) : undefined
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
        <small>{utc(fieldTime(p) ?? '')}</small>
      </h3>
      <p>
        {!p.steps[p.step]?.rings.length && p.step>=0 && p.readOutline ? t('Referencia y contorno aproximado de las celdas fechadas','Reference and approximate outline from dated cells','Referência e perímetro aproximado das células datadas') : p.steps[p.step]?.rings.length
          ? t(
              'Para programas de mapas (SIG): referencia y contorno del momento actual',
              'For mapping software (GIS): reference and current outline',
              'Para programas de mapas (SIG): referência e contorno do momento atual',
            )
          : t(
              'Para programas de mapas (SIG): solo la referencia, sin contorno en este momento',
              'For mapping software (GIS): reference only, no outline at this time',
              'Para programas de mapas (SIG): só a referência, sem contorno neste momento',
            )}{' '}
        · WGS 84
      </p>
      {(notes.length > 0 || file) && (
        <label className="ft-consent">
          <input type="checkbox" checked={include} onChange={(e) => check(e.target.checked)} />
          {t(
            'Incluir mis notas (PDF y archivos de mapa) y mi contorno (archivos de mapa)',
            'Include my notes (PDF and map files) and my outline (map files)',
            'Incluir as minhas notas (PDF e ficheiros de mapa) e o meu contorno (ficheiros de mapa)',
          )}
        </label>
      )}
      <div className="ft-actions">
        {button('geojson', 'GeoJSON')}
        {button('gpkg', 'GeoPackage')}
        {button('parquet', 'GeoParquet')}
      </div>
      <p>
        {t('Informe y tabla de datos hasta el momento actual', 'Report and data table up to the current time', 'Relatório e tabela de dados até ao momento atual')}
      </p>
      <div className="ft-actions">
        {button('pdf', t('Informe PDF', 'PDF report', 'Relatório PDF'))}
        {button('csv', 'CSV', p.step >= 0)}
      </div>
      {pair&&<details>
        <summary>{t('Comparación incluida en el informe y la última fila CSV','Image comparison in the report and last CSV row','Comparação no relatório e na última linha CSV')}</summary>
        <p>{pair.source} · {pair.before} / {pair.after}</p>
        <p>{opticalSummary(pair,p.locale)}</p>
        <button onClick={()=>download(name+'-pair.csv',csv([Object.keys(pair),Object.values(pair)]),formats.csv)}>
          {t('Descargar la comparación','Download comparison','Descarregar comparação')} · CSV
        </button>
      </details>}
      <p>
        {t('Relieve (altitud en metros)', 'Terrain (elevation in metres)', 'Relevo (altitude em metros)')} ·{' '}
        {grid
          ? gridLabel(grid) + ' · ' + grid.width + ' × ' + grid.height
          : grid === undefined
            ? '…'
            : t('no disponible para este incendio', 'unavailable for this fire', 'indisponível para este incêndio')}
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
