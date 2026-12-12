import { useEffect, useRef, useState } from 'react'
import type { CaseToolsProps, Locale } from '../../contracts/atlasV2'
import './style.css'

const words = (l: Locale) => (es: string, en: string, pt: string) => (l === 'es' ? es : l === 'pt' ? pt : en)
const base = 'atlas/v2/vision/'
const clip = 'incidents/pinhao-2019-03-01/media/drone_replay_01.mp4'
interface Score {
  frames: number
  iou: number
  precision: number
  recall: number
}
interface Fold extends Score {
  site: string
  train: string[]
  calibration: string
  threshold: number
  fitFrames: number
  calibrationFrames: number
}
interface Report {
  stabilized: Score
  folds: Fold[]
  pinhao: Score
  negative: { frames: number; aboveOnePercent: number }
  examples: { name: string; iou: number }[]
}
type Mode = 'burn' | 'smoke'
type Source = 'pinhao' | 'evo' | File

export default function Vision({ locale: l, assetUrl }: CaseToolsProps) {
  const t = words(l)
  const [source, select] = useState<Source>('pinhao'),
    [mode, setMode] = useState<Mode>('burn')
  const [example, pick] = useState(0),
    [version, reset] = useState(0)
  const [retryReport, reloadReport] = useState(0)
  const [report, setReport] = useState<Report | null>(),
    reportUrl = assetUrl(base + 'evaluation.json')
  const local = typeof source !== 'string',
    evo = source === 'evo'
  useEffect(() => {
    const ctrl = new AbortController()
    fetch(reportUrl, { signal: ctrl.signal })
      .then((r) => {
        if (!r.ok) throw Error()
        return r.json()
      })
      .then((r) => {
        if (r.folds?.[0]?.site !== 'Evo' || !r.examples?.length || !r.pinhao || !r.stabilized || !r.negative) throw Error()
        if (!ctrl.signal.aborted) setReport(r)
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setReport(null)
      })
    return () => ctrl.abort()
  }, [reportUrl, retryReport])
  const model = assetUrl(mode === 'burn' ? 'models/burned-lraspp-mnv3.onnx' : base + 'smoke.onnx')
  const input = local ? source : assetUrl(evo ? base + 'evo-' + example + '.png' : clip)
  const burn = t('Suelo quemado', 'Burned ground', 'Solo queimado'),
    smoke = t('Humo', 'Smoke', 'Fumo')
  return (
    <section className="fa-vision" lang={l}>
      <div className="fv-switch">
        <button
          aria-pressed={source === 'pinhao'}
          onClick={() => {
            select('pinhao')
            setMode('burn')
          }}
        >
          Pinhão
        </button>
        <button
          aria-pressed={evo}
          disabled={!report}
          onClick={() => {
            select('evo')
            setMode('smoke')
          }}
        >
          Evo
        </button>
        <label className={local ? 'fv-active' : ''}>
          {t('Vídeo local', 'Local video', 'Vídeo local')}
          <input
            type="file"
            accept="video/*"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) {
                select(f)
                reset((v) => v + 1)
              }
              e.target.value = ''
            }}
          />
        </label>
      </div>
      <p>
        {local
          ? t(
              'Archivo privado. Los fotogramas se procesan aquí, sin subirlos.',
              'Private file. Frames are processed here without uploading.',
              'Ficheiro privado. As imagens são processadas aqui, sem envio.',
            )
          : t(
              'Referencia independiente del caso abierto.',
              'Reference separate from the open case.',
              'Referência independente do caso aberto.',
            )}
      </p>
      {local ? (
        <>
          <div className="fv-switch">
            <button aria-pressed={mode === 'burn'} onClick={() => setMode('burn')}>
              {burn}
            </button>
            <button aria-pressed={mode === 'smoke'} disabled={!report} onClick={() => setMode('smoke')}>
              {smoke}
            </button>
          </div>
          <p className="fv-warn">
            {t(
              'Dominio desconocido. Puede confundir sombras o nubes. No confirma fuego ni sirve para alertas.',
              'Unknown domain. Shadows or clouds can mislead the model. No fire confirmation or alerts.',
              'Domínio desconhecido. Sombras ou nuvens podem enganar o modelo. Não confirma fogo nem serve para alertas.',
            )}
          </p>
        </>
      ) : (
        <strong>{evo ? 'Evo · ' + smoke : 'Pinhão · ' + burn}</strong>
      )}
      {evo && report && (
        <select aria-label={t('Fotograma', 'Frame', 'Imagem')} value={example} onChange={(e) => pick(+e.target.value)}>
          {report.examples.map((ex, i) => (
            <option key={ex.name} value={i}>
              {i + 1} / {report.examples.length} · {ex.name}
            </option>
          ))}
        </select>
      )}
      {mode === 'burn' || report ? (
        <Player
          key={[version, mode, evo, example, local].join()}
          {...{ input, evo, l, model, mode }}
          threshold={mode === 'burn' ? 0.5 : report!.folds[0].threshold}
          retry={() => reset((v) => v + 1)}
        />
      ) : null}
      {report ? (
        <Metrics {...{ report, l, mode }} />
      ) : report === null ? (
        <button onClick={() => reloadReport((v) => v + 1)}>
          {t('Sin evaluación. Reintentar', 'Evaluation unavailable. Retry', 'Sem avaliação. Tentar novamente')}
        </button>
      ) : null}
      <details>
        <summary>{t('Fuentes y licencia', 'Sources and licence', 'Fontes e licença')}</summary>
        <a href="https://zenodo.org/records/7944963" target="_blank" rel="noreferrer">
          Ribeiro et al. · BurnedAreaUAV v1.1 ↗
        </a>
        <a href="https://doi.org/10.23729/fd-72c6cf74-b8eb-3687-860d-bf93a1ab94c9" target="_blank" rel="noreferrer">
          Pesonen et al. · Boreal Forest Fire C ↗
        </a>
        <a href="https://doi.org/10.57760/sciencedb.j00104.00103" target="_blank" rel="noreferrer">
          Wang et al. · FASDD_UAV ↗
        </a>
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
          CC BY 4.0 · {t('Reescalado y segmentación', 'Resizing and segmentation', 'Redimensionamento e segmentação')}
        </a>
        <a href={reportUrl} target="_blank" rel="noreferrer">
          {t('Resultados', 'Results', 'Resultados')} · JSON ↗
        </a>
      </details>
    </section>
  )
}

interface Frame {
  image: ImageData
  prob: Float32Array
  truth?: Uint8ClampedArray
  ms: number
  at: number
  aligned: boolean
}
function Player({
  input,
  evo,
  l,
  model,
  mode,
  threshold,
  retry,
}: {
  input: File | string
  evo: boolean
  l: Locale
  model: string
  mode: Mode
  threshold: number
  retry: () => void
}) {
  const t = words(l),
    burn = mode === 'burn',
    w = burn ? 512 : 256,
    h = burn ? 288 : 144
  const view = useRef<HTMLCanvasElement>(null),
    video = useRef<HTMLVideoElement>(null)
  const [smooth, stabilize] = useState(false),
    [show, toggle] = useState(true),
    [duration, setDuration] = useState(0),
    [playing, play] = useState(false)
  const smoothRef = useRef(false)
  const [aspect, setAspect] = useState(w / h)
  const [frame, display] = useState<Frame>(),
    [error, fail] = useState(false)
  const [manual, reference] = useState(false)
  useEffect(() => {
    const worker = new Worker(new URL('./vision.worker.ts', import.meta.url), { type: 'module' })
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = evo ? 2 * h : h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const v = video.current!,
      img = new Image()
    const url = typeof input === 'string' ? input : URL.createObjectURL(input)
    let busy = false,
      dead = false,
      id = 0,
      last = -1,
      timeout = 0
    function stop() {
      if (dead) return
      dead = true
      fail(true)
      v.pause()
      cancelAnimationFrame(id)
      worker.terminate()
    }
    function capture() {
      if (dead || busy) return
      const at = evo ? 0 : v.currentTime
      try {
        if (evo) ctx.drawImage(img, 0, 0, w, 2 * h)
        else ctx.drawImage(v, 0, 0, w, h)
        const image = ctx.getImageData(0, 0, w, h),
          truth = evo ? ctx.getImageData(0, h, w, h).data : undefined
        last = at
        busy = true
        timeout = window.setTimeout(stop, 60000)
        worker.onmessage = ({ data }) => {
          clearTimeout(timeout)
          busy = false
          if (data.error) {
            stop()
            return
          }
          if (!dead && (evo || (!v.seeking && (!v.paused || Math.abs(at - v.currentTime) < 0.04)))) display({ ...data, image, at, truth })
        }
        worker.postMessage({
          url: new URL(model, document.baseURI).href,
          pixels: image.data,
          width: w,
          height: h,
          at,
          smooth: smoothRef.current,
          burn,
        })
      } catch {
        stop()
      }
    }
    worker.onerror = stop
    function tick() {
      if (dead) return
      if (!busy && !v.seeking && v.readyState >= 2 && v.currentTime !== last) capture()
      if (!dead) id = requestAnimationFrame(tick)
    }
    if (evo) {
      img.crossOrigin = 'anonymous'
      img.onload = capture
      img.onerror = stop
      img.src = url
    } else {
      v.crossOrigin = 'anonymous'
      v.onerror = stop
      v.onloadedmetadata = () => {
        if (v.videoWidth && v.videoHeight) setAspect(v.videoWidth / v.videoHeight)
        if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration)
        else stop()
      }
      v.onseeking = () => {
        worker.postMessage({ reset: true })
      }
      v.src = url
      tick()
    }
    return () => {
      dead = true
      clearTimeout(timeout)
      cancelAnimationFrame(id)
      worker.terminate()
      img.onload = null
      img.onerror = null
      v.onerror = null
      v.onloadedmetadata = null
      v.onseeking = null
      v.pause()
      v.removeAttribute('src')
      v.load()
      if (typeof input !== 'string') URL.revokeObjectURL(url)
    }
  }, [input, evo, h, w, burn, model])
  const [stats, setStats] = useState({ share: 0, iou: 0 })
  useEffect(() => {
    if (!frame || !view.current) return
    const ctx = view.current.getContext('2d')!
    const { image, prob, truth } = frame,
      rgba = ctx.createImageData(w, h)
    rgba.data.set(image.data)
    let count = 0,
      both = 0,
      union = 0
    const color = manual ? [54, 242, 158] : burn ? [255, 92, 41] : [48, 199, 255]
    for (let i = 0; i < prob.length; i++) {
      const yes = prob[i] >= threshold,
        gt = !!truth?.[i * 4]
      if (yes) count++
      if (yes && gt) both++
      if (yes || gt) union++
      if (show && (manual ? gt : yes)) for (let c = 0; c < 3; c++) rgba.data[4 * i + c] = 0.42 * image.data[4 * i + c] + 0.58 * color[c]
    }
    ctx.putImageData(rgba, 0, 0)
    setStats({ share: count / prob.length, iou: both / union })
  }, [frame, w, h, manual, show, threshold, burn])
  const at = frame?.at ?? 0
  const end = Math.max(0, duration - 0.04)
  function seek(time: number) {
    const v = video.current!
    v.pause()
    v.currentTime = Math.max(0, Math.min(end, time))
  }
  return (
    <>
      <video ref={video} playsInline muted hidden onPlay={() => play(true)} onPause={() => play(false)} />
      <canvas
        width={w}
        height={h}
        style={{ aspectRatio: String(aspect) }}
        ref={view}
        aria-label={t('Segmentación RGB', 'RGB segmentation', 'Segmentação RGB')}
      />
      {error ? (
        <button onClick={retry}>
          {t(
            'No se pudo leer el vídeo o modelo. Reintentar',
            'Media or model unavailable. Retry',
            'Vídeo ou modelo indisponível. Tentar novamente',
          )}
        </button>
      ) : !frame ? (
        <p role="status">{t('Cargando modelo e imagen…', 'Loading model and image…', 'A carregar modelo e imagem…')}</p>
      ) : (
        <>
          {!evo && (
            <div className="fv-play">
              <button
                onClick={() => {
                  const v = video.current!
                  if (v.paused) v.play().catch(() => fail(true))
                  else v.pause()
                }}
              >
                {playing ? t('Pausa', 'Pause', 'Pausa') : t('Ver', 'Play', 'Ver')}
              </button>
              <input
                type="range"
                min={0}
                max={end}
                step={0.04}
                value={Math.min(end, at)}
                aria-label={t('Tiempo', 'Time', 'Tempo')}
                onChange={(e) => seek(+e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'End' || e.key === 'Home') {
                    e.preventDefault()
                    seek(e.key === 'End' ? end : 0)
                  }
                }}
              />
              <span>{at.toFixed(1)} s</span>
            </div>
          )}
          {!evo && typeof input === 'string' && (
            <a href={'?incident=pinhao-2019-03-01&mode=drones&t=' + at.toFixed(2)}>
              {t('Abrir Pinhão en este instante', 'Open Pinhão at this instant', 'Abrir Pinhão neste instante')} ↗
            </a>
          )}
          <div className="fv-check">
            <label>
              <input type="checkbox" checked={show} onChange={() => toggle(!show)} />
              {t('Máscara', 'Mask', 'Máscara')}
            </label>
            {evo ? (
              <label>
                <input type="checkbox" checked={manual} disabled={!show} onChange={() => reference(!manual)} />
                {t('Anotación manual', 'Manual label', 'Anotação manual')}
              </label>
            ) : (
              <label>
                <input
                  type="checkbox"
                  checked={smooth}
                  onChange={() => {
                    smoothRef.current = !smooth
                    stabilize(!smooth)
                  }}
                />
                {t('Estabilizar máscara', 'Stabilise mask', 'Estabilizar máscara')}
              </label>
            )}
          </div>
          <div className="fv-score">
            <b>{(100 * stats.share).toFixed(1)}%</b> {t('píxeles predichos', 'predicted pixels', 'píxeis previstos')} ·{' '}
            {Math.round(frame.ms)} ms {evo && ' · IoU ' + stats.iou.toFixed(3)}
          </div>
          {Math.abs(aspect - 16 / 9) > 0.08 && (
            <small>
              {t(
                'Imagen redimensionada a 16:9 para el modelo.',
                'Frame resized to 16:9 for inference.',
                'Imagem redimensionada para 16:9 para o modelo.',
              )}
            </small>
          )}
          {smooth && (
            <small>
              {frame.aligned
                ? t('Traslación compensada', 'Translation compensated', 'Translação compensada')
                : t(
                    'Sin alineación fiable. Máscara original.',
                    'No reliable alignment. Raw mask.',
                    'Sem alinhamento fiável. Máscara original.',
                  )}
            </small>
          )}
        </>
      )}
    </>
  )
}

function Metrics({ report: r, l, mode }: { report: Report; l: Locale; mode: Mode }) {
  const t = words(l),
    m = r.folds[0],
    s = mode === 'burn' ? r.pinhao : m
  return (
    <>
      <p>
        {t('Evaluación sin estabilizar', 'Evaluation without stabilisation', 'Avaliação sem estabilização')} · {s.frames}{' '}
        {t('imágenes', 'frames', 'imagens')} · ≥ {mode === 'burn' ? 0.5 : m.threshold}
      </p>
      <div className="fv-quality">
        {['IoU', t('Precisión', 'Precision', 'Precisão'), t('Sensibilidad', 'Recall', 'Sensibilidade')].map((label, i) => (
          <div key={label}>
            {label}
            <b>{[s.iou, s.precision, s.recall][i].toFixed(3)}</b>
          </div>
        ))}
      </div>
      {mode === 'burn' && (
        <small>
          {t(
            'Con dos fotogramas previos (−160 y −80 ms)',
            'With two prior frames (−160 and −80 ms)',
            'Com duas imagens anteriores (−160 e −80 ms)',
          )}{' '}
          · IoU {r.pinhao.iou.toFixed(4)} → {r.stabilized.iou.toFixed(4)}
        </small>
      )}
      {mode === 'burn' ? (
        <p>
          {t(
            'Pinhão · Un solo vuelo. La prueba se solapa en tiempo con la validación. Se desconoce la precisión en otros lugares.',
            'Pinhão · One flight. Test and validation overlap in time. Accuracy elsewhere is unknown.',
            'Pinhão · Um voo. Teste e validação sobrepõem-se no tempo. Desempenho noutros locais desconhecido.',
          )}
        </p>
      ) : (
        <>
          <p className="fv-warn">
            {t('Falsos positivos', 'False positives', 'Falsos positivos')} · {r.negative.aboveOnePercent}/{r.negative.frames}{' '}
            {t(
              'imágenes sin humo con ≥1 % marcado en FASDD_UAV.',
              'smoke-free FASDD_UAV frames with ≥1% marked.',
              'imagens sem fumo com ≥1 % marcado em FASDD_UAV.',
            )}
          </p>
          <p>
            {t('Entrenamiento', 'Training', 'Treino')} · {m.train.join(' + ')} ({m.fitFrames})<br />
            {t('Calibración', 'Calibration', 'Calibração')} · {m.calibration} ({m.calibrationFrames})<br />
            {t('Prueba manual', 'Manual test', 'Teste manual')} · Evo ({m.frames})
          </p>
          <details>
            <summary>
              {t('Cuatro modelos por localidad excluida', 'Four models by held-out site', 'Quatro modelos por local excluído')}
            </summary>
            <p>
              {t(
                'Máscaras SAM para entrenar. Solo se usa el modelo probado en Evo.',
                'SAM training masks. Only the model tested on Evo runs here.',
                'Máscaras SAM para treino. Aqui usa-se apenas o modelo testado em Evo.',
              )}
            </p>
            {r.folds.map((f) => (
              <div key={f.site}>
                {f.site} · n={f.frames} · IoU {f.iou.toFixed(3)}
              </div>
            ))}
          </details>
        </>
      )}
      <small>
        {t(
          'Fracción de imagen, sin escala de terreno. Ningún modelo identifica llamas.',
          'Image fraction without ground scale. Neither model identifies flames.',
          'Fração da imagem sem escala de terreno. Nenhum modelo identifica chamas.',
        )}
      </small>
    </>
  )
}
