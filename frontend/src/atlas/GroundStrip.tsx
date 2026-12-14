import { useEffect, useMemo, useRef, useState } from 'react'
import { LngLat, type MapMouseEvent } from 'maplibre-gl'
import type { Locale } from '../contracts/atlasV2'
import pin from '../../../infra/data-base.json'
import { translate, number } from '../i18n/field'
import { physicalHeight } from '../modules/twin3d/profile'
import { distance } from '../modules/twin3d/terrain'
import { unzip, type Box, type Entry, type EffisProfile, type Point } from './data'
import type { Engine } from './map/engine'
import { PASS_EDITION, thermalMinutes, type ThermalMinute } from './passes'
import { busiestMinute, type PassFocus } from './brief'
import './ground-strip.css'

type Props = { onFocus: (focus?:PassFocus) => void; engine: Engine; entry: Entry; frame: Box; locale: Locale; profile?: EffisProfile; phone: boolean; fireOn: boolean }

// West-to-east through the middle of the displayed extent. This is a transect,
// not a measure of the area inside the perimeter. Ignore missing DEM samples.
function CrossSection({ engine, frame, locale }: Pick<Props, 'engine'|'frame'|'locale'>) {
  const t = translate(locale)
  const [samples, update] = useState<(number | null)[]>([])
  const [cursor, inspect] = useState<number>()
  const line = useMemo(() => {
    const [w, s, e, n] = frame
    return Array.from({ length: 65 }, (_, i): Point => [w + (e - w) * i / 64, (s + n) / 2])
  }, [frame])
  useEffect(() => {
    const map = engine.map
    let timer = 0
    const sample = () => {
      timer = 0
      const terrain = map.terrain
      const next = line.map(pt => terrain && engine.status.terrain === 'ok'
        ? physicalHeight(terrain.getDrawnElevationForLngLat(LngLat.convert(pt), true), terrain.exaggeration)
        : null)
      update(old => old.length === next.length && old.every((h, i) => h === next[i]) ? old : next)
    }
    const later = () => { if (!timer) timer = window.setTimeout(sample, 160) }
    const loaded = (e: {sourceId?: string}) => { if (e.sourceId === 'dem') later() }
    map.on('sourcedata', loaded)
    map.on('moveend', later)
    map.on('terrain', later)
    map.on('idle', later)
    later()
    return () => {
      clearTimeout(timer)
      map.off('sourcedata', loaded)
      map.off('moveend', later)
      map.off('terrain', later)
      map.off('idle', later)
    }
  }, [line, engine])
  useEffect(() => {
    if (cursor == null || samples[cursor] == null) return
    const m = document.createElement('span')
    m.className = 'fg-pin'
    const remove = engine.marker(m, line[cursor])
    return () => { remove() }
  }, [cursor, samples, line, engine])
  const z = samples.filter((v): v is number => v != null)
  const low = Math.min(...z), high = Math.max(...z)
  const y = (v: number) => 33 - 29 * (v - low) / Math.max(1, high - low)
  const span = distance(line[0], line[64])
  const length = span < 1000 ? number(locale, span, 0) + ' m' : number(locale, span / 1000, 1) + ' km'
  const title = t('Perfil O–E', 'W–E profile', 'Perfil O–E')
  const active = cursor != null ? samples[cursor] : null
  return <div className="fg-trace" title={t('Centro de la vista inicial. Altura sin exageración.', 'Midline of the initial extent. Physical heights without exaggeration.', 'Centro da vista inicial. Altura sem exagero.')}>
    <div className="fg-title"><b>{title} · {length}</b><span>{active != null ? number(locale, active, 0) + ' m' :
      z.length >= 2 ? number(locale, low, 0) + '–' + number(locale, high, 0) + ' m' : ''}</span></div>
    {z.length >= 2 ? <div className="fg-chart">
      <svg viewBox="0 0 320 36" preserveAspectRatio="none" aria-hidden="true">
        <path d={samples.map((h, i) => h == null ? '' : (samples[i-1] == null ? 'M' : 'L') + i*5 + ' ' + y(h)).join(' ')}
          fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
        {cursor != null && active != null && <line x1={cursor*5} x2={cursor*5} y1="0" y2="36" stroke="var(--red)" />}
      </svg>
      <input type="range" min="0" max="64" value={cursor ?? 32} aria-label={title} aria-valuetext={active != null ? number(locale, active, 0) + ' m' : '—'}
        onChange={e => inspect(+e.target.value)} onPointerMove={e => {
          const rect = e.currentTarget.getBoundingClientRect()
          inspect(Math.max(0, Math.min(64, Math.round(64 * (e.clientX - rect.left) / rect.width))))
        }} onFocus={() => inspect(32)} onBlur={() => inspect(undefined)} onPointerLeave={() => inspect(undefined)} />
    </div> : <span>{t('Sin muestras de relieve en esta vista', 'No elevation samples in this view', 'Sem amostras de relevo nesta vista')}</span>}
  </div>
}

async function readPasses(id: number, profile: EffisProfile, signal: AbortSignal) {
  const name = String(id % 512) + '.json.gz'
  // The optional observation positions have their own immutable edition.
  // The offline core only includes daily counts and never fabricates points.
  const path = new URL('../' + PASS_EDITION + '/atlas/passes/' + name, import.meta.env.VITE_DATA_BASE || pin.base)
  const r = await fetch(path, { signal })
  if (!r.ok) throw Error('FIRMS ' + r.status)
  const raw = JSON.parse(new TextDecoder().decode(await unzip(await r.arrayBuffer())))
  return thermalMinutes(raw[String(id)], profile)
}

function Passes({ engine, profile, id, locale, fireOn, onFocus }: Pick<Props, 'engine'|'locale'|'fireOn'|'onFocus'> & {profile: EffisProfile; id: number}) {
  const t = translate(locale)
  const [list, load] = useState<ThermalMinute[]>()
  const readout = useRef<HTMLElement>(null)
  const [error, fail] = useState(false)
  const [retry, again] = useState(0)
  const [position, move] = useState(0)
  const [playing, run] = useState(false)
  useEffect(() => {
    const c = new AbortController()
    fail(false)
    readPasses(id, profile, c.signal).then(minutes => {
      if (c.signal.aborted) return
      move(minutes.length - 1)
      load(minutes)
    }).catch(() => { if (!c.signal.aborted) fail(true) })
    return () => c.abort()
  }, [id, profile, retry])
  useEffect(() => {
    if (!list) return
    const focus = busiestMinute(list)
    if (!focus) return
    onFocus({ ...focus, pixels: list.flatMap(m=>m.pixels), inspect: () => {
      run(false)
      move(focus.position)
      // Even if this is the only minute, land on the measurements below the map.
      readout.current?.focus({preventScroll:true})
      readout.current?.scrollIntoView({block:'nearest'})
    } })
    return () => onFocus()
  }, [list,onFocus])
  const current = list?.[position]
  const [selected, choose] = useState<number>()
  useEffect(() => {
    choose(undefined)
    if (!current || !fireOn) return
    const { map } = engine
    function hit({point}: MapMouseEvent) {
      if (!map.getLayer('case-fire') || map.getContainer().closest('.fa-main')?.querySelector('.fa-flight,.fa-tool-body')) return
      const {x,y} = point
      const hits = map.queryRenderedFeatures([[x-8,y-8],[x+8,y+8]], {layers:['case-fire']})
      let best = Infinity
      let index: number | undefined
      for (const f of hits) {
        const i = Number(f.properties?.i)
        const p = current?.pixels[i]
        if (!p || f.properties?.time !== p.time) continue // old tile during minute change
        const delta = map.project([p.lon,p.lat]).dist(point)
        if (delta < best) { best = delta; index = i }
      }
      choose(index)
      if (index != null) {
        run(false)
        readout.current?.focus({preventScroll:true})
        readout.current?.scrollIntoView({block:'nearest'})
      }
    }
    map.on('click',hit)
    return () => { map.off('click',hit) }
  },[engine,current,fireOn])
  useEffect(() => {
    if (!current) return
    engine.setThermal(current.pixels)
    engine.setThermalClock(0)
    return () => engine.setThermal([])
  }, [current, engine])
  const size = list?.length ?? 0
  useEffect(() => {
    if (!playing || !fireOn || position >= size - 1) { run(false); return }
    const timer = window.setTimeout(() => move(position + 1), 1100)
    return () => clearTimeout(timer)
  }, [position, playing, size, fireOn])
  const title = t('Detecciones FIRMS', 'FIRMS detections', 'Deteções FIRMS')
  if (!list || !current) return <div className="fg-passes" role="status">
    {error ? <button className="btn-ghost" onClick={() => again(retry + 1)}>{t('Reintentar carga de FIRMS', 'Retry FIRMS positions', 'Tentar FIRMS novamente')}</button> : title + '…'}
  </div>
  const { pixels, low, shared, prior, utc } = current
  const picked = selected == null ? undefined : pixels[selected]
  const date = new Date(utc).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  const label = date + ' · ' + utc.slice(11,16) + ' UTC'
  return <section ref={readout} tabIndex={-1} className="fg-passes" aria-label={title}>
    <div className="fg-title"><b>{title} · {pixels.length}</b><span>{label}</span></div>
    {size > 1 && <div className="fg-controls">
      <button type="button" aria-label={playing ? t('Pausar detecciones', 'Pause detections', 'Pausar deteções') : t('Reproducir detecciones', 'Play detections', 'Reproduzir deteções')}
        disabled={!fireOn} onClick={() => { if (position === size - 1) move(0); run(!playing) }}>{playing ? 'Ⅱ' : '▶'}</button>
      <input className="rng" aria-label={t('Minuto observado', 'Observed minute', 'Minuto observado')} aria-valuetext={label}
        type="range" min={0} max={size-1} value={position} onChange={e => { run(false); move(+e.target.value) }} />
      <span>{position+1} / {size}</span>
    </div>}
    <div className="fg-caption" aria-live="polite">
      {fireOn && picked && <div className="fg-reading">
        <button type="button" aria-label={t('Cerrar detalle','Close details','Fechar detalhe')} onClick={()=>choose(undefined)}>×</button>
        <b>{picked.sensor.split(' · ')[0]} · {picked.frp == null ? '—' : number(locale,picked.frp,2)+' MW'}</b>
        {' · '}{number(locale,picked.lat,5)}°, {number(locale,picked.lon,5)}°
        {picked.sensor.includes('low confidence') && ' · '+t('confianza baja','low confidence','baixa confiança')}
        {picked.sensor.includes('shared') && ' · '+t('compartida','shared','partilhada')}
      </div>}
      {!fireOn && <b>{t('Capa oculta', 'Layer hidden', 'Camada oculta')} · </b>}
      {prior && <b>{t('Antes del primer mapa', 'Before first map', 'Antes do primeiro mapa')} · </b>}
      {low > 0 && <b>{low} {t('de confianza baja', 'low confidence', 'de baixa confiança')} · </b>}
      {shared > 0 && <b>{shared} {t('compartidas', 'shared', 'partilhadas')} · </b>}
      {t('Pico por píxel en este minuto', 'Peak pixel this minute', 'Pico por píxel neste minuto')} {number(locale, current.maxMW, 2)} MW
    </div>
  </section>
}

export function GroundStrip(p: Props) {
  const { profile, entry, locale, phone } = p
  const t = translate(locale)
  const id = entry.effisId
  const usable = id != null && profile && !!profile.firms?.length
  return <div className="fg-strip">
    {(!phone || !usable) && <CrossSection {...p} />}
    {usable && <Passes key={id} {...p} id={id} profile={profile} />}
    {!phone && !!profile?.cover && <div className="fg-composition">
      <div className="fg-title"><b>{t('Cobertura del suelo', 'Land cover', 'Cobertura do solo')}</b><span>EFFIS</span></div>
      <div className="fg-composition-bar">
        {profile.cover.map((share, i) => share > 0 && <span key={i} style={{flexGrow:share, backgroundColor:colors[i]}} title={t(labels.es[i],labels.en[i],labels.pt[i]) + ' · ' + share + '%'} />)}
      </div>
      <div className="fg-caption">{dominant(profile.cover,locale)}</div>
    </div>}
  </div>
}

const colors = ['#55734c','#285241','#709069','#a29154','#bcab76','#a48563','#d7ac4b','#957a73','#827871']
const labels = {
  en: ['Broad-leaved forest','Coniferous forest','Mixed forest','Evergreen scrub','Woodland and scrub','Other natural cover','Agricultural land','Artificial surfaces','Other cover'],
  es: ['Bosque de frondosas','Coníferas','Bosque mixto','Matorral esclerófilo','Bosque y matorral','Otra cubierta natural','Agricultura','Superficies artificiales','Otras cubiertas'],
  pt: ['Floresta de folhosas','Coníferas','Floresta mista','Matos esclerófilos','Floresta e matos','Outra cobertura natural','Agricultura','Superfícies artificiais','Outras coberturas'],
}
function dominant(cover: number[], locale: Locale) {
  const share = Math.max(...cover)
  return share > 0 ? labels[locale][cover.indexOf(share)] + ' · ' + number(locale, share, 1) + '%' : '—'
}
