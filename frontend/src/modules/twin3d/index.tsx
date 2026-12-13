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
          <small>
            {vertices.length}/64 {t('puntos', 'points', 'pontos')}
          </small>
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
            <button onClick={() => add(map.getCenter().wrap().toArray())}>{t('+ Centro del mapa', '+ Map centre', '+ Centro do mapa')}</button>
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
              'Traza una línea para ver cuánto sube y baja el terreno y cuándo entró cada punto en los mapas. Marca dos o más puntos en el mapa, o mueve el mapa y añade su centro.',
              'Draw a line to see how the ground rises and falls and when each point entered the maps. Mark two or more points on the map, or pan and add the map centre.',
              'Trace uma linha para ver quanto sobe e desce o terreno e quando cada ponto entrou nos mapas. Marque dois ou mais pontos no mapa, ou mova o mapa e adicione o centro.',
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
                {t('Altitud', 'Elevation', 'Altitude')} {Math.floor(low)} – {Math.ceil(high)} m · {source} · {heights.length}/
                {samples.length}
              </small>
            )}
            {covered < total && (
              <p role="status">
                {t(
                  'Faltan altitudes en parte de la línea. Los totales no cuentan esos tramos.',
                  'Elevations are missing along part of the line. Totals leave those stretches out.',
                  'Faltam altitudes em parte da linha. Os totais não contam esses troços.',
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
                {t('Desde el inicio', 'From the start', 'Desde o início')}
                <b>{fmt(current.metres)} m</b>
              </span>
              <span>
                {t('Altitud', 'Elevation', 'Altitude')}
                <b>{fmt(current.z)} m</b>
              </span>
              <span>
                {t('Pendiente', 'Slope', 'Declive')}
                <b>{fmt(current.slope)}°</b>
              </span>
            </div>
            <small>{current.point.map((n) => n.toFixed(5)).join(', ')} · WGS 84</small>
            <strong>{t('Cuándo entra este punto en los mapas', 'When this point enters the maps', 'Quando este ponto entra nos mapas')}</strong>
            <p className="ft-readout">
              {!vector
                ? t('Sin varios mapas con contorno', 'No sequence of outlines', 'Sem vários mapas com contorno')
                : hit.first
                  ? (hit.lower ? utc(hit.lower) : '?') + ' → ' + utc(hit.first)
                  : t('Fuera de los mapas hasta este momento', 'Outside the maps up to this time', 'Fora dos mapas até este momento')}
            </p>
            <small>
              {hit.source} {hit.quality}{' '}
              {hit.gaps > 0 && t('Mapas que no cubrían este punto', 'Maps that did not cover this point', 'Mapas que não cobriam este ponto') + ' · ' + hit.gaps}
            </small>
            <p>
              {t(
                'Mueve el control para recorrer la línea. En rojo, lo que ya estaba dentro de algún mapa. Las dos horas son las del último mapa sin el punto y el primero que lo incluye: no fechan el paso del fuego ni garantizan que antes se observara la zona.',
                'Move the slider along the line. Red marks what was already inside a map. The two times are the last map without the point and the first that includes it: they do not date the fire’s arrival or guarantee earlier coverage.',
                'Mova o controlo para percorrer a linha. A vermelho, o que já estava dentro de algum mapa. As duas horas são as do último mapa sem o ponto e do primeiro que o inclui: não datam a chegada do fogo nem garantem cobertura anterior.',
              )}
            </p>
            <details>
              <summary>{t('Cómo se mide', 'How to read the profile', 'Como ler o perfil')}</summary>
              <p>
                {grid
                  ? t(
                      'Altitud interpolada (bilineal) entre los cuatro puntos vecinos de la malla, sin exagerar el relieve.',
                      'Elevation interpolated (bilinear) between the four adjacent grid points, without exaggeration.',
                      'Altitude interpolada (bilinear) entre os quatro pontos vizinhos da grelha, sem exagerar o relevo.',
                    )
                  : t(
                      'Se usa el relieve ya dibujado en el mapa (teselas DEM), descontando la exageración. Su detalle cambia con el zoom.',
                      'Uses the terrain already drawn on the map (DEM tiles), with exaggeration removed. Its detail varies with zoom.',
                      'Usa o relevo já desenhado no mapa (mosaicos DEM), descontando o exagero. O detalhe varia com o zoom.',
                    )}
              </p>
              <p>
                {t(
                  'La pendiente se mide desde la muestra anterior. Las horas son las de captura de cada mapa. «?» indica que no hay un mapa anterior sin el punto.',
                  'Slope is measured from the previous sample. Times are when each map was captured. “?” means there is no earlier map without the point.',
                  'O declive mede-se desde a amostra anterior. As horas são as de captura de cada mapa. «?» indica que não há um mapa anterior sem o ponto.',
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
