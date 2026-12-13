import { useEffect, useRef, useState } from 'react'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import { number, translate, utc } from '../../i18n/field'
import { download } from '../twin3d/shared'

export function Teaching({ p, recording, set }: { p: CaseToolsProps; recording: boolean; set: (on: boolean) => void }) {
  const {
    locale,
    steps,
    step,
    seek,
    engine: { map },
  } = p
  const t = translate(locale)
  const [failed, error] = useState(false)
  const recorder = useRef<MediaRecorder | null>(null)
  const supported = typeof MediaRecorder !== 'undefined' && typeof map.getCanvas().captureStream === 'function'
  const mime =
    supported &&
    ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/mp4', 'video/webm'].find((s) =>
      MediaRecorder.isTypeSupported(s),
    )
  useEffect(
    () => () => {
      if (recorder.current?.state === 'recording') recorder.current.stop()
    },
    [],
  )
  const record = () => {
    if (!mime) return
    if (recorder.current?.state === 'recording') return recorder.current.stop()
    let stream: MediaStream | undefined
    let timer = 0
    const stop = () => {
      stream?.getTracks().forEach((track) => track.stop())
      clearInterval(timer)
      recorder.current = null
      set(false)
    }
    try {
      error(false)
      stream = map.getCanvas().captureStream(24)
      const rec = (recorder.current = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5000000 }))
      const chunks: Blob[] = []
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data)
      }
      rec.onstop = () => {
        stop()
        if (chunks.length)
          download(p.entry.id + (mime.includes('mp4') ? '.mp4' : '.webm'), new Blob(chunks, { type: mime }), mime)
        else error(true)
      }
      rec.onerror = () => {
        stop()
        error(true)
      }
      rec.start(1000)
      timer = window.setInterval(() => map.triggerRepaint(), 1000 / 24)
      set(true)
    } catch {
      stop()
      error(true)
    }
  }
  const end = steps.length - 1
  const chapters = [...new Set([0, Math.floor(end / 2), end])]
  const current = steps[step],
    previous = steps[step - 1]
  return (
    <>
      <div className="ft-block">
        <h3>{t('Para dar clase', 'For teaching', 'Para dar aulas')}</h3>
        {end < 1 ? (
          <p>
            {t(
              'Hacen falta al menos dos mapas con fecha, y este incendio no los tiene.',
              'At least two dated maps are needed, and this fire lacks them.',
              'São precisos pelo menos dois mapas datados, e este incêndio não os tem.',
            )}
          </p>
        ) : (
          <>
            <small>
              {t(
                'Elige un momento: cada uno trae una pregunta para debatir y sus datos.',
                'Choose a moment: each brings a question to discuss and its data.',
                'Escolha um momento: cada um traz uma pergunta para debater e os seus dados.',
              )}
            </small>
            <div className="ft-actions">
              {chapters.map((i, j) => (
                <button key={i} aria-pressed={step === i} onClick={() => seek(i)}>
                  {j + 1} ·{' '}
                  {i === 0
                    ? t('Inicio', 'Start', 'Início')
                    : i === end
                      ? t('Cierre', 'End', 'Fim')
                      : t('Evolución', 'Change', 'Evolução')}
                </button>
              ))}
            </div>
            <p>
              {step <= 0
                ? t(
                    '¿Qué sabemos del lugar antes del primer mapa? ¿Conocemos el punto de ignición?',
                    'What do we know before the first map? Do we know the ignition point?',
                    'O que sabemos antes do primeiro mapa? Conhecemos o ponto de ignição?',
                  )
                : step === end
                  ? t(
                      '¿Qué falta para tratar este contorno como definitivo?',
                      'What evidence would make this outline final?',
                      'Que dados faltam para considerar este limite definitivo?',
                    )
                  : t(
                      '¿Cambió la cobertura o el área del mapa?',
                      'Did observation coverage or mapped area change?',
                      'Mudou a cobertura ou a área cartografada?',
                    )}
            </p>
            {current && (
              <details key={step}>
                <summary>{t('Ver los datos', 'Show the data', 'Ver os dados')}</summary>
                <p>
                  {p.entry.collection === 'world' && p.entry.chronicle ? current.time.slice(0, 10) : utc(current.time)} ·{' '}
                  {number(locale, current.ha, 2)} ha · {current.source ?? p.entry.source}
                </p>
                {previous && (
                  <p>
                    {t('Cambio desde el mapa anterior', 'Change since the previous map', 'Alteração desde o mapa anterior')} ·{' '}
                    {number(locale, current.ha - previous.ha, 2)} ha {t('en', 'in', 'em')}{' '}
                    {number(locale, (Date.parse(current.time) - Date.parse(previous.time)) / 3600000, 2)} h
                  </p>
                )}
                <p>
                  {step === 0
                    ? t(
                        'Una primera delimitación no identifica el origen.',
                        'A first outline cannot identify the origin.',
                        'A primeira delimitação não identifica a origem.',
                      )
                    : t(
                        'La diferencia puede incluir revisiones o cambios de cobertura. No mide velocidad de propagación.',
                        'Differences can include revisions or coverage changes. They do not measure spread rate.',
                        'A diferença pode incluir revisões ou mudanças de cobertura. Não mede a velocidade de propagação.',
                      )}
                </p>
              </details>
            )}
            <div className="ft-actions">
              <button disabled={step <= 0} onClick={() => seek(step - 1)}>
                {t('Anterior', 'Previous', 'Anterior')}
              </button>
              <span>
                {step + 1} / {steps.length}
              </span>
              <button disabled={step >= end} onClick={() => seek(step + 1)}>
                {t('Siguiente', 'Next', 'Seguinte')}
              </button>
            </div>
          </>
        )}
      </div>
      <div className="ft-block">
        <h3>{t('Vídeo del mapa', 'Map video', 'Vídeo do mapa')}</h3>
        <p>
          {mime
            ? t(
                'Graba lo que se ve en el mapa, sin sonido. Mientras tanto puedes cambiar de momento o mover la vista. Incluye los créditos al compartirlo.',
                'Records what the map shows, without sound. Meanwhile you can change moment or move the view. Include the credits when sharing.',
                'Grava o que se vê no mapa, sem som. Entretanto pode mudar de momento ou mover a vista. Inclua os créditos ao partilhar.',
              )
            : t(
                'Este navegador no permite grabar el mapa.',
                'Map recording unavailable in this browser.',
                'Este navegador não permite gravar o mapa.',
              )}
        </p>
        <button disabled={!mime} aria-pressed={recording} onClick={record}>
          {recording
            ? t('Detener y descargar', 'Stop and download', 'Parar e descarregar')
            : t('Grabar vídeo', 'Record video', 'Gravar vídeo')}
        </button>
        {failed && <p role="alert">{t('La grabación falló. Vuelve a intentarlo.', 'The recording failed. Try again.', 'A gravação falhou. Tente de novo.')}</p>}
      </div>
    </>
  )
}
