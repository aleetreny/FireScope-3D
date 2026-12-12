import { useEffect, useMemo, useState } from 'react'
import { LngLat } from 'maplibre-gl'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import type { Point } from '../../atlas/data'
import { translate, number, utc } from '../../i18n/field'
import { Layers } from './Layers'
import { distance, elevation } from './terrain'
import { measure, observation, physicalHeight, trace } from './profile'
import { csv, download, useGrid, usePick, useSceneClock } from './shared'
import { useOverlay } from './overlay'
import './field.css'

export default function Twin(p: CaseToolsProps) {
  const {
    engine: { map },
    locale,
    step,
    steps,
    clockMs,
  } = p
  const t = translate(locale)
  const [vertices, setVertices] = useState<Point[]>([])
  const [drawing, draw] = useState(false)
  const [pos, select] = useState(0)
  const [revision, refresh] = useState(0)
  const grid = useGrid(p)
  const [invalid, reject] = useState(false)
  const add = (pt: Point) => {
    const prev = vertices[vertices.length - 1]
    const bad = !!prev && (Math.abs(pt[0] - prev[0]) > 180 || distance(prev, pt) < 1)
    reject(bad)
    if (!bad && vertices.length < 64) setVertices([...vertices, pt])
    if (!bad && vertices.length >= 63) draw(false)
  }
  usePick(p, drawing, add)
  useEffect(() => {
    if (grid || !vertices.length) return
    const resample = () => refresh((n) => n + 1)
    map.on('idle', resample)
    map.on('moveend', resample)
    return () => {
      map.off('idle', resample)
      map.off('moveend', resample)
    }
  }, [grid, map, vertices])
  useSceneClock(p)
  const path = useMemo(() => {
    if (!grid) return trace(vertices)
    const [w, s, e, n] = grid.box
    return trace(
      vertices,
      Math.max(distance([w, s], [e, s]) / (grid.width - 1), distance([w, s], [w, n]) / (grid.height - 1)),
    )
  }, [grid, vertices])
  const { samples, ascent, descent, covered } = useMemo(() => {
    const terrain = map.terrain
    return measure(path, (pt) =>
      grid
        ? elevation(grid, pt)
        : terrain
          ? physicalHeight(terrain.getDrawnElevationForLngLat(LngLat.convert(pt), true), terrain.exaggeration)
          : null,
    )
    // Refresh only after the map has settled and a new DEM tile may be available.
  }, [path, grid, map, revision]) // eslint-disable-line react-hooks/exhaustive-deps
  const vector = steps.length > 1 && steps.some((s) => s.rings.length)
  // Cache a profile between observations even while the replay clock advances.
  const eligible = vector ? step : -1
  const cutoff = steps.slice(0, eligible + 1).reduce((latest, s) => {
    const when = Date.parse(s.time)
    return when <= clockMs ? Math.max(when, latest) : latest
  }, -Infinity)
  const hits = useMemo(() => path.map((s) => observation(s.point, steps, eligible, cutoff)), [path, steps, eligible, cutoff])
  const idx = Math.min(pos, samples.length - 1),
    current = samples[idx],
    hit = hits[idx]
  const features = useMemo(() => {
    const points: GeoJSON.Feature[] = vertices.map((coordinates) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates },
      properties: {},
    }))
    if (vertices.length >= 2)
      points.unshift({ type: 'Feature', geometry: { type: 'LineString', coordinates: vertices }, properties: {} })
    if (path[idx])
      points.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: path[idx].point },
        properties: { cursor: true },
      })
    return points
  }, [vertices, path, idx])
  useOverlay(map, 'twin-section', features)
  const total = samples[samples.length - 1]?.metres ?? 0
  const heights = samples.flatMap((s) => (s.z == null ? [] : [s.z]))
  const low = Math.min(...heights),
    high = Math.max(...heights)
  const x = (i: number) => (samples[i].metres / total) * 300
  const y = (z: number) => 90 - (78 * (z - low)) / Math.max(1, high - low)
  const line = samples
    .map((s, i) => (s.z == null ? '' : (samples[i - 1]?.z == null ? 'M' : 'L') + x(i) + ' ' + y(s.z)))
    .join(' ')
  const fmt = (n: number | null) => number(locale, n, 1)
  const source = grid ? 'AWS Terrain Tiles' : 'MapLibre DEM'
  function save() {
    const rows = samples.map((s, i) => [
      p.entry.id,
      Number.isFinite(clockMs) ? new Date(clockMs).toISOString() : null,
      source,
      s.point[0],
      s.point[1],
      s.metres,
      s.z,
      s.slope,
      hits[i].lower,
      hits[i].first,
      hits[i].gaps,
      hits[i].first ? (hits[i].lower ? 'between_outlines' : 'open_start') : vector ? 'not_mapped' : 'no_series',
      hits[i].source ?? p.entry.source,
      hits[i].quality,
      p.entry.url,
    ])
    download(
      p.entry.id + '-section.csv',
      csv([
        [
          'id',
          'as_of_utc',
          'dem',
          'longitude',
          'latitude',
          'distance_m',
          'elevation_m',
          'slope_deg',
          'previous_outline_utc',
          'first_mapped_utc',
          'skipped_maps',
          'interval_status',
          'source',
          'quality',
          'source_url',
        ],
        ...rows,
      ]),
      'text/csv;charset=utf-8',
    )
  }
  const cursor = t('Distancia sobre el perfil', 'Distance along profile', 'Distância no perfil')
  return (
    <section className="ft">
      <div className="ft-block">
        <h3>
          {t('Perfil del terreno', 'Terrain profile', 'Perfil do terreno')}
          <small>{vertices.length}/64</small>
        </h3>
        <div className="ft-actions">
          <button
            className="ft-main"
            disabled={vertices.length === 64}
            aria-pressed={drawing}
            onClick={() => draw(!drawing)}
          >
            {drawing
              ? t('Terminar', 'Finish', 'Concluir')
              : vertices.length
                ? t('Continuar', 'Continue', 'Continuar')
                : t('Trazar línea', 'Draw line', 'Traçar linha')}
          </button>
          {drawing && (
            <button onClick={() => add(map.getCenter().wrap().toArray())}>{t('+ Centro', '+ Centre', '+ Centro')}</button>
          )}
          {!!vertices.length && (
            <button onClick={() => setVertices((old) => old.slice(0, -1))}>{t('Deshacer', 'Undo', 'Desfazer')}</button>
          )}
          {!!vertices.length && (
            <button
              onClick={() => {
                setVertices([])
                select(0)
                draw(false)
                reject(false)
              }}
            >
              {t('Borrar', 'Clear', 'Limpar')}
            </button>
          )}
        </div>
        {invalid && (
          <p role="alert">
            {t(
              'Separa los puntos al menos 1 m y evita cruzar el antimeridiano.',
              'Keep points at least 1 m apart and avoid crossing the antimeridian.',
              'Separe os pontos pelo menos 1 m e evite cruzar o antimeridiano.',
            )}
          </p>
        )}
        {(drawing || !current) && (
          <p>
            {t(
              'Marca dos o más puntos en el mapa. También puedes mover el mapa y añadir su centro.',
              'Mark two or more points on the map. You can also pan and add the map centre.',
              'Marque dois ou mais pontos no mapa. Também pode mover o mapa e adicionar o centro.',
            )}
          </p>
        )}
        {current && (
          <>
            <div className="ft-metrics">
              <span>
                {t('Distancia', 'Distance', 'Distância')}
                <b>{fmt(total)} m</b>
              </span>
              <span>
                {t('Subida', 'Ascent', 'Subida')}
                <b>{fmt(ascent)} m</b>
              </span>
              <span>
                {t('Bajada', 'Descent', 'Descida')}
                <b>{fmt(descent)} m</b>
              </span>
            </div>
            {heights.length > 0 && (
              <small>
                {Math.floor(low)} – {Math.ceil(high)} m · {source} · {heights.length}/{samples.length}
              </small>
            )}
            {covered < total && (
              <p role="status">
                {t(
                  'Faltan cotas. Las métricas excluyen los huecos.',
                  'Missing elevations. Totals exclude gaps.',
                  'Faltam cotas. Os totais excluem lacunas.',
                )}
              </p>
            )}
            <svg
              className="ft-chart"
              viewBox="0 0 300 112"
              role="img"
              aria-label={cursor}
              onPointerMove={(e) => {
                if (e.pointerType !== 'mouse') return
                const r = e.currentTarget.getBoundingClientRect(),
                  v = ((e.clientX - r.left) * 300) / r.width
                select(samples.reduce((best, _, i) => (Math.abs(x(i) - v) < Math.abs(x(best) - v) ? i : best), 0))
              }}
            >
              {[12, 51, 90].map((y) => (
                <path key={y} d={'M0 ' + y + 'h300'} stroke="#ded5c5" strokeDasharray="4 3" />
              ))}
              <path d={line} stroke="#176361" strokeWidth="2" fill="none" />
              {hits.map((h, i) => (
                <circle key={i} cx={x(i)} cy={104} r={2} fill={h.first ? '#c34224' : '#c9c1b4'} />
              ))}
              <path d={'M' + x(idx) + ' 0v110'} stroke="#342f2a" />
              {current.z != null && <circle cx={x(idx)} cy={y(current.z)} r="4" stroke="#352f28" fill="#ffce43" />}
            </svg>
            <input
              className="ft-slider"
              type="range"
              aria-label={cursor}
              aria-valuetext={
                fmt(current.metres) + ' m · ' + fmt(current.z) + ' m · ' + fmt(current.slope) + '° · ' + utc(hit.first ?? '')
              }
              min={0}
              max={samples.length - 1}
              value={idx}
              onChange={(e) => select(+e.target.value)}
            />
            <div className="ft-metrics">
              <span>
                {t('Punto', 'Point', 'Ponto')}
                <b>{fmt(current.metres)} m</b>
              </span>
              <span>
                {t('Cota', 'Height', 'Cota')}
                <b>{fmt(current.z)} m</b>
              </span>
              <span>
                {t('Pendiente', 'Slope', 'Declive')}
                <b>{fmt(current.slope)}°</b>
              </span>
            </div>
            <small>{current.point.map((n) => n.toFixed(5)).join(', ')} · WGS 84</small>
            <strong>{t('Primer mapa en este punto', 'First map at this point', 'Primeiro mapa neste ponto')}</strong>
            <p className="ft-readout">
              {!vector
                ? t('Sin serie de polígonos', 'No polygon sequence', 'Sem série de polígonos')
                : hit.first
                  ? (hit.lower ? utc(hit.lower) : '?') + ' → ' + utc(hit.first)
                  : t('Sin cartografiar hasta ahora', 'Not mapped by this time', 'Sem registo até agora')}
            </p>
            <small>
              {hit.source} {hit.quality}{' '}
              {hit.gaps > 0 && t('Mapas sin cobertura', 'Maps without coverage', 'Mapas sem cobertura') + ' · ' + hit.gaps}
            </small>
            <p>
              {t(
                'Rojo indica inclusión en un mapa hasta este paso. El intervalo compara contornos. No fecha el paso del fuego ni garantiza cobertura previa.',
                'Red marks inclusion in a map up to this step. The interval compares outlines. Fire arrival and prior coverage are uncertain.',
                'Vermelho indica inclusão num mapa até este passo. O intervalo compara contornos. A chegada do fogo e a cobertura anterior são incertas.',
              )}
            </p>
            <details>
              <summary>{t('Cómo se mide', 'How to read the profile', 'Como ler o perfil')}</summary>
              <p>
                {grid
                  ? t(
                      'Altitud bilineal entre los cuatro vértices vecinos de la malla, sin exageración.',
                      'Bilinear height between four adjacent grid vertices, without exaggeration.',
                      'Altitude bilinear entre os quatro vértices vizinhos da grelha, sem exagero.',
                    )
                  : t(
                      'Solo teselas DEM dibujadas. Se divide la altura por la exageración y la resolución cambia con el zoom.',
                      'Drawn DEM tiles only. Height is divided by exaggeration and resolution varies with zoom.',
                      'Apenas mosaicos DEM visíveis. Divide-se a altura pelo exagero e a resolução varia com o zoom.',
                    )}
              </p>
              <p>
                {t(
                  'Pendiente desde la muestra anterior. Las fechas corresponden a capturas. “?” indica que falta el límite inicial.',
                  'Grade since the previous sample. Dates refer to captures. “?” means an unknown lower bound.',
                  'Declive desde a amostra anterior. Datas de captura. “?” indica limite inicial desconhecido.',
                )}
              </p>
            </details>
            <div className="ft-actions">
              {hit.index != null && hit.index !== step && (
                <button onClick={() => p.seek(hit.index!)}>
                  {t('Ir al mapa', 'Go to map', 'Ver mapa')} {hit.index + 1}
                </button>
              )}
              <button onClick={save}>{t('Descargar perfil', 'Download profile', 'Descarregar perfil')} · CSV</button>
            </div>
          </>
        )}
      </div>
      <Layers p={p} grid={grid} />
    </section>
  )
}
