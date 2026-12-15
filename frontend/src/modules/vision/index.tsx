import {useEvidence} from '../../citation/context'
import { useEffect, useRef, useState } from 'react'
import type { CaseToolsProps, Locale } from '../../contracts/atlasV2'
import { LocalFeed } from '../../components/LocalFeed'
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

export default function Vision({ locale: l, assetUrl }: Pick<CaseToolsProps, 'locale' | 'assetUrl'>) {
  const t = words(l)
  const [source, select] = useState<Source>(),
    [mode, setMode] = useState<Mode>('burn')
  const [live, setLive] = useState(false)
  const [example, pick] = useState(0),
    [version, reset] = useState(0)
  const [retryReport, reloadReport] = useState(0)
  const [report, setReport] = useState<Report | null>(),
    reportUrl = assetUrl(base + 'evaluation.json')
  const local = !!source && typeof source !== 'string',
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
  useEvidence(()=>source && !live ? {lines:['Fireline Vision · '+mode,model.split('/').pop()!,
    ...(local?[]:[evo?'Evo · '+example:'Pinhão',reportUrl])]}:undefined)
  const input = local ? source : assetUrl(evo ? base + 'evo-' + example + '.png' : clip)
  const burn = t('Suelo quemado', 'Burned ground', 'Solo queimado'),
    smoke = t('Humo', 'Smoke', 'Fumo')
  return (
    <section className="fa-vision" lang={l}>
      <p>
        {t(
          'Elige un vídeo de dron para buscar humo o suelo quemado. El archivo se analiza en tu dispositivo. También puedes probar con uno de los dos ejemplos.',
          'Choose drone footage to look for smoke or burned ground. Your file stays on this device. You can also try one of the two examples.',
          'Escolha um vídeo de drone para procurar fumo ou solo queimado. O ficheiro fica neste dispositivo. Também pode usar um dos dois exemplos.',
        )}
      </p>
      <div className="fv-switch">
        <label className={!source || local ? 'fv-active' : ''}>
          {t('Elegir vídeo', 'Choose video', 'Escolher vídeo')}
          <input
            type="file"
            accept="video/*"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) {
                setLive(false)
                select(f)
                reset((v) => v + 1)
              }
              e.target.value = ''
            }}
          />
        </label>
      </div>
      <div className="fv-switch">
        <strong>{t('Ejemplos', 'Examples', 'Exemplos')}</strong>
        <button
          aria-pressed={source === 'pinhao'}
          onClick={() => {
            setLive(false)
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
            setLive(false)
            select('evo')
            setMode('smoke')
          }}
        >
          Evo
        </button>

      </div>
      {!source && <p>{t('En Pinhão puedes comparar el suelo quemado con un dibujo hecho a mano. En Evo puedes comprobar dónde se equivocó el modelo al identificar humo.',
        'In Pinhão, compare burned ground with a hand-drawn outline. In Evo, check where the smoke model made mistakes.',
        'Em Pinhão, compare a área ardida com um contorno desenhado à mão. Em Evo, veja onde falhou o modelo de deteção de fumo.')}</p>}
      {source && <>
      {local && (
        <p>
          {t(
            'Tu vídeo no sale de este dispositivo: se analiza aquí, sin subirlo.',
            'Your video stays on this device: it is analysed here, never uploaded.',
            'O seu vídeo não sai deste dispositivo: é analisado aqui, sem envio.',
          )}
        </p>
      )}
      {local ? (
        <>
          <div className="fv-switch">
            <button aria-pressed={!live && mode === 'burn'} onClick={() => {setLive(false); setMode('burn')}}>
              {burn}
            </button>
            <button aria-pressed={!live && mode === 'smoke'} disabled={!report} onClick={() => {setLive(false);setMode('smoke')}}>
              {smoke}
            </button>
            <button aria-pressed={live} onClick={()=>setLive(true)}>
              {t('Ver en directo', 'Live overlay', 'Ver em direto')}
            </button>
          </div>
          <p className="fv-warn">
            {t(
              'El modelo no se ha probado con imágenes como estas. Puede confundir sombras o nubes. No confirma fuego ni sirve para alertas.',
              'The model has not been tested on footage like this. Shadows or clouds can mislead it. It cannot confirm fire or raise alerts.',
              'O modelo não foi testado com imagens como estas. Sombras ou nuvens podem enganá-lo. Não confirma fogo nem serve para alertas.',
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
      {local && live ? <LiveFile file={source} locale={l} close={()=>{setLive(false);select(undefined)}}/> : mode === 'burn' || report ? (
        <Player
          key={[version, mode, evo, example, local].join()}
          {...{ input, evo, l, model, mode }}
          threshold={mode === 'burn' ? 0.5 : report!.folds[0].threshold}
          retry={() => reset((v) => v + 1)}
        />
      ) : null}
      </>}
      {report ? (
        source && !live && <Metrics {...{ report, l, mode }} />
      ) : report === null ? (
        <button onClick={() => reloadReport((v) => v + 1)}>
          {t('Sin resultados de las pruebas. Reintentar', 'Test results unavailable. Retry', 'Sem resultados dos testes. Tentar novamente')}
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

function LiveFile({file, locale, close}:{file:File;locale:Locale;close:()=>void}) {
  const [url, setUrl] = useState<string>()
  useEffect(()=>{
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    return ()=>URL.revokeObjectURL(objectUrl)
  },[file])
  return <div className="fv-live">{url && <LocalFeed url={url} name={file.name} locale={locale} close={close}/>}</div>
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
        aria-label={t('Imagen con la zona marcada por el modelo', 'Image with the area marked by the model', 'Imagem com a zona marcada pelo modelo')}
      />
      {error ? (
        <button onClick={retry}>
          {t(
            'No se pudo cargar el vídeo o el modelo. Reintentar',
            'The video or the model could not be loaded. Retry',
            'Não foi possível carregar o vídeo ou o modelo. Tentar novamente',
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
                {playing ? t('Pausa', 'Pause', 'Pausa') : t('Reproducir', 'Play', 'Reproduzir')}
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
            <a href={'?incident=pinhao-2019-03-01&mode=drones&t=' + at.toFixed(2) + '&lang=' + l}>
              {t('Ver este instante en el vuelo de Pinhão', 'See this moment in the Pinhão flight', 'Ver este instante no voo de Pinhão')} ↗
            </a>
          )}
          <div className="fv-check">
            <label>
              <input type="checkbox" checked={show} onChange={() => toggle(!show)} />
              {t('Mostrar la zona marcada', 'Show the marked area', 'Mostrar a zona marcada')}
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
                {t('Estabilizar entre fotogramas', 'Stabilise between frames', 'Estabilizar entre imagens')}
              </label>
            )}
          </div>
          <div className="fv-score">
            <b>{(100 * stats.share).toFixed(1)} %</b> {t('de la imagen marcado', 'of the image marked', 'da imagem marcado')} ·{' '}
            {Math.round(frame.ms)} ms{' '}
            {evo && ' · IoU ' + stats.iou.toFixed(3)}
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
                ? t('Movimiento de la cámara compensado', 'Camera shift compensated', 'Movimento da câmara compensado')
                : t(
                    'No se pudo alinear: se muestra sin estabilizar.',
                    'Could not align: shown without stabilisation.',
                    'Não foi possível alinhar: mostra-se sem estabilizar.',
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
        {t('Acierto medido sin estabilizar en', 'Accuracy measured without stabilisation on', 'Acerto medido sem estabilizar em')} {s.frames}{' '}
        {t('imágenes de prueba · umbral', 'test frames · threshold', 'imagens de teste · limiar')} ≥ {mode === 'burn' ? 0.5 : m.threshold}
      </p>
      <div className="fv-quality">
        {['IoU', t('Precisión', 'Precision', 'Precisão'), t('Sensibilidad', 'Recall', 'Sensibilidade')].map((label, i) => (
          <div key={label}>
            {label}
            <b>{[s.iou, s.precision, s.recall][i].toFixed(3)}</b>
          </div>
        ))}
      </div>
      <small>
        {t(
          'De 0 a 1. IoU: coincidencia con la anotación manual. Precisión: parte de lo marcado que es correcta. Sensibilidad: parte de lo anotado que se marca.',
          'From 0 to 1. IoU: overlap with the manual label. Precision: share of the marked area that is right. Recall: share of the labelled area that is marked.',
          'De 0 a 1. IoU: coincidência com a anotação manual. Precisão: parte do marcado que está certa. Sensibilidade: parte do anotado que é marcada.',
        )}
      </small>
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
            'Pinhão · Un solo vuelo. La prueba se solapa en el tiempo con la validación. No se sabe cuánto acierta en otros lugares.',
            'Pinhão · One flight. Test and validation overlap in time. Accuracy elsewhere is unknown.',
            'Pinhão · Um só voo. O teste sobrepõe-se no tempo à validação. Não se sabe quanto acerta noutros locais.',
          )}
        </p>
      ) : (
        <>
          <p className="fv-warn">
            {t('Falsas alarmas', 'False alarms', 'Falsos alarmes')} · {r.negative.aboveOnePercent}/{r.negative.frames}{' '}
            {t(
              'imágenes sin humo (FASDD_UAV) en las que marcó al menos el 1 %.',
              'smoke-free frames (FASDD_UAV) where it marked at least 1%.',
              'imagens sem fumo (FASDD_UAV) em que marcou pelo menos 1 %.',
            )}
          </p>
          <p>
            {t('Entrenamiento', 'Training', 'Treino')} · {m.train.join(' + ')} ({m.fitFrames})<br />
            {t('Calibración', 'Calibration', 'Calibração')} · {m.calibration} ({m.calibrationFrames})<br />
            {t('Prueba con anotación manual', 'Test against manual labels', 'Teste com anotação manual')} · Evo ({m.frames})
          </p>
          <details>
            <summary>
              {t('Cuatro modelos, cada uno probado en un lugar que no vio', 'Four models, each tested on a site it never saw', 'Quatro modelos, cada um testado num local que não viu')}
            </summary>
            <p>
              {t(
                'Se entrenaron con zonas marcadas automáticamente (SAM). Aquí solo se usa el modelo probado en Evo.',
                'Trained on automatically marked areas (SAM). Only the model tested on Evo runs here.',
                'Treinados com zonas marcadas automaticamente (SAM). Aqui usa-se apenas o modelo testado em Evo.',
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
          'Los porcentajes son parte de la imagen, no superficie en el terreno. Ningún modelo detecta llamas.',
          'Percentages are shares of the image, not ground area. Neither model detects flames.',
          'As percentagens são parte da imagem, não área no terreno. Nenhum modelo deteta chamas.',
        )}
      </small>
    </>
  )
}
