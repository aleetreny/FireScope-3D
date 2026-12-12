import { useEffect, useMemo, useState } from 'react'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import { translate } from '../../i18n/field'
import { ramps, terrainCanvas, themes, type Grid, type Theme } from './terrain'

type Props = CaseToolsProps & { images?: Partial<Record<'surface' | 'after' | 'land' | 'dnbr', string>> }
function TerrainLayer({
  map,
  grid,
  theme,
  on,
  opacity,
}: {
  map: Props['engine']['map']
  grid: Grid
  theme: Theme
  on: boolean
  opacity: number
}) {
  const id = 'twin-' + theme
  useEffect(() => {
    if (!on) return
    const [w, s, e, n] = grid.box
    const canvas = terrainCanvas(grid, theme)
    map.addSource(id, {
      type: 'canvas',
      canvas,
      animate: false,
      coordinates: [
        [w, n],
        [e, n],
        [e, s],
        [w, s],
      ],
    })
    map.addLayer(
      { id, type: 'raster', source: id, paint: { 'raster-resampling': 'nearest', 'raster-fade-duration': 0 } },
      'case-missing',
    )
    return () => {
      if (map.getLayer(id)) map.removeLayer(id)
      if (map.getSource(id)) map.removeSource(id)
    }
  }, [grid, map, id, theme, on])
  useEffect(() => {
    if (on && map.getLayer(id)) map.setPaintProperty(id, 'raster-opacity', opacity)
  }, [map, id, opacity, on])
  return null
}

export function Layers({ p, grid }: { p: Props; grid?: Grid | null }) {
  const { engine, steps, step, clockMs, layers, setLayer, locale, analysis, images } = p
  const t = translate(locale)
  const [custom, setCustom] = useState<Record<string, { on: boolean; opacity: number }>>({})
  const [, update] = useState(0)
  useEffect(() => {
    const refresh = () => update((n) => n + 1)
    engine.map.on('idle', refresh)
    return () => {
      engine.map.off('idle', refresh)
    }
  }, [engine])
  const end = step >= 0 && step === steps.length - 1
  const data = steps[step],
    dem = engine.status.terrain !== 'off'
  const dates = analysis?.image?.date
  const scene = dates && Date.parse(dates) <= clockMs
  const later = t('Al final de la secuencia', 'At sequence end', 'No fim da sequência')
  const missing = t('Sin datos', 'No data', 'Sem dados')
  const info = t('Opacidad', 'Opacity', 'Opacidade')
  const [low, high] = useMemo(
    () => [grid?.values.reduce((a, b) => Math.min(a, b)), grid?.values.reduce((a, b) => Math.max(a, b))],
    [grid],
  )
  const terrain = t('Elevación', 'Elevation', 'Elevação')
  const unavailable = t('Sin datos en este paso', 'No data at this step', 'Sem dados neste passo')
  const themeHelp = {
    height: low != null && high != null ? low + ' – ' + high + ' m' : '',
    slope: '0 · 5 · 15 · 25 · 35°+',
    aspect: t('N · E · S · O  ≥1°', 'N · E · S · W  ≥1°', 'N · E · S · O  ≥1°'),
    contours: t('Celdas que cruzan múltiplos de 100 m', 'Cells crossing 100 m levels', 'Células que cruzam níveis de 100 m'),
  }
  const titles = {
    height: terrain,
    slope: t('Pendiente', 'Slope', 'Declive'),
    aspect: t('Orientación', 'Aspect', 'Exposição'),
    contours: t('Bandas de cota', 'Elevation bands', 'Faixas de cota'),
  }
  function row(key: string, name: string, available: boolean, swatch: string, slider = true, help = '', reason = missing) {
    const theme = themes.find((id) => id === key)
    const state = theme ? (custom[key] ?? { on: false, opacity: 0.65 }) : layers[key]
    const on = available && state.on
    const change = (enabled: boolean, opacity = state.opacity) => {
      if (theme) setCustom((prev) => ({ ...prev, [key]: { on: enabled, opacity } }))
      else setLayer(key, enabled, opacity)
    }
    return (
      <div className="ft-layer" key={key}>
        {theme && grid && <TerrainLayer map={engine.map} grid={grid} theme={theme} on={on} opacity={state.opacity} />}
        <label>
          <input type="checkbox" checked={on} disabled={!available} onChange={() => change(!on)} />
          <span className="ft-swatch" style={{ background: swatch }} />
          <span>
            {name}
            {(!available || (help && !(theme && on && theme !== 'contours'))) && <small>{!available ? reason : help}</small>}
          </span>
        </label>
        {slider && on && (
          <input
            type="range"
            aria-label={info + ' · ' + name}
            min={0}
            max={1}
            step={0.05}
            value={state.opacity}
            onChange={(e) => change(true, +e.target.value)}
          />
        )}
        {theme && on && theme !== 'contours' && (
          <div className="ft-legend">
            {ramps[theme].map((color, i) => (
              <small key={color}>
                <i style={{ background: color }} />
                {theme === 'height'
                  ? Math.round(low! + ((high! - low!) * i) / 5) + '+'
                  : theme === 'slope'
                    ? [0, 5, 15, 25, 35][i] + '°+'
                    : ['N', 'E', 'S', locale === 'en' ? 'W' : 'O'][i]}
              </small>
            ))}
          </div>
        )}
      </div>
    )
  }
  const masked = layers.fx.on
  const vector = !!data?.rings.length
  return (
    <>
      <div className="ft-block">
        <h3>{t('Relieve', 'Terrain', 'Terreno')}</h3>
        {row('terrain', t('Relieve 3D', '3D terrain', 'Terreno 3D'), dem, '#927b57', false)}
        {row('hills', t('Sombreado', 'Hillshade', 'Sombreado'), dem, '#514635')}
        {themes.map((id) =>
          row(
            id,
            titles[id],
            !!grid,
            ramps[id].length > 1 ? 'linear-gradient(90deg,' + ramps[id].join(',') + ')' : ramps[id][0],
            true,
            themeHelp[id],
            grid === undefined ? '…' : missing,
          ),
        )}
        {grid && (
          <small>
            AWS Terrain Tiles · {grid.width} × {grid.height} · {t('malla del caso', 'case grid', 'grelha do caso')}
          </small>
        )}
      </div>
      <div className="ft-block">
        <h3>{t('Evidencia', 'Evidence', 'Evidência')}</h3>
        {masked && (
          <button onClick={() => setLayer('fx', false)}>
            {t('Quitar fuego ilustrado', 'Turn off illustrated fire', 'Desligar fogo ilustrado')}
          </button>
        )}
        {row('scar', t('Área cartografiada', 'Mapped area', 'Área cartografada'), !!data, '#ad3919', true, '', unavailable)}
        {row(
          'front',
          t('Borde actual', 'Current outline', 'Limite atual'),
          !!data && steps.length > 1,
          '#ff892d',
          false,
          '',
          unavailable,
        )}
        {row(
          'iso',
          t('Bordes anteriores', 'Earlier outlines', 'Limites anteriores'),
          vector && step > 0,
          '#ffda93',
          false,
          '',
          unavailable,
        )}
        {row(
          'missing',
          t('Sin observar', 'Unobserved', 'Sem observação'),
          !!data?.missing?.length,
          '#8f8983',
          false,
          '',
          unavailable,
        )}
        {row(
          'fire',
          t('Focos FIRMS', 'FIRMS detections', 'Focos FIRMS'),
          p.hotspots.some(
            (h) =>
              Date.parse(h.time) <= clockMs && (p.entry.collection !== 'gofer' || clockMs - Date.parse(h.time) <= 64800000),
          ),
          '#f04420',
          false,
          '',
          unavailable,
        )}
      </div>
      <div className="ft-block">
        <h3>{t('Contexto', 'Context', 'Contexto')}</h3>
        {row('labels', t('Topónimos', 'Place names', 'Topónimos'), engine.status.vector !== 'fallback', '#403934', false)}
        {row('sat', 'EOX · 2016', engine.base === 'satellite' && engine.status.imagery !== 'fallback', '#72875f')}
        {row(
          'surface',
          t('Referencia', 'Reference', 'Referência'),
          !!images?.surface && (!!scene || end),
          '#7f9e6b',
          true,
          dates,
          images?.surface ? later : missing,
        )}
        {row('land', 'WorldCover · 2021', !!images?.land, '#c09b36')}
        {row(
          'after',
          t('Imagen posterior', 'After image', 'Imagem posterior'),
          !!images?.after && end,
          '#855f46',
          true,
          analysis?.after?.date,
          images?.after ? later : missing,
        )}
        {row(
          'dnbr',
          'dNBR',
          !!images?.dnbr && end,
          'linear-gradient(90deg,#369269,#ffc535,#9e2912)',
          true,
          t('Cambio espectral', 'Spectral change', 'Alteração espectral'),
          images?.dnbr ? later : missing,
        )}
      </div>
    </>
  )
}
