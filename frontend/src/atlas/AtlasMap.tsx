import { useEffect, useRef, useState } from 'react'
import { assets, json, n, area, type Entry, type Geography, type Point, type Region, type WorldYear } from './data'
import { Icon } from '../components/Icon'

export type Cell = WorldYear['grid'][number]
interface Props {
  region: Region
  records: Entry[]
  cells?: Cell[]
  selected?: Entry
  activeCell?: Cell
  fit?: boolean
  onOpen: (r: Entry) => void
  onCell: (c: Cell) => void
  hover?: string
}
const centre = { europe: [9, 41, 52], spain: [-3.7, 39.8, 16], effis: [15, 44, 68], world: [0, 6, 362] }
let mapData: Promise<[Geography, HTMLImageElement]> | undefined
function geography() {
  if (!mapData) {
    const img = new Image()
    img.src = assets + 'geography/relief.jpg'
    mapData = Promise.all([json<Geography>('geography/map.json'), img.decode().then(() => img)])
    mapData.catch(() => {
      mapData = undefined
    })
  }
  return mapData
}
type View = { lon: number; lat: number; span: number }
function home(region: Region): View {
  const [lon, lat, span] = centre[region]
  return { lon, lat, span }
}
type Target = { x: number; y: number; label: string; item?: Entry; cell?: Cell }
export default function AtlasMap({ region, records, cells, selected, activeCell, onOpen, onCell, hover, fit }: Props) {
  const unit = region === 'world' ? 1 : 0.5
  const canvas = useRef<HTMLCanvasElement>(null)
  const [view, setView] = useState(() => {
    if (activeCell) return { lon: activeCell[0], lat: activeCell[1], span: unit * 1.8 }
    if (!fit) return home(region)
    const pts = cells ?? records.map((r) => [r.lon, r.lat])
    if (!pts.length) return home(region)
    let w = 180,
      e = -180,
      s = 90,
      n = -90
    for (const [x, y] of pts) {
      w = Math.min(w, x)
      e = Math.max(e, x)
      s = Math.min(s, y)
      n = Math.max(n, y)
    }
    const lat = (n + s) / 2
    return {
      lon: (w + e) / 2,
      lat,
      span: Math.min(
        362,
        Math.max(3, 1.28 * (e - w), (2.4 * (n - s)) / Math.max(0.42, Math.cos((lat * Math.PI) / 180))),
      ),
    }
  })
  const [tip, setTip] = useState<Target>()
  const [error, setError] = useState(false)
  const targets = useRef<Target[]>([])
  const drag = useRef<{ x: number; y: number; v: View; id: number } | undefined>(undefined)
  const scale = useRef({ x: 1, y: 1 })
  const zoom = (coef: number, dx = 0, dy = 0) => {
    setTip(undefined)
    setView((v) => {
      const span = Math.max(0.25, Math.min(v.span * coef, 375)),
        factor = 1 - span / v.span
      return {
        lon: Math.min(180, Math.max(-180, v.lon + (dx * factor) / scale.current.x)),
        lat: Math.min(82, Math.max(-82, v.lat - (dy * factor) / scale.current.y)),
        span,
      }
    })
  }
  useEffect(() => {
    const c = canvas.current!
    function wheel(e: WheelEvent) {
      e.preventDefault()
      const r = c.getBoundingClientRect()
      zoom(
        Math.exp(Math.max(-0.75, Math.min(0.75, e.deltaY * 0.0018))),
        e.clientX - r.left - r.width / 2,
        e.clientY - r.top - r.height / 2,
      )
    }
    c.addEventListener('wheel', wheel, { passive: false })
    return () => c.removeEventListener('wheel', wheel)
  }, [])
  useEffect(() => {
    const c = canvas.current!,
      ctx = c.getContext('2d')!
    let live = true
    const draw = () => {
      geography()
        .then(([geo, im]) => {
          if (!live) return
          const w = c.clientWidth,
            h = c.clientHeight,
            d = Math.min(devicePixelRatio, 2)
          c.width = w * d
          c.height = h * d
          ctx.scale(d, d)
          const sx = Math.max(0.1, Math.min(w / view.span, h / (view.span * (view.span > 130 ? 0.4 : 0.29))))
          const sy = sx / (view.span > 130 ? 1 : Math.max(0.42, Math.cos((view.lat * Math.PI) / 180)))
          scale.current = { x: sx, y: sy }
          const xy = (lon: number, lat: number): Point => [w / 2 + (lon - view.lon) * sx, h / 2 - (lat - view.lat) * sy]
          const [left, top] = xy(-180, 90)
          ctx.fillStyle = '#1b3039'
          ctx.fillRect(0, 0, w, h)
          ctx.drawImage(im, left, top, 360 * sx, 180 * sy)
          ctx.fillStyle = 'rgba(16,32,39,.54)'
          ctx.fillRect(left, top, 360 * sx, 180 * sy)
          ctx.beginPath()
          for (const [, , , , rings] of geo.countries)
            for (const ring of rings) {
              const [x, y] = xy(...ring[0])
              ctx.moveTo(x, y)
              for (let j = 1; j < ring.length; j++) ctx.lineTo(...xy(...ring[j]))
            }
          ctx.strokeStyle = 'rgba(253,247,220,.34)'
          ctx.lineWidth = 0.75
          ctx.stroke()
          const km = (111.195 * Math.cos((view.lat * Math.PI) / 180)) / sx
          const length = 10 ** Math.floor(Math.log10(km * 112)),
            bar = length * ((km * 112) / length >= 5 ? 5 : (km * 112) / length >= 2 ? 2 : 1)
          ctx.fillStyle = '#14232cce'
          ctx.fillRect(12, 12, Math.max(60, bar / km + 20), 35)
          ctx.strokeStyle = 'white'
          ctx.lineWidth = 1.2
          ctx.beginPath()
          ctx.moveTo(21, 35)
          ctx.lineTo(21, 40)
          ctx.lineTo(21 + bar / km, 40)
          ctx.lineTo(21 + bar / km, 35)
          ctx.stroke()
          ctx.fillStyle = 'white'
          ctx.font = '10px "JetBrains Mono",monospace'
          ctx.fillText(bar < 1 ? Math.round(bar * 1000) + ' m' : n(bar) + ' km', 20, 28)
          const labels: number[][] = [[65, 27, 64]]
          const label = (text: string, x: number, y: number, country = false) => {
            if (x < 0 || x > w || y < 5 || y > h - 8) return
            ctx.font = country ? '600 11px "Inter Variable",sans-serif' : '11px "Inter Variable",sans-serif'
            const half = ctx.measureText(text).width / 2 + 6
            if (labels.some(([a, b, r]) => Math.abs(y - b) < 20 && Math.abs(x - a) < half + r)) return
            labels.push([x, y, half])
            ctx.textAlign = 'center'
            ctx.strokeStyle = 'rgba(9,20,22,.48)'
            ctx.lineWidth = 3
            ctx.lineJoin = 'round'
            ctx.strokeText(text, x, y)
            ctx.fillStyle = country ? '#fffdf2' : '#e6e8e4'
            ctx.fillText(text, x, y)
            if (!country) {
              ctx.beginPath()
              ctx.arc(x, y + 5, 1.8, 0, Math.PI * 2)
              ctx.fill()
            }
          }
          for (const [name, x, y, rank] of geo.countries)
            if (rank <= (view.span > 130 ? 2 : view.span > 26 ? 5 : 8)) label(name.toUpperCase(), ...xy(x, y), true)
          if (view.span < 140)
            for (const [name, x, y, pop] of geo.cities) if (pop > view.span * 7000) label(name, ...xy(x, y), false)
          const list: Target[] = []
          if (cells && !activeCell)
            for (const cell of cells) {
              const [lng, lat, total] = cell,
                [x, y] = xy(lng, lat)
              if (x < -sx || x > w + sx || y < -sy || y > h + sy) continue
              ctx.fillStyle =
                total > 200
                  ? '#fff2a3'
                  : total > 50
                    ? '#ffb647'
                    : total > 12
                      ? '#ff7b32'
                      : total > 3
                        ? '#e83918'
                        : '#af2d16'
              ctx.globalAlpha = 0.73
              ctx.fillRect(
                x - (sx * unit) / 2,
                y - (sy * unit) / 2,
                Math.max(sx * unit - 0.25, 0.7),
                Math.max(sy * unit - 0.25, 0.7),
              )
              list.push({ x, y, cell, label: n(total) + ' records · ' + lng + '°, ' + lat + '°' })
            }
          ctx.globalAlpha = 1
          const markers = cells && !activeCell ? [] : records
          const pinned = hover ? records.find((r) => r.id === hover) : selected
          const marker = (item: Entry, pin = false) => {
            const [x, y] = xy(item.lon, item.lat)
            if (x < 0 || y < 0 || x > w || y > h) return
            const size = pin
              ? 7
              : item.features?.before
                ? 5.5
                : Math.min(5, Math.max(item.steps > 1 ? 3.3 : 2, Math.sqrt(item.ha) / 45))
            ctx.beginPath()
            ctx.arc(x, y, size, 0, 2 * Math.PI)
            ctx.fillStyle = pin ? '#fff' : item.features?.before ? '#ffdc6b' : item.steps > 1 ? '#ff893b' : '#eb4b28'
            ctx.strokeStyle = pin ? '#d43e1d' : 'rgba(48,19,3,.75)'
            ctx.lineWidth = pin ? 3 : 1
            ctx.fill()
            ctx.stroke()
            if (pin || item.features?.before) {
              ctx.beginPath()
              ctx.arc(x, y, size + 3.5, 0, 2 * Math.PI)
              ctx.lineWidth = 1
              ctx.strokeStyle = pin ? 'white' : '#ffcc6e'
              ctx.stroke()
            }
            list.push({ x, y, item, label: item.name + ' · ' + item.start.slice(0, 4) + ' · ' + area(item.ha) })
          }

          const ordered = region === 'europe' ? [...markers].reverse() : markers
          for (const r of ordered)
            if (r !== pinned) {
              marker(r)
            }
          if (pinned) marker(pinned, true)
          targets.current = list
        })
        .catch(() => {
          if (live) setError(true)
        })
    }
    const observer = new ResizeObserver(draw)
    observer.observe(c)
    draw()
    return () => {
      live = false
      observer.disconnect()
    }
  }, [view, records, selected, activeCell, cells, hover, unit, region])
  function pick(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect(),
      x = e.clientX - rect.left,
      y = e.clientY - rect.top
    let found: Target | undefined,
      min = 13
    for (const t of targets.current) {
      const dx = Math.abs(x - t.x),
        dy = Math.abs(y - t.y),
        dist = Math.hypot(dx, dy)
      if (t.cell) {
        if (dx <= (scale.current.x * unit) / 2 && dy <= (scale.current.y * unit) / 2) return t
        continue
      }
      if (dist <= min) {
        min = dist
        found = t
      }
    }
    return found
  }
  return (
    <div className="fa-map">
      <canvas
        ref={canvas}
        aria-label="Fire atlas. Drag to pan, scroll to zoom or use the results list."
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, v: view, id: e.pointerId }
          setTip(undefined)
        }}
        onPointerMove={(e) => {
          const a = drag.current
          if (!a) {
            setTip(pick(e))
            return
          }
          if (a.id !== e.pointerId) return
          setView({
            ...a.v,
            lon: Math.max(-180, Math.min(180, a.v.lon - (e.clientX - a.x) / scale.current.x)),
            lat: Math.max(-82, Math.min(82, a.v.lat + (e.clientY - a.y) / scale.current.y)),
          })
        }}
        onPointerCancel={() => (drag.current = undefined)}
        onPointerLeave={() => setTip(undefined)}
        onPointerUp={(e) => {
          const a = drag.current
          drag.current = undefined
          if (!a || Math.hypot(e.clientX - a.x, e.clientY - a.y) > 5) return
          const target = pick(e)
          if (target?.item) onOpen(target.item)
          else if (target?.cell) {
            onCell(target.cell)
            setView({ lon: target.cell[0], lat: target.cell[1], span: 1.8 })
          }
        }}
      />
      {error && <div className="fa-status">Map unavailable. You can still open records from the list.</div>}
      {tip && (
        <div
          className="fa-tip"
          style={{
            left: Math.max(4, Math.min(tip.x + 12, (canvas.current?.clientWidth ?? 500) - 235)),
            top: Math.max(8, tip.y - 44),
          }}
        >
          {tip.label}
        </div>
      )}
      <div className="fa-zoom">
        <button aria-label="Zoom in" onClick={() => zoom(0.6)}>
          <Icon name="plus" />
        </button>
        <button aria-label="Zoom out" onClick={() => zoom(1.7)}>
          −
        </button>
        <button
          aria-label="Reset map"
          onClick={() =>
            setView(activeCell ? { lon: activeCell[0], lat: activeCell[1], span: 1.8 * unit } : home(region))
          }
        >
          <Icon name="target" />
        </button>
      </div>
      <div className="fa-map-info">
        {cells && !activeCell ? (
          <>
            <span className="fa-ramp" />1 to 200+ records per {unit}° cell · select a cell
          </>
        ) : (
          <>
            <i /> {region === 'europe' ? 'Research record' : 'Archive record'}{' '}
            {region === 'europe' && (
              <>
                <i className="gold" /> Sentinel-2 study
              </>
            )}
          </>
        )}{' '}
        <span>Natural Earth</span>
      </div>
    </div>
  )
}
