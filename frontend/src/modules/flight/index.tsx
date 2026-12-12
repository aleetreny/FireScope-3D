import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Box, Entry, Point } from '../../atlas/data'
import type { Engine } from '../../atlas/map/engine'
import { Icon } from '../../components/Icon'
import { route, type Route } from './route'
import { inspect, type Playback } from './player'
import './style.css'

interface Props {
  engine: Engine
  entry: Entry
  frame: Box
  locale: 'es' | 'en' | 'pt'
  onClose: () => void
  rings?: Point[][]
  phone: boolean
}

const copy = {
  es: {
    name: 'Vuelo virtual', note: 'Recorrido del mapa en pausa. El vuelo no reproduce vídeo ni imágenes históricas de satélite y no predice la evolución del incendio.',
    overview: 'Vista general', edge: 'Sector', site: 'Ubicación', reverse: 'Otro ángulo', overhead: 'Vista cenital',
    flat: 'Relieve no disponible o desactivado', prev: 'Vista anterior', next: 'Vista siguiente', close: 'Salir del vuelo',
    play: 'Continuar vuelo', pause: 'Pausar vuelo', again: 'Repetir vuelo', home: 'Volver al inicio',
  },
  en: {
    name: 'Virtual flight', note: 'Map tour with the clock paused. The flight does not replay footage or historical satellite images or predict fire spread.',
    overview: 'Overview', edge: 'Sector', site: 'Location', reverse: 'Another angle', overhead: 'Overhead',
    flat: 'Terrain unavailable or off', prev: 'Previous view', next: 'Next view', close: 'Exit flight',
    play: 'Resume flight', pause: 'Pause flight', again: 'Replay flight', home: 'Back to start',
  },
  pt: {
    name: 'Voo virtual', note: 'Percurso no mapa em pausa. O voo não reproduz vídeo nem imagens históricas de satélite e não prevê a evolução do incêndio.',
    overview: 'Vista geral', edge: 'Setor', site: 'Localização', reverse: 'Outro ângulo', overhead: 'Vista de cima',
    flat: 'Relevo indisponível ou desligado', prev: 'Vista anterior', next: 'Vista seguinte', close: 'Sair do voo',
    play: 'Retomar voo', pause: 'Pausar voo', again: 'Repetir voo', home: 'Voltar ao início',
  },
}

/** A north-up thumbnail of just this step. The marker is separate so the
 * potentially large geometry is rasterised only once per flight. */
function Locator({ path, marker }: { path: Route; marker?: Point }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [w, s, e, n] = path.box
  const [x, y] = useMemo(() => {
    const scale = Math.min(30 / (e - w), 26 / (n - s))
    return [(v: number) => 19 + (v - (w + e) / 2) * scale, (v: number) => 17 - (v - (s + n) / 2) * scale]
  }, [w, s, e, n])
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    ctx.setTransform(3, 0, 0, 3, 0, 0)
    ctx.clearRect(0, 0, 38, 34)
    ctx.beginPath()
    for (const ring of path.rings) {
      ctx.moveTo(x(ring[0][0]), y(ring[0][1]))
      for (const [lon, lat] of ring) ctx.lineTo(x(lon), y(lat))
      ctx.closePath()
    }
    ctx.fillStyle = '#ea7a2c99'
    ctx.fill('evenodd')
    ctx.strokeStyle = '#ffcc82'
    ctx.lineWidth = 1
    ctx.stroke()
  }, [path, x, y])
  return (
    <div className="fa-flight-locator" aria-hidden="true">
      {path.rings.length ? <canvas width="114" height="102" ref={canvas} /> : <Icon name="pin" size={21} />}
      {marker && <i style={{ left: x(marker[0]), top: y(marker[1]) }} />}
    </div>
  )
}

export default function Flight({ engine, entry, frame, locale, onClose, rings, phone }: Props) {
  const text = copy[locale]
  const lon = Number.isFinite(entry.lon) ? entry.lon : (frame[0] + frame[2]) / 2
  const lat = Number.isFinite(entry.lat) ? entry.lat : (frame[1] + frame[3]) / 2
  const visible = rings?.length ? rings : undefined
  const path = useMemo(() => route([lon, lat], visible), [lon, lat, visible])
  const [state, update] = useState<Playback>({ index: 0, playing: false, reduced: false, terrain: false, finished: false })
  const bar = useRef<HTMLDivElement>(null)
  const player = useRef<ReturnType<typeof inspect> | null>(null)
  const compact = useRef(phone)
  useLayoutEffect(() => { compact.current = phone }, [phone])
  useLayoutEffect(() => {
    const flight = inspect(engine, path, () => compact.current, update)
    player.current = flight
    bar.current?.focus({ preventScroll: true })
    return () => {
      player.current = null
      flight.destroy()
    }
  }, [engine, entry.id, path])
  useLayoutEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return
      const target = e.target
      if (target instanceof Element && target.closest('input,select,textarea,[contenteditable],a,summary,[role="slider"],[role="dialog"],.fa-tool-body')) return
      if (e.key !== 'Escape' && target instanceof Element && target.closest('button') && (!bar.current?.contains(target) || e.key === ' ')) return
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft' || e.key === ',') player.current?.step(-1)
      else if (e.key === 'ArrowRight' || e.key === '.') player.current?.step(1)
      else if (e.key === ' ') {
        if (!e.repeat) player.current?.toggle()
      } else return
      // The case clock also listens for Space, comma, period and the arrows.
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    engine.map.on('remove', onClose)
    return () => {
      window.removeEventListener('keydown', key, true)
      engine.map.off('remove', onClose)
    }
  }, [engine, onClose])

  const index = Math.min(state.index, path.stops.length - 1)
  const stop = path.stops[index]
  const sectors = locale === 'en' ? ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] : ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO']
  const view = stop.view === 'reverse' && !state.terrain ? text.site : text[stop.view]
  const last = index === path.stops.length - 1
  const action = state.reduced ? text.home : state.playing ? text.pause : state.finished ? text.again : text.play
  const description = state.terrain ? text.note : text.flat + '. ' + text.note
  return (
    <div ref={bar} className={'fa-flight' + (phone ? ' compact' : '')} role="group" lang={locale}
      aria-label={text.name} aria-description={description} tabIndex={-1}>
      <Locator path={path} marker={stop.marker} />
      <div className="fa-flight-view" title={description} aria-live="polite" aria-atomic="true">
        <span>{text.name} <small>{index + 1}/{path.stops.length}</small></span>
        <strong>{view}{stop.sector != null && ' ' + sectors[stop.sector]}{!state.terrain && ' · 2D'}</strong>
      </div>
      <button type="button" disabled={!index} aria-label={text.prev} title={text.prev} onClick={() => player.current?.step(-1)}>
        <Icon name="prev" size={16} />
      </button>
      <button type="button" className="fa-flight-play" aria-label={action} title={action} onClick={() => player.current?.toggle()}>
        <Icon name={state.reduced ? 'target' : state.playing ? 'pause' : 'play'} size={17} />
      </button>
      <button type="button" disabled={last} aria-label={text.next} title={text.next} onClick={() => player.current?.step(1)}>
        <Icon name="step" size={16} />
      </button>
      <button type="button" aria-label={text.close} title={text.close + ' (Esc)'} onClick={onClose}>
        <Icon name="x" size={18} />
      </button>
    </div>
  )
}
