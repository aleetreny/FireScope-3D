import { useEffect, useMemo, useState } from 'react'
import { LngLat } from 'maplibre-gl'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import type { Point } from '../../atlas/data'
import { translate, number, utc } from '../../i18n/field'
import { fieldTime } from '../proTools/records'
import { known } from '../survey/support'
import type { Grid } from './terrain'
import { gradient } from '../survey/geometry'
import { gridSpacing, elevation, gridLabel } from './terrain'
import { measure, observation, physicalHeight, trace } from './profile'
import { csv, download } from './shared'
import { useOverlay } from './overlay'
import './field.css'

export default function Profile({p,vertices,grid}:{p: CaseToolsProps; vertices:Point[]; grid?:Grid|null}) {
  const {
    engine: { map },
    locale,
    step,
    steps,
    clockMs,
  } = p
  const t = translate(locale)
  const [pos, select] = useState(0)
  const [revision, refresh] = useState(0)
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

  const path = useMemo(() => {
    if (!grid) return trace(vertices)
    return trace(vertices, gridSpacing(grid))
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
  const seen = useMemo(()=>new Set(known(p)),[p.knownSteps,steps,step,clockMs]) // eslint-disable-line react-hooks/exhaustive-deps
  const eligible = vector ? Math.max(-1,...seen) : -1
  const cutoff = steps.slice(0, eligible + 1).reduce((latest, s) => {
    const when = Date.parse(s.time)
    return when <= clockMs ? Math.max(when, latest) : latest
  }, -Infinity)
  const hits = useMemo(() => path.map((s) => observation(s.point, steps, eligible, cutoff, seen)), [path, steps, eligible, cutoff, seen])
  const idx = Math.min(pos, samples.length - 1),
    current = samples[idx],
    hit = hits[idx]
  const features = useMemo(() => {
    const points: GeoJSON.Feature[] = []
    if (path[idx])
      points.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: path[idx].point },
        properties: { cursor: true },
      })
    return points
  }, [path, idx])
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
  const source = grid ? gridLabel(grid) : 'MapLibre DEM'
  function save() {
    const rows = samples.map((s, i) => [
      p.entry.id,
      fieldTime(p),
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
      grid ? gradient(grid,s.point)?.aspect : null,
      'WGS84',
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
          'downslope_azimuth_deg',
          'ellipsoid',
        ],
        ...rows,
      ]),
      'text/csv;charset=utf-8',
    )
  }
  const aspect=grid&&current?gradient(grid,current.point)?.aspect:null
  const cursor = t('Distancia sobre el perfil', 'Distance along profile', 'Distância no perfil')
  return (
    <div className="ft-block">
        {current && (
          <>
            {covered + 1e-4 < total && (
              <p role="status">
                {t(
                  'Faltan altitudes en parte de la línea. Los totales no cuentan esos tramos.',
                  'Elevations are missing along part of the line. Totals leave those stretches out.',
                  'Faltam altitudes em parte da linha. Os totais não contam esses troços.',
                )}
              </p>
            )}
            <div className="ft-metrics">
              <span>
                {t('Distancia', 'Distance', 'Distância')}
                <b>{fmt(total)} m</b>
              </span>
              <span>
                {t('Subida', 'Ascent', 'Subida')}
                <b>{covered>0?fmt(ascent)+' m':'—'}</b>
              </span>
              <span>
                {t('Bajada', 'Descent', 'Descida')}
                <b>{covered>0?fmt(descent)+' m':'—'}</b>
              </span>
            </div>
            {heights.length > 0 && (
              <small>
                {t('Altitud', 'Elevation', 'Altitude')} {Math.floor(low)} – {Math.ceil(high)} m · {source} · {heights.length}/
                {samples.length}
              </small>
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
            {covered + 1e-4 < total && (
              <p role="status">
                {t(
                  'Faltan altitudes en parte de la línea. Los totales no cuentan esos tramos.',
                  'Elevations are missing along part of the line. Totals leave those stretches out.',
                  'Faltam altitudes em parte da linha. Os totais não contam esses troços.',
                )}
              </p>
            )}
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
                <b>{current.slope==null ? (idx===0?t('Inicio','Start','Início'):'—') : fmt(current.slope)+'°'}</b>
              </span>
            </div>
            <small>{current.point[1].toFixed(5)}, {current.point[0].toFixed(5)} · WGS 84</small>
            <small>{t('Orientación de la ladera','Downslope bearing','Orientação da encosta')} · {aspect==null?'—':fmt(aspect)+'° '+t('desde el norte','from north','a partir do norte')}</small>
            {vector && <><strong>{t('Cuándo entra este punto en los mapas', 'When this point enters the maps', 'Quando este ponto entra nos mapas')}</strong>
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
            </p></>}
            {!vector && <p>{t('Recorre la línea con el control. La pendiente mide el tramo desde la muestra anterior.', 'Move the slider along the line. Slope is measured from the previous sample.', 'Percorra a linha com o controlo. O declive mede-se desde a amostra anterior.')}</p>}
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
              {vector && <p>
                {t(
                  'La pendiente se mide desde la muestra anterior. Las horas son las de captura de cada mapa. «?» indica que no hay un mapa anterior sin el punto.',
                  'Slope is measured from the previous sample. Times are when each map was captured. “?” means there is no earlier map without the point.',
                  'O declive mede-se desde a amostra anterior. As horas são as de captura de cada mapa. «?» indica que não há um mapa anterior sem o ponto.',
                )}
              </p>}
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

  )
}
