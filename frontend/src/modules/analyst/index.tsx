import { memo, useState } from 'react'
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
      t('¿Qué superficie ardió?', 'How much area burned?', 'Que área ardeu?'),
      t('¿Cuándo creció más rápido?', 'When did it grow fastest?', 'Quando cresceu mais rápido?'),
      t('¿Qué cambió en este paso?', 'What changed at this step?', 'O que mudou neste passo?'),
      t('¿Mayor retraso de entrega?', 'Longest delivery delay?', 'Maior atraso na entrega?'),
      t('¿Pico de FRP?', 'Peak FRP?', 'Pico de FRP?'),
      t('¿Cuántas detecciones?', 'How many detections?', 'Quantas deteções?'),
      t('¿Viento máximo?', 'Highest wind?', 'Vento máximo?'),
      t('¿Qué perímetro tenía?', 'How long was the perimeter?', 'Qual era o perímetro?'),
      t('¿Área en Natura 2000?', 'Area in Natura 2000?', 'Área em Natura 2000?'),
      t('¿Cuál es el dNBR?', 'What was the dNBR?', 'Qual foi o dNBR?'),
      t('¿Temperatura máxima?', 'Highest temperature?', 'Temperatura máxima?'),
      t('¿Humedad máxima?', 'Highest humidity?', 'Humidade máxima?'),
      t('¿Intervalo entre mapas?', 'Time between maps?', 'Intervalo entre mapas?'),
      t('¿Cuánto desnivel?', 'Elevation range?', 'Qual o desnível?'),
    ].filter((q) => answer(props, q))
    const [draft, edit] = useState(''),
      [asked, ask] = useState('')
    const q = asked || suggestions[0]
    const finding = q ? answer(props, q) : null
    return (
      <section className="fa-ask" lang={l}>
        <strong>{entry.name || entry.id}</strong>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (draft.trim()) ask(draft.trim())
          }}
        >
          <input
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
          <summary>{t('Más consultas y límites', 'Questions and limits', 'Mais perguntas e limites')}</summary>
          <p>
            {t(
              'Cálculos locales por palabras clave. Prueba una variable por consulta. Puedes indicar «paso 2» o una fecha ISO exacta.',
              'Local keyword matching. Ask about one variable at a time. Specify “step 2” or an exact ISO date.',
              'Cálculos locais por palavras-chave. Use uma variável por pergunta. Indique «passo 2» ou uma data ISO exata.',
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
        <div aria-live="polite">
          {q && <p>{q}</p>}
          {finding ? (
            <Evidence key={q} item={finding} props={props} />
          ) : (
            <p>
              {t(
                'No puedo calcularlo con esta pregunta y los datos del caso. Prueba una consulta disponible.',
                'I cannot calculate that from this question and the case data. Try an available question.',
                'Não consigo calcular com esta pergunta e os dados do caso. Experimente uma pergunta disponível.',
              )}
            </p>
          )}
        </div>
      </section>
    )
  },
  (prev, next) =>
    prev.entry === next.entry &&
    prev.step === next.step &&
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
  const jump = new URLSearchParams(a.href).has('step')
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
      <a
        className="fa-jump"
        href={a.href}
        onClick={(e) => {
          if (jump && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
            e.preventDefault()
            props.seek(a.index)
          }
        }}
      >
        {a.time || t('Registro', 'Record', 'Registo')} ↗
      </a>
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
      <details>
        <summary>
          {t('Valores en orden de observación', 'Values in observation order', 'Valores por ordem de observação')} · {nums.length}/
          {series.length}
        </summary>
        <div className="fa-values">
          {series.map((p, i) => (
            <div key={i}>
              {timeline ? <button onClick={() => props.seek(i)}>{p.time} ↗</button> : <span>{p.time || '—'}</span>}
              <b>{p.value == null ? '—' : f(p.value) + ' ' + a.unit}</b>
            </div>
          ))}
        </div>
      </details>
      <pre>{a.formula}</pre>
      <p>{a.uncertainty}</p>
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
