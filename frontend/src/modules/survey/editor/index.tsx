import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Map as MLMap, MapMouseEvent, MapTouchEvent } from 'maplibre-gl'
import { translate } from '../../../i18n/field'
import { add, commit, dist, formatLngLat, insert, MIN_POINTS, move, nearest, parseLngLat, redo, remove, same, snapTo, start, undo, type History, type LngLat, type Locale, type Mode, type XY } from './core'
import { drop, midpoint, mids, paint } from './layers'
import './editor.css'

export interface EditorProps {
  map: MLMap
  locale: Locale
  mode: Mode
  /** lon/lat */
  points: LngLat[]
  initialHistory?: History
  onChange: (points: LngLat[], history: History) => void
  onFinish: () => void
  onCancel: () => void
  /** reference lines or rings to snap to, lon/lat */
  snap?: LngLat[][]
  active: boolean
}

type Hit = { kind: 'vx' | 'mid'; i: number }
type Drag = Hit & { from: XY; moved: boolean; touch: boolean }
type MapEvent = MapMouseEvent | MapTouchEvent

const media = (q: string) => typeof matchMedia !== 'undefined' && matchMedia(q).matches
const xy = (p: { x: number; y: number }): XY => [p.x, p.y]
const lngLat = (p: { lng: number; lat: number }): LngLat => [p.lng, p.lat]
const isTouch = (e: MapEvent) => e.type.startsWith('touch')
const fingers = (e: MapEvent) => (isTouch(e) ? (e as MapTouchEvent).points.length : 1)

/**
 * Draw and adjust a point, line or polygon on the map. Pointer: click or tap
 * adds, drag moves, the small circles between points insert, the last (line)
 * or first (polygon) point finishes. Keyboard and precision: pan the map under
 * the centre mark and add or move there, or type coordinates. Nothing here
 * moves the camera unless the person asks to see a point.
 */
export default function Editor({ map, locale, mode, points, initialHistory, onChange, onFinish, onCancel, snap, active }: EditorProps) {
  const t = translate(locale)
  const id = 'fa-vx-' + useId().replace(/[^\w-]/g, '')
  const [h, setH] = useState(() => initialHistory && same(initialHistory.present, points) ? initialHistory : start(points))
  const [draft, setDraft] = useState<LngLat[] | null>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [guide, setGuide] = useState<LngLat | null>(null)
  const [snapOn, setSnapOn] = useState(false)
  const [center, setCenter] = useState<LngLat>(() => lngLat(map.getCenter()))
  const [aim, setAim] = useState<XY | null>(null)
  const [aimFocus, setAimFocus] = useState(false)
  const [aimHint, setAimHint] = useState(false)
  // open beside a mouse, folded on a phone where the sheet competes with the map
  const compact = media('(pointer: coarse), (max-width: 700px)')
  const [precise, setPrecise] = useState(!compact)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [said, say] = useState('')
  // finger-sized handles and controls on touch screens, and on hybrids from the first touch
  const [coarse, setCoarse] = useState(compact)
  const hRef = useRef(h)
  hRef.current = h
  const drag = useRef<Drag | null>(null)
  const draftRef = useRef<LngLat[] | null>(null)
  const suppress = useRef(false)

  const n = h.present.length
  const min = MIN_POINTS[mode]
  const missing =
    min - n === 1 ? t('Falta 1 punto para terminar.', 'Add 1 more point to finish.', 'Falta 1 ponto para concluir.') : t(`Faltan ${min - n} puntos para terminar.`, `Add ${min - n} more points to finish.`, `Faltam ${min - n} pontos para concluir.`)
  const word = (k: number) => (mode === 'point' ? t('el punto', 'the point', 'o ponto') : t(`el punto ${k}`, `point ${k}`, `o ponto ${k}`))
  const project = (p: LngLat): XY => xy(map.project(p))

  // Parent edits (or a re-render with the geometry we sent) never duplicate a history step.
  useEffect(() => {
    if (same(points, hRef.current.present)) return
    const next = commit(hRef.current, points.map((p) => [p[0], p[1]]))
    hRef.current = next
    setH(next)
  }, [points])

  const apply = (next: LngLat[], message: string, select: number | null = null) => {
    setSel(select)
    const prev = hRef.current,
      to = commit(prev, next)
    if (to === prev) return
    hRef.current = to
    setH(to)
    onChange(to.present, to)
    say(message)
  }
  const travel = (to: History, message: string) => {
    if (to === hRef.current) return
    hRef.current = to
    setH(to)
    setSel(null)
    onChange(to.present, to)
    say(message)
  }
  const back = () => travel(undo(hRef.current), t('Deshecho', 'Undone', 'Desfeito'))
  const forward = () => travel(redo(hRef.current), t('Rehecho', 'Redone', 'Refeito'))

  const snapped = (pt: XY, ll: LngLat, touch: boolean): LngLat => {
    if (!snapOn || !snap?.length) return ll
    const r = touch ? 20 : 12
    const c = [[-r, -r], [r, r], [-r, r], [r, -r]].map(([dx, dy]) => map.unproject([pt[0] + dx, pt[1] + dy]))
    const box: [number, number, number, number] = [Math.min(...c.map((p) => p.lng)), Math.min(...c.map((p) => p.lat)), Math.max(...c.map((p) => p.lng)), Math.max(...c.map((p) => p.lat))]
    return snapTo(pt, snap, project, r, box) ?? ll
  }
  const hit = (pt: XY, touch: boolean): Hit | null => {
    const pts = hRef.current.present,
      r = touch ? 22 : 10
    const i = nearest(pts.map(project), pt, r)
    if (i >= 0) return { kind: 'vx', i }
    const m = mids(pts, mode, project, coarse ? 64 : 40)
    const k = nearest(m.map((q) => project(q.p)), pt, r - 2)
    return k >= 0 ? { kind: 'mid', i: m[k].at } : null
  }
  const cursor = (c: '' | 'grab' | 'grabbing') => {
    const el = map.getCanvasContainer()
    el.classList.toggle('fa-vx-grab', c === 'grab')
    el.classList.toggle('fa-vx-grabbing', c === 'grabbing')
  }
  const cancelDrag = () => {
    if (!drag.current) return
    drag.current = draftRef.current = null
    setDraft(null)
    cursor('')
  }

  const addAt = (ll: LngLat, pt?: XY, touch = false) => {
    const pts = hRef.current.present
    apply(add(pts, pt ? snapped(pt, ll, touch) : ll, mode), t(`Añadido ${word(pts.length + 1)}`, `Added ${word(pts.length + 1)}`, `Adicionado ${word(pts.length + 1)}`))
  }
  const addCenter = () => {
    const c = map.getCenter()
    addAt(lngLat(c), project(lngLat(c)))
  }
  const moveTo = (i: number, ll: LngLat) => apply(move(hRef.current.present, i, ll), t(`Movido ${word(i + 1)}`, `Moved ${word(i + 1)}`, `Movido ${word(i + 1)}`), i)
  const removeAt = (i: number) => apply(remove(hRef.current.present, i), t(`Eliminado ${word(i + 1)}`, `Deleted ${word(i + 1)}`, `Eliminado ${word(i + 1)}`))
  const show = (p: LngLat) => map.easeTo({ center: p, duration: media('(prefers-reduced-motion: reduce)') ? 0 : 400 })
  const finish = () => {
    if (hRef.current.present.length < min) return say(missing)
    cancelDrag()
    setGuide(null)
    setSel(null)
    onFinish()
  }

  const down = (e: MapEvent) => {
    const touch = isTouch(e)
    suppress.current = false
    if (touch && !coarse) setCoarse(true)
    if (fingers(e) > 1) return cancelDrag()
    if (!touch && (e.originalEvent as MouseEvent).button !== 0) return
    const target = hit(xy(e.point), touch)
    if (!target) return
    // only this gesture: the map keeps panning everywhere else
    e.preventDefault()
    drag.current = { ...target, from: xy(e.point), moved: false, touch }
  }
  const drift = (e: MapEvent) => {
    const d = drag.current,
      pt = xy(e.point)
    if (d) {
      if (fingers(e) > 1) return cancelDrag()
      if (!d.touch && !(e.originalEvent as MouseEvent).buttons) return lift()
      if (!d.moved && dist(d.from, pt) < 4) return
      d.moved = true
      const ll = snapped(pt, lngLat(e.lngLat), d.touch),
        base = hRef.current.present
      const next = d.kind === 'vx' ? move(base, d.i, ll) : insert(base, d.i, ll)
      draftRef.current = next
      setDraft(next)
      setSel(d.i)
      cursor('grabbing')
      return
    }
    if (isTouch(e)) return
    cursor(hit(pt, false) ? 'grab' : '')
    if (mode !== 'point' && hRef.current.present.length) setGuide(lngLat(e.lngLat))
  }
  const lift = () => {
    const d = drag.current,
      next = draftRef.current
    drag.current = draftRef.current = null
    cursor('')
    if (!d?.moved || !next) return
    setDraft(null)
    suppress.current = true
    apply(next, d.kind === 'vx' ? t(`Movido ${word(d.i + 1)}`, `Moved ${word(d.i + 1)}`, `Movido ${word(d.i + 1)}`) : t(`Añadido ${word(d.i + 1)} en el tramo`, `Inserted ${word(d.i + 1)}`, `Inserido ${word(d.i + 1)}`), d.i)
  }
  const click = (e: MapMouseEvent) => {
    // the click that some browsers still send at the end of a drag
    if (suppress.current) {
      suppress.current = false
      return
    }
    const touch = (e.originalEvent as PointerEvent).pointerType === 'touch'
    const pt = xy(e.point),
      pts = hRef.current.present,
      target = hit(pt, touch)
    if (target?.kind === 'vx') {
      const i = target.i
      if ((mode === 'polygon' && i === 0 && pts.length >= 3) || (mode === 'line' && i === pts.length - 1 && pts.length >= 2)) {
        // finishing on the second click of a double click: its dblclick arrives after the editor let go of the map
        if (e.originalEvent.detail > 1) {
          const keep = (ev: MapMouseEvent) => ev.preventDefault()
          map.once('dblclick', keep)
          setTimeout(() => map.off('dblclick', keep), 600)
        }
        return finish()
      }
      setSel(i)
      return say(t(`Elegido ${word(i + 1)}`, `Selected ${word(i + 1)}`, `Escolhido ${word(i + 1)}`))
    }
    if (target?.kind === 'mid') {
      const i = target.i
      return apply(insert(pts, i, midpoint(pts[i - 1], pts[i % pts.length])), t(`Añadido ${word(i + 1)} en el tramo`, `Inserted ${word(i + 1)}`, `Inserido ${word(i + 1)}`), i)
    }
    addAt(lngLat(e.lngLat), pt, touch)
  }
  const keys = (e: KeyboardEvent | ReactKeyboardEvent, onMap: boolean) => {
    const mod = e.ctrlKey || e.metaKey,
      k = e.key.toLowerCase()
    if (mod && k === 'z') (e.shiftKey ? forward : back)()
    else if (mod && k === 'y') forward()
    else if (onMap && k === 'enter' && !mod) addCenter()
    else if ((k === 'delete' || k === 'backspace') && sel != null) removeAt(sel)
    else if (onMap && k === 'escape' && drag.current) cancelDrag()
    else if (onMap && k === 'escape' && sel != null) setSel(null)
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  // Map listeners read the latest render through this ref; they are bound only while editing.
  const act = useRef({ down, drift, lift, click, keys, cancelDrag })
  act.current = { down, drift, lift, click, keys, cancelDrag }

  useEffect(() => {
    if (!active) return
    const a = () => act.current
    const on: [string, (e: never) => void][] = [
      ['mousedown', (e: MapEvent) => a().down(e)],
      ['touchstart', (e: MapEvent) => a().down(e)],
      ['mousemove', (e: MapEvent) => a().drift(e)],
      ['touchmove', (e: MapEvent) => a().drift(e)],
      ['mouseup', () => a().lift()],
      ['touchend', () => a().lift()],
      ['touchcancel', () => a().cancelDrag()],
      ['click', (e: MapMouseEvent) => a().click(e)],
      // a double click finishes on the last point instead of zooming in
      ['dblclick', (e: MapMouseEvent) => e.preventDefault()],
      ['mouseout', () => setGuide(null)],
    ]
    for (const [type, f] of on) map.on(type as 'click', f as never)
    const el = map.getCanvasContainer(),
      canvas = map.getCanvas()
    const key = (e: KeyboardEvent) => a().keys(e, true)
    const focus = () => setAimFocus(canvas.matches(':focus-visible'))
    const blur = () => setAimFocus(false)
    const moved = () => setCenter(lngLat(map.getCenter()))
    el.addEventListener('keydown', key)
    canvas.addEventListener('focus', focus)
    canvas.addEventListener('blur', blur)
    map.on('moveend', moved)
    el.classList.add('fa-vx-on')
    moved()
    return () => {
      for (const [type, f] of on) map.off(type as 'click', f as never)
      el.removeEventListener('keydown', key)
      canvas.removeEventListener('focus', focus)
      canvas.removeEventListener('blur', blur)
      map.off('moveend', moved)
      el.classList.remove('fa-vx-on', 'fa-vx-grab', 'fa-vx-grabbing')
      a().cancelDrag()
      setGuide(null)
      setAimFocus(false)
    }
  }, [active, map])

  const shown = draft ?? h.present
  useEffect(() => {
    const scene = { points: shown, mode, sel, guide: active ? guide : null, active, coarse }
    const draw = () => paint(map, id, scene, (p) => xy(map.project(p)))
    // after a style reload or before the style is ready, add the layers again
    const heal = () => {
      if (!map.getSource(id)) draw()
    }
    draw()
    map.on('styledata', heal)
    // midpoints appear only where a segment is long enough on screen
    if (active) map.on('moveend', draw)
    return () => {
      map.off('styledata', heal)
      map.off('moveend', draw)
    }
  }, [map, id, shown, mode, sel, guide, active, coarse])
  useEffect(() => () => drop(map, id), [map, id])

  // on a phone the mark stays while the precise tools are open: a tap is not a hover
  const aimOn = active && (aimFocus || aimHint || (coarse && precise))
  useEffect(() => {
    if (!aimOn) return
    const place = () => setAim(xy(map.project(map.getCenter())))
    place()
    map.on('move', place)
    map.on('resize', place)
    return () => {
      map.off('move', place)
      map.off('resize', place)
    }
  }, [aimOn, map])

  if (!active) return null

  const how = {
    point: t('Pulsa en el mapa para situar el punto. Arrástralo para ajustarlo.', 'Click or tap the map to place the point. Drag it to adjust it.', 'Clique ou toque no mapa para colocar o ponto. Arraste-o para o ajustar.'),
    line: t('Pulsa en el mapa para añadir puntos y arrastra uno para moverlo. Pulsa el último punto para terminar.', 'Click or tap the map to add points; drag one to move it. Click the last point to finish.', 'Clique ou toque no mapa para adicionar pontos e arraste um para o mover. Toque no último ponto para concluir.'),
    polygon: t('Pulsa en el mapa para añadir los vértices y arrastra uno para moverlo. Pulsa el primero para cerrar la zona.', 'Click or tap the map to add corners; drag one to move it. Click the first corner to close the area.', 'Clique ou toque no mapa para adicionar os vértices e arraste um para o mover. Toque no primeiro para fechar a zona.'),
  }[mode]
  const state =
    n < min ? missing : mode === 'point' ? t('Punto situado. Ya puedes terminar.', 'Point placed. You can finish now.', 'Ponto colocado. Já pode concluir.') : t(`${n} puntos. Ya puedes terminar.`, `${n} points. You can finish now.`, `${n} pontos. Já pode concluir.`)
  const mac = typeof navigator !== 'undefined' && /Mac|iP/.test(navigator.platform)
  const undoKey = mac ? '⌘Z' : 'Ctrl+Z'
  const editing = sel != null && sel < n ? sel : null
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const r = parseLngLat(text)
    if (!r.ok)
      return setError(
        r.reason === 'count'
          ? t('Escribe dos números: latitud y longitud.', 'Type two numbers: latitude and longitude.', 'Escreva dois números: latitude e longitude.')
          : t('Fuera de rango: la latitud va de −85 a 85 y la longitud de −180 a 180.', 'Out of range: latitude goes from −85 to 85 and longitude from −180 to 180.', 'Fora do intervalo: a latitude vai de −85 a 85 e a longitude de −180 a 180.'),
      )
    setError('')
    setText('')
    if (editing != null) moveTo(editing, r.point)
    else addAt(r.point)
    if (!map.getBounds().contains(r.point)) show(r.point)
  }
  const label = { point: t('Punto', 'Point', 'Ponto'), line: t('Puntos de la línea', 'Line points', 'Pontos da linha'), polygon: t('Vértices de la zona', 'Area corners', 'Vértices da zona') }[mode]
  const aimed = (on: boolean) => () => setAimHint(on)
  const panelKeys = (e: ReactKeyboardEvent) => {
    if (!(e.target as HTMLElement).closest('input')) keys(e, false)
  }

  return (
    <div className={coarse ? 'fa-vx coarse' : 'fa-vx'} onPointerDown={(e) => e.pointerType === 'touch' && !coarse && setCoarse(true)} role="group" aria-label={{ point: t('Editar punto', 'Edit point', 'Editar ponto'), line: t('Editar línea', 'Edit line', 'Editar linha'), polygon: t('Editar zona', 'Edit area', 'Editar zona') }[mode]} onKeyDown={panelKeys}>
      <div className="fa-vx-how">
        <p>{how}</p>
        {mode !== 'point' && n >= 2 && <p className="fa-vx-note">{t('Los círculos pequeños entre dos puntos añaden otro en medio.', 'The small circles between two points add one in between.', 'Os círculos pequenos entre dois pontos adicionam outro no meio.')}</p>}
        <p className="fa-vx-state">{state}</p>
      </div>
      <div className="fa-vx-actions">
        <button type="button" onClick={back} disabled={!h.past.length} aria-keyshortcuts={mac ? 'Meta+Z' : 'Control+Z'}>{t('Deshacer', 'Undo', 'Desfazer')}</button>
        <button type="button" onClick={forward} disabled={!h.future.length} aria-keyshortcuts={mac ? 'Meta+Shift+Z' : 'Control+Y'}>{t('Rehacer', 'Redo', 'Refazer')}</button>
        <button type="button" onClick={onCancel}>{t('Cancelar', 'Cancel', 'Cancelar')}</button>
        <button type="button" className="primary" onClick={finish} disabled={n < min}>{t('Terminar', 'Finish', 'Concluir')}</button>
      </div>
      {!!snap?.length && (
        <label className="fa-vx-snap">
          <input type="checkbox" checked={snapOn} onChange={(e) => setSnapOn(e.target.checked)} />
          <span>
            {t('Encajar en las referencias', 'Snap to references', 'Encaixar nas referências')}
            <small>{t('Pega cada punto al vértice o borde más cercano del contorno de referencia.', 'Sticks each point to the nearest corner or edge of the reference outline.', 'Cola cada ponto ao vértice ou borda mais próximo do contorno de referência.')}</small>
          </span>
        </label>
      )}
      <details className="fa-vx-precise" open={precise} onToggle={(e) => setPrecise(e.currentTarget.open)} onPointerEnter={aimed(true)} onPointerLeave={aimed(false)} onFocus={aimed(true)} onBlur={aimed(false)}>
        <summary>{t('Con precisión: centro o coordenadas', 'Precisely: centre or coordinates', 'Com precisão: centro ou coordenadas')}</summary>
        <p className="fa-vx-center">
          <span>{t('Centro del mapa, en la mira', 'Map centre, under the mark', 'Centro do mapa, na mira')}</span>
          <span className="fa-vx-num">{formatLngLat(center, locale)}</span>
        </p>
        <div className="fa-vx-row">
          <button type="button" onClick={addCenter}>{mode === 'point' ? t('Situar el punto en el centro', 'Place the point at the centre', 'Colocar o ponto no centro') : t('Añadir punto en el centro', 'Add point at the centre', 'Adicionar ponto no centro')}</button>
          {editing != null && mode !== 'point' && <button type="button" onClick={() => moveTo(editing, lngLat(map.getCenter()))}>{t(`Mover el ${editing + 1} aquí`, `Move ${editing + 1} here`, `Mover o ${editing + 1} para aqui`)}</button>}
        </div>
        <form onSubmit={submit} noValidate>
          <label htmlFor={id + '-c'}>{t('Coordenadas (latitud, longitud)', 'Coordinates (latitude, longitude)', 'Coordenadas (latitude, longitude)')}</label>
          <div className="fa-vx-field">
            <input id={id + '-c'} value={text} onChange={(e) => setText(e.target.value)} placeholder={locale === 'en' ? '42.36123, -7.10012' : '42,36123 N 7,10012 O'} autoComplete="off" spellCheck={false} aria-invalid={!!error} aria-describedby={error ? id + '-e' : undefined} />
            <button type="submit">{editing != null && mode !== 'point' ? t(`Mover el ${editing + 1}`, `Move ${editing + 1}`, `Mover o ${editing + 1}`) : mode === 'point' ? t('Situar', 'Place', 'Colocar') : t('Añadir', 'Add', 'Adicionar')}</button>
          </div>
          {error && <p className="fa-vx-error" id={id + '-e'} role="alert">{error}</p>}
        </form>
        {!coarse && <p className="fa-vx-note">{t(`En el mapa: las flechas lo mueven, Intro añade en el centro, Supr borra el punto elegido y ${undoKey} deshace.`, `On the map: arrows pan, Enter adds at the centre, Delete removes the chosen point and ${undoKey} undoes.`, `No mapa: as setas movem-no, Enter adiciona no centro, Delete apaga o ponto escolhido e ${undoKey} desfaz.`)}</p>}
      </details>
      {n > 0 && (
        <section className="fa-vx-list">
          <h4>
            {label}
            <small>{mode === 'point' ? '' : t('Pulsa uno para elegirlo', 'Tap one to choose it', 'Toque num para o escolher')}</small>
          </h4>
          <ol>
            {h.present.map((p, i) => (
              <li key={i}>
                <button type="button" aria-pressed={editing === i} onClick={() => setSel(editing === i ? null : i)}>
                  {mode !== 'point' && <b>{i + 1}</b>}
                  <span className="fa-vx-num">{formatLngLat(p, locale)}</span>
                </button>
              </li>
            ))}
          </ol>
          {(editing != null || mode === 'point') && (
            <div className="fa-vx-selected">
              <button type="button" onClick={() => show(h.present[editing ?? 0])}>{t('Ver en el mapa', 'Show on map', 'Ver no mapa')}</button>
              {editing != null && (mode !== 'point' || n > min) && <button type="button" onClick={() => removeAt(editing)}>{t(`Eliminar el ${editing + 1}`, `Delete ${editing + 1}`, `Eliminar o ${editing + 1}`)}</button>}
            </div>
          )}
        </section>
      )}
      <p className="sr-only" aria-live="polite">{said}</p>
      {aimOn && aim && createPortal(<Aim at={aim} />, map.getContainer())}
    </div>
  )
}

/** The centre mark: a gap at the exact point so the ground under it stays visible. */
function Aim({ at }: { at: XY }) {
  const arms = 'M14 1V10M14 18V27M1 14H10M18 14H27'
  return (
    <svg className="fa-vx-aim" width="28" height="28" viewBox="0 0 28 28" style={{ left: at[0], top: at[1] }} aria-hidden="true">
      <path d={arms} stroke="#f7f5f1" strokeWidth="4" />
      <path d={arms} stroke="#26231f" strokeWidth="1.5" />
    </svg>
  )
}
