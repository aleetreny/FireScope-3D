import { memo, useLayoutEffect, useRef, useState } from 'react'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import { answer, format, words, type Finding } from './engine'
import './style.css'

export default function Analyst(props: CaseToolsProps) {
  return <Panel key={[props.entry.id, props.entry.year, props.locale].join('-')} {...props} />
}

const Panel = memo(
  function Panel(props: CaseToolsProps) {
    const { locale: l, entry } = props,
      t = words(l)
    const suggestions = [
      t('¿Qué superficie se registró?', 'What area was recorded?', 'Que área foi registada?'),
      t('¿Cómo avanzó el incendio?', 'How did the fire spread?', 'Como avançou o incêndio?'),
      t('¿Cuándo creció más rápido el área del mapa?', 'When did the mapped area grow fastest?', 'Quando cresceu mais rápido a área do mapa?'),
      t('¿Qué cambió en este mapa?', 'What changed on this map?', 'O que mudou neste mapa?'),
      t('¿Qué mapa tardó más en entregarse?', 'Which map had the longest delivery delay?', 'Que mapa demorou mais na entrega?'),
      t('¿Cuándo detectó más calor el satélite (FRP)?', 'When did satellites record the most heat (FRP)?', 'Quando detetou o satélite mais calor (FRP)?'),
      t('¿Cuántos focos de calor vio el satélite?', 'How many heat detections did satellites record?', 'Quantos focos de calor viu o satélite?'),
      t('¿Viento máximo?', 'Highest wind?', 'Vento máximo?'),
      t('¿Qué longitud tenía el perímetro?', 'How long was the perimeter?', 'Que comprimento tinha o perímetro?'),
      t('¿Cuánta área protegida (Natura 2000) ardió?', 'How much protected land (Natura 2000) burned?', 'Que área protegida (Natura 2000) ardeu?'),
      t('¿Qué severidad midió el satélite (dNBR)?', 'What severity did satellites measure (dNBR)?', 'Que severidade mediu o satélite (dNBR)?'),
      t('¿Temperatura máxima?', 'Highest temperature?', 'Temperatura máxima?'),
      t('¿Humedad máxima?', 'Highest humidity?', 'Humidade máxima?'),
      t('¿Tiempo entre mapas?', 'Time between maps?', 'Tempo entre mapas?'),
      t('¿Cuánto desnivel?', 'Elevation range?', 'Qual o desnível?'),
    ].filter((q) => answer(props, q))
    const [draft, edit] = useState(''),
      [request, submit] = useState<{ question: string }>()
    const input = useRef<HTMLInputElement>(null)
    const response = useRef<HTMLDivElement>(null)
    const ask = (question: string) => submit({ question })
    // A map sheet can be shorter than the list of questions. Reveal the
    // response on explicit requests only, never on load or timeline changes.
    useLayoutEffect(() => {
      const target = response.current
      if (!request || !target) return
      const panel = target.closest('.scroll')?.getBoundingClientRect()
      const bounds = target.getBoundingClientRect()
      if (bounds.top < (panel?.top ?? 0) || bounds.bottom > (panel?.bottom ?? innerHeight)) {
        target.focus({ preventScroll: true })
        target.scrollIntoView({ block: 'start' })
      }
    }, [request])
    const q = request?.question || suggestions[0]
    const finding = q ? answer(props, q) : null
    return (
      <section className="fa-ask" lang={l}>
        <strong>{entry.name || entry.id}</strong>
        {props.knownSteps&&props.knownSteps.length<props.steps.length&&<p role="status">
          {t('Respuestas limitadas a los mapas disponibles. Avanza la cronología para incluir más.','Only available maps are used. Advance the timeline to include more.','Respostas limitadas aos mapas disponíveis. Avance na cronologia para incluir mais.')}
          {' '}{props.knownSteps.length}/{props.steps.length}
        </p>}
        <p>
          {t(
            'Elige una pregunta para ver la cifra, su fuente y cómo se calculó. También puedes escribir la tuya sobre un solo dato de este incendio.',
            'Choose a question to see the figure, its source and the calculation. You can also ask about one measurement for this fire.',
            'Escolha uma pergunta para ver o valor, a fonte e o cálculo. Também pode escrever uma pergunta sobre um único dado deste incêndio.',
          )}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (draft.trim()) ask(draft.trim())
          }}
        >
          <input
            ref={input}
            type="text"
            value={draft}
            maxLength={200}
            placeholder={t('Pregunta sobre este incendio', 'Ask about this fire', 'Pergunte sobre este incêndio')}
            aria-label={t('Pregunta', 'Question', 'Pergunta')}
            onChange={(e) => edit(e.target.value)}
          />
          <button disabled={!draft.trim()}>{t('Calcular', 'Calculate', 'Calcular')}</button>
        </form>
        <div className="fa-examples">
          {suggestions.slice(0, 4).map((s) => (
            <button
              key={s}
              aria-pressed={s === q}
              onClick={() => {
                ask(s)
                edit(s)
              }}
            >
              {s}
            </button>
          ))}
        </div>
        <details>
          <summary>{t('Más preguntas y límites', 'More questions and limits', 'Mais perguntas e limites')}</summary>
          <p>
            {t(
              'Reconoce palabras clave. Pregunta por un solo dato cada vez. Puedes indicar un mapa («mapa 2») o una fecha exacta (2025-08-14). No explica causas ni predice.',
              'It recognises keywords. Ask about one figure at a time. You can name a map (“map 2”) or an exact date (2025-08-14). It does not explain causes or predict.',
              'Reconhece palavras-chave. Pergunte por um só dado de cada vez. Pode indicar um mapa («mapa 2») ou uma data exata (2025-08-14). Não explica causas nem prevê.',
            )}
          </p>
          <div className="fa-examples">
            {suggestions.slice(4).map((s) => (
              <button
                key={s}
                onClick={() => {
                  ask(s)
                  edit(s)
                }}
              >
                {s}
              </button>
            ))}
          </div>
        </details>
        <div aria-live="polite" ref={response} tabIndex={-1}>
          {q && <p>{q}</p>}
          {finding ? (
            <Evidence key={q} item={finding} props={props} />
          ) : (
            <p>
              {t(
                'No puedo calcularlo con esta pregunta y los datos de este incendio. Prueba uno de los ejemplos.',
                'I cannot calculate that from this question and this fire’s data. Try one of the examples.',
                'Não consigo calcular com esta pergunta e os dados deste incêndio. Experimente um dos exemplos.',
              )}
            </p>
          )}
        </div>
        {request && (
          <button onClick={() => {
            input.current?.focus({ preventScroll: true })
            input.current?.select()
            input.current?.scrollIntoView({ block: 'start' })
          }}>{t('Otra pregunta', 'Ask another question', 'Outra pergunta')}</button>
        )}
      </section>
    )
  },
  (prev, next) =>
    prev.entry === next.entry &&
    prev.step === next.step && prev.knownSteps===next.knownSteps && prev.clockMs===next.clockMs && prev.clockBasis===next.clockBasis &&
    prev.locale === next.locale &&
    prev.steps === next.steps &&
    prev.context === next.context &&
    prev.analysis === next.analysis &&
    prev.profile === next.profile &&
    prev.spectral === next.spectral &&
    prev.seek === next.seek,
)

function Evidence({ item: a, props }: { item: Finding; props: CaseToolsProps }) {
  const t = words(props.locale),
    f = (n: number) => format(props.locale, n)
  const series = a.points
  const nums = series.flatMap((p) => (p.value == null ? [] : [p.value]))
  const lo = Math.min(...nums, 0),
    hi = Math.max(...nums, 0)
  const y = (v: number) => 8 + ((hi - v) / (hi - lo || 1)) * 66
  const w = 280 / series.length
  const target = new URLSearchParams(a.href)
  const jump = target.has('step')
  const canSeek = jump || target.has('time') || target.has('t')
  target.set('lang', props.locale)
  const timeline =
    props.steps.length > 1 &&
    !props.entry.incident &&
    props.steps.length === series.length &&
    series.every(
      (p, i) =>
        p.time === (props.entry.collection === 'world' ? props.steps[i].time.slice(0, 10) : props.steps[i].time) &&
        Number.isFinite(Date.parse(p.time)),
    )
  return (
    <article>
      <h3>{a.text}</h3>
      {a.time && <time>{a.time}</time>}
      {canSeek && <a
          className="fa-jump"
          href={'?' + target}
          onClick={(e) => {
            if (jump && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
              e.preventDefault()
              props.seek(a.index)
            }
          }}
        >
          {t('Ver ese momento en el mapa','Show that moment on the map','Ver esse momento no mapa')} ↗
      </a>}
      <p>{a.uncertainty}</p>
      {nums.length>1 && <>
        <svg role="img" aria-label={a.text} viewBox="0 0 280 82">
          <path d={'M0 ' + y(0) + 'h280'} stroke="#a9a597" />
          {series.map(({ value: v, time }, i) =>
            v == null ? null : (
              <rect
                key={i}
                x={i * w + w * 0.08}
                y={Math.min(y(0), y(v))}
                width={w * 0.84}
                height={Math.max(1, Math.abs(y(0) - y(v)))}
                fill={time === a.time ? '#bc4422' : '#356057'}
              >
                <title>
                  {time} · {f(v)} {a.unit}
                </title>
              </rect>
            ),
          )}
        </svg>
        <div className="fa-limits">
          <span>{series[0]?.time}</span>
          <span>{series.length > 1 && series[series.length - 1].time}</span>
        </div>
      </>}
      <details>
        <summary>
          {t('Cómo se calculó', 'How it was calculated', 'Como se calculou')}
          {series.length > 1 && ' · ' + nums.length + '/' + series.length}
        </summary>
        <pre>{a.formula}</pre>
        <div className="fa-values">
          {series.map((p, i) => (
            <div key={i}>
              {timeline ? <button onClick={() => props.seek(i)}>{p.time} ↗</button> : <span>{p.time || '—'}</span>}
              <b>{p.value == null ? '—' : f(p.value) + ' ' + a.unit}</b>
            </div>
          ))}
        </div>
      </details>
      <small>{t('Fuentes', 'Sources', 'Fontes')}</small>
      {a.sources.map((s) =>
        /^https?:\/\//i.test(s.url) ? (
          <a key={s.id} href={s.url} target="_blank" rel="noreferrer">
            {s.title} ↗
          </a>
        ) : (
          <div key={s.id}>{s.title}</div>
        ),
      )}
    </article>
  )
}
