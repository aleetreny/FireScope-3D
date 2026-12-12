import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { assets, extent, type Entry, type Study, type Box, type Point, type Layer, type Step } from './data'
import { Icon } from '../components/Icon'

const SIZE = 1280,
  GRID = 257
function surface(side = SIZE) {
  const c = document.createElement('canvas')
  c.height = c.width = side
  return c
}
function path(rings: Point[][], [w, s, e, n]: Box) {
  const p = new Path2D()
  for (const ring of rings) {
    ring.forEach(([x, y], i) => {
      const u = ((x - w) / (e - w)) * SIZE,
        v = ((n - y) / (n - s)) * SIZE
      if (i === 0) p.moveTo(u, v)
      else p.lineTo(u, v)
    })
    p.closePath()
  }
  return p
}
function shade(raw: HTMLImageElement, width: number) {
  const c = surface(GRID),
    ctx = c.getContext('2d')!
  ctx.drawImage(raw, 0, 0)
  const px = ctx.getImageData(0, 0, GRID, GRID)
  const z = Float32Array.from({ length: GRID * GRID }, (_, i) => px.data[4 * i] * 256 + px.data[4 * i + 1] - 32768)
  const metre = width / 256
  for (let i = 0; i < z.length; i++) {
    const dx = (z[i + 1] ?? z[i]) - (z[i - 1] ?? z[i])
    const dy = (z[i + GRID] ?? z[i]) - (z[i - GRID] ?? z[i])
    const slope = Math.hypot(dx, dy, metre * 1.7)
    const light = (dx + dy + metre * 1.3) / (slope * 1.9)
    const rock = Math.max(0, Math.min(1, (z[i] - 350) / 1550))
    const line = ((z[i] % 100) + 100) % 100 < 5 ? 7 : 0
    px.data[4 * i] = 31 + light * 87 + rock * 52 - line
    px.data[4 * i + 1] = 48 + light * 94 + rock * 26 - line
    px.data[4 * i + 2] = 49 + light * 65 + rock * 25 - line
  }
  ctx.putImageData(px, 0, 0)
  return { z, c }
}

function paint(
  canvas: HTMLCanvasElement,
  base: HTMLCanvasElement,
  box: Box,
  step: Step | undefined,
  previous: Step | undefined,
  overlay: boolean,
  heat: HTMLCanvasElement | undefined,
  image: boolean,
) {
  const g = canvas.getContext('2d')!
  g.clearRect(0, 0, SIZE, SIZE)
  g.drawImage(base, 0, 0)
  if (!step || !overlay) return
  if (step.missing?.length) {
    g.save()
    g.clip(path(step.missing, box), 'evenodd')
    g.fillStyle = '#10182099'
    g.fillRect(0, 0, SIZE, SIZE)
    g.strokeStyle = '#f2eede77'
    g.lineWidth = 2
    for (let j = -SIZE; j < SIZE; j += 19) {
      g.beginPath()
      g.moveTo(j, 0)
      g.lineTo(j + SIZE, SIZE)
      g.stroke()
    }
    g.restore()
  }
  const current = path(step.rings, box)
  g.save()
  g.clip(current, 'evenodd')
  if (heat) {
    g.globalAlpha = image ? 0.09 : 0.81
    g.drawImage(heat, 0, 0)
  } else {
    g.globalAlpha = image ? 0.09 : 0.7
    g.fillStyle = '#fa6724'
    g.fillRect(0, 0, SIZE, SIZE)
    if (previous) {
      g.fillStyle = '#75301a'
      g.fill(path(previous.rings, box), 'evenodd')
    }
  }
  g.restore()
  g.save()
  g.shadowColor = '#ff912b'
  g.shadowBlur = image ? 0 : 10
  g.lineJoin = 'round'
  g.strokeStyle = '#78341e'
  g.lineWidth = 5
  g.stroke(current)
  g.strokeStyle = '#ffd186'
  g.lineWidth = 2.8
  g.stroke(current)
  g.restore()
}

function useImage(url?: string) {
  const [result, set] = useState<{ url: string; image?: HTMLImageElement }>()
  useEffect(() => {
    if (!url) return
    let active = true
    const img = new Image()
    img.src = url
    img
      .decode()
      .then(() => {
        if (active) set({ url, image: img })
      })
      .catch(() => {
        if (active) set({ url })
      })
    return () => {
      active = false
    }
  }, [url])
  return url && result?.url === url ? result : undefined
}

interface Props {
  row: Entry
  study: Study
  ordered: Step[]
  step?: Step
  previous?: Step
}
export default function Terrain({ row, study, step, previous, ordered }: Props) {
  const c = study.context
  const box = c?.bbox ?? extent(study.steps, row)
  const [w, s, e, n] = box
  const width = 111195 * (e - w) * Math.cos(((s + n) * Math.PI) / 360)
  const [is3d, toggle] = useState(!!c?.terrain)
  const [layer, setLayer] = useState<Layer>('terrain')
  const [overlay, setOverlay] = useState(true)
  const [showUnknown, setUnknown] = useState(false)
  const [swipe, setSwipe] = useState(false)
  const [cut, move] = useState(50)
  const earlier = useImage(swipe ? assets + 'context/' + row.id + '-before.jpg' : undefined)
  const [reset, key] = useState(0)
  const [unavailable, setUnavailable] = useState(false)
  const host = useRef<HTMLDivElement>(null)
  const [texture] = useState(() => surface())
  const update = useRef<(() => void) | null>(null)
  const dem = useImage(c?.terrain ? assets + 'context/' + row.id + '.png' : undefined)
  const photo = useImage(layer !== 'terrain' ? assets + 'context/' + row.id + '-' + layer + '.jpg' : undefined)
  const relief = useMemo(() => (dem?.image ? shade(dem.image, width) : undefined), [dem, width])
  // Last-to-first paint order retains the first time each position was mapped.
  // Clip to the selected footprint when displaying, including any revisions.
  const heat = useMemo(() => {
    if (ordered.length < 2 || row.id === 'ourense') return
    const canvas = surface(),
      g = canvas.getContext('2d')!
    const t0 = Date.parse(ordered[0].time),
      t1 = Date.parse(ordered[ordered.length - 1].time)
    const ramp = [
      [92, 26, 16],
      [168, 50, 27],
      [210, 64, 42],
      [234, 122, 44],
      [242, 179, 61],
    ]
    for (let k = ordered.length - 1; k >= 0; k--) {
      const t = (4 * (Date.parse(ordered[k].time) - t0)) / Math.max(1, t1 - t0),
        j = Math.min(3, Math.floor(t))
      const rgb = ramp[j].map((v, i) => Math.round(v + (ramp[j + 1][i] - v) * (t - j)))
      const outline = path(ordered[k].rings, [w, s, e, n])
      g.fillStyle = 'rgb(' + rgb.join(',') + ')'
      g.fill(outline, 'evenodd')
      g.lineWidth = 1.2
      g.strokeStyle = '#ffdf874d'
      g.stroke(outline)
    }
    return canvas
  }, [ordered, w, s, e, n, row.id])
  const active3d = !!(is3d && dem?.image && !unavailable)
  const [zoom, setZoom] = useState(1)
  const offset = useRef({ x: 0, y: 0 })
  const [pos, pan] = useState({ x: 0, y: 0 })
  useEffect(() => {
    const wrap = host.current!
    const canvas = texture
    if (!active3d || !relief) {
      wrap.appendChild(canvas)
      return () => canvas.remove()
    }
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      setUnavailable(true)
      return
    }
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 60)
    camera.position.set(0.19, 1.98, 1.78)
    const control = new OrbitControls(camera, renderer.domElement)
    control.maxPolarAngle = 1.42
    control.minDistance = 0.28
    control.maxDistance = 6
    control.target.set(0, 0, 0)
    const terrain = new THREE.PlaneGeometry(2, 2, 256, 256)
    terrain.rotateX(-Math.PI / 2)
    const pts = terrain.getAttribute('position'),
      { z } = relief
    const centre = z.reduce((a, b) => a + b, 0) / z.length
    for (let j = 0; j < pts.count; j++) pts.setY(j, (4 * (z[j] - centre)) / width)
    const map = new THREE.CanvasTexture(canvas)
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
    const style = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide })
    scene.add(new THREE.Mesh(terrain, style))
    wrap.appendChild(renderer.domElement)
    function draw() {
      renderer.render(scene, camera)
    }
    update.current = () => {
      map.needsUpdate = true
      draw()
    }
    const resize = new ResizeObserver(() => {
      const { clientWidth: x, clientHeight: y } = wrap
      if (!x || !y) return
      camera.aspect = x / y
      camera.zoom = Math.min(0.82, (x / y) * 0.73)
      camera.updateProjectionMatrix()
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
      renderer.setSize(x, y)
      draw()
    })
    resize.observe(wrap)
    control.addEventListener('change', draw)
    control.update()
    return () => {
      update.current = null
      resize.disconnect()
      control.dispose()
      terrain.dispose()
      map.dispose()
      style.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [active3d, relief, width, reset, texture])
  useEffect(() => {
    const base = surface(),
      ctx = base.getContext('2d')!
    if (photo?.image) ctx.drawImage(photo.image, 0, 0, SIZE, SIZE)
    else if (relief) ctx.drawImage(relief.c, 0, 0, SIZE, SIZE)
    else {
      ctx.fillStyle = '#24373d'
      ctx.fillRect(0, 0, SIZE, SIZE)
      ctx.strokeStyle = '#364c52'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      for (let i = 0; i < SIZE; i += SIZE / 12) {
        ctx.moveTo(i, 0)
        ctx.lineTo(i, SIZE)
        ctx.moveTo(0, i)
        ctx.lineTo(SIZE, i)
      }
      ctx.stroke()
      if (!row.steps) {
        ctx.fillStyle = '#f1a045'
        ctx.beginPath()
        ctx.arc(SIZE / 2, SIZE / 2, 14, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    if (swipe && earlier?.image && photo?.image) {
      const x = (SIZE * cut) / 100
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, x, SIZE)
      ctx.clip()
      ctx.drawImage(earlier.image, 0, 0, SIZE, SIZE)
      ctx.restore()
      ctx.fillStyle = 'white'
      ctx.fillRect(x - 2, 0, 4, SIZE)
    }
    paint(texture, base, [w, s, e, n], step, previous, overlay, heat, !!photo?.image)
    if (showUnknown && study.undated) {
      const g = texture.getContext('2d')!,
        polygon = path(study.undated.rings, [w, s, e, n])
      g.fillStyle = '#62cce4a8'
      g.fill(polygon, 'evenodd')
      g.lineWidth = 2
      g.strokeStyle = '#a9eeff'
      g.stroke(polygon)
    }
    update.current?.()
  }, [
    w,
    s,
    e,
    n,
    relief,
    heat,
    photo,
    step,
    previous,
    overlay,
    width,
    row.steps,
    texture,
    swipe,
    earlier,
    cut,
    showUnknown,
    study,
  ])
  const date = (v: string) =>
    new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const scene = layer !== 'terrain' ? c?.[layer] : undefined
  return (
    <div className="fa-terrain">
      <div
        className="fa-stage"
        ref={host}
        style={!active3d ? { transform: 'translate(' + pos.x + 'px,' + pos.y + 'px) scale(' + zoom + ')' } : {}}
        onPointerDown={(e) => {
          if (!active3d) {
            offset.current = { x: e.clientX - pos.x, y: e.clientY - pos.y }
            e.currentTarget.setPointerCapture(e.pointerId)
          }
        }}
        onPointerMove={(e) => {
          if (!active3d && e.currentTarget.hasPointerCapture(e.pointerId))
            pan({ x: e.clientX - offset.current.x, y: e.clientY - offset.current.y })
        }}
      />
      {!c?.terrain && (
        <div
          className="fa-locator"
          style={{
            backgroundImage: 'url(' + assets + 'geography/relief.jpg)',
            backgroundSize: '3600px 1800px',
            backgroundPosition: 80 - (row.lon + 180) * 10 + 'px ' + (50 - (90 - row.lat) * 10) + 'px',
          }}
          aria-label="Regional locator from Natural Earth"
        >
          <i />
        </div>
      )}
      <div className="fa-tools">
        {c?.terrain && !unavailable && (
          <button
            onClick={() => {
              toggle(!is3d)
              pan({ x: 0, y: 0 })
              setZoom(1)
            }}
          >
            {is3d ? '2D' : '3D'}
          </button>
        )}
        {(['terrain', 'before', 'after'] as Layer[])
          .filter((k) => c?.[k])
          .map((k) => (
            <button
              key={k}
              aria-pressed={!swipe && k === layer}
              onClick={() => {
                setSwipe(false)
                setLayer(k)
              }}
            >
              {k === 'terrain' ? 'Relief' : k === 'before' ? 'Before' : 'After'}
            </button>
          ))}
        {c?.before && c?.after && (
          <button
            aria-pressed={swipe}
            onClick={() => {
              setSwipe(!swipe)
              setLayer('after')
              setOverlay(swipe)
            }}
          >
            Swipe
          </button>
        )}
        {study.undated?.rings.length ? (
          <button aria-pressed={showUnknown} onClick={() => setUnknown(!showUnknown)}>
            Undated
          </button>
        ) : null}
        {row.steps > 0 && (
          <button onClick={() => setOverlay(!overlay)} aria-pressed={overlay} title="Show mapped area">
            Outline
          </button>
        )}
        <button
          aria-label="Reset camera"
          onClick={() => {
            key(reset + 1)
            setZoom(1)
            pan({ x: 0, y: 0 })
          }}
        >
          <Icon name="target" />
        </button>
        {!active3d && (
          <>
            <button aria-label="Zoom in" onClick={() => setZoom(Math.min(zoom * 1.35, 8))}>
              +
            </button>
            <button aria-label="Zoom out" onClick={() => setZoom(Math.max(0.5, zoom / 1.35))}>
              −
            </button>
          </>
        )}
      </div>
      <div className="fa-imagery">
        {swipe && earlier?.image && photo?.image ? (
          <label>
            {c?.before?.date}
            <input
              aria-label="Sentinel-2 image divider"
              type="range"
              min={0}
              max={100}
              value={cut}
              onChange={(e) => move(Number(e.target.value))}
            />
            {c?.after?.date}
          </label>
        ) : swipe && earlier && !earlier.image ? (
          'Before image unavailable'
        ) : (
          scene &&
          (photo?.image
            ? 'Sentinel-2 · ' + scene.date + ' · ' + Math.round(scene.coverage * 100) + '% image coverage'
            : photo
              ? 'Image unavailable'
              : 'Loading Sentinel-2…')
        )}
        {dem && !dem.image && 'Relief unavailable · showing footprint'}
        {unavailable && '3D unavailable · showing 2D'}
      </div>
      <div className="fa-map-info">
        {heat && overlay && (
          <>
            <span>First mapped</span>
            {date(ordered[0].time)}
            <span className="fa-ramp" />
            {date(ordered[ordered.length - 1].time)}
          </>
        )}
        {!heat && step && overlay && (
          <>
            <i />
            {previous ? 'Newly mapped' : 'Mapped area'}
            {!!step.missing?.length && ' · Hatched area unanalysed'}
          </>
        )}
        {showUnknown && (
          <>
            <i className="blue" />
            Undated footprint
          </>
        )}
        {!row.steps && 'Reference point · no mapped perimeter'}
        <span>
          {active3d ? 'Relief ×2 · drag to orbit' : 'North up'} · {(width / 1000).toFixed(1)} km frame
        </span>
      </div>
    </div>
  )
}
