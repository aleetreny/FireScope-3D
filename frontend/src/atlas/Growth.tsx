import { area, n, when, series, type Step } from './data'

interface Props {
  steps: Step[]
  index: number
  onJump: (i: number) => void
  delivery: boolean
  regional: boolean
}
export default function Growth({ steps, index, onJump, delivery, regional }: Props) {
  const data = series(steps, delivery),
    last = data.length - 1,
    focus = data[index]
  const duration = data[last].hours || 1
  const peak = Math.max(...data.map((r) => r.ha))
  const rateMax = Math.max(...data.map((r) => Math.abs(r.rate)), 0.1)
  const px = (h: number) => (1000 * h) / duration
  const py = (v: number) => 76 - (68 * v) / peak
  const x = px(focus.hours)
  function choose(e: React.PointerEvent) {
    const box = e.currentTarget.getBoundingClientRect()
    const h = ((e.clientX - box.left) / box.width) * duration
    const i = data.reduce((best, r, i) => (Math.abs(r.hours - h) < Math.abs(data[best].hours - h) ? i : best), 0)
    if (i !== index) onJump(i)
  }
  return (
    <>
      <div className="fa-chart-key">
        <b>Mapped area</b> {area(focus.ha)}
        {regional ? (
          <span>Analysed · {((steps[index].seen ?? 0) * 100).toFixed(1)}%</span>
        ) : (
          <>
            <span>Net change</span> {index ? n(focus.rate) + ' ha/h over ' + focus.gap.toFixed(1) + ' h' : 'First map'}
          </>
        )}
      </div>
      <svg
        className="fa-chart"
        viewBox="0 0 1000 84"
        preserveAspectRatio="none"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          choose(e)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) choose(e)
        }}
        tabIndex={0}
        role="slider"
        aria-label="Time of mapped perimeter"
        aria-valuemin={1}
        aria-valuemax={last + 1}
        aria-valuenow={index + 1}
        aria-valuetext={when(focus.time) + ' · ' + area(focus.ha)}
        onKeyDown={(e) => {
          if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) {
            e.preventDefault()
            onJump(
              e.key === 'End'
                ? last
                : e.key === 'Home'
                  ? 0
                  : Math.max(0, Math.min(last, index + (e.key === 'ArrowRight' ? 1 : -1))),
            )
          }
        }}
      >
        {[10, 43, 76].map((y) => (
          <path key={y} d={'M0 ' + y + ' H1000'} stroke="#d6cfc3" strokeDasharray="4 3" />
        ))}
        {data.map((d, i) => {
          const h = regional ? 65 * (steps[i].seen ?? 0) : (65 * Math.abs(d.rate)) / rateMax
          return i > 0 ? (
            <rect
              key={i}
              x={px(data[i - 1].hours)}
              width={Math.max(0.4, px(d.gap) - 1)}
              y={76 - h}
              height={h}
              fill={regional ? '#99b8b5' : d.rate < 0 ? '#6495a5' : '#ee9141'}
              opacity={i === index ? 1 : 0.62}
            >
              <title>
                {when(d.time)} · {area(d.ha)}
                {regional ? '' : ' · ' + n(d.rate) + ' ha/h'}
              </title>
            </rect>
          ) : null
        })}
        <polyline
          points={data.map((d) => px(d.hours) + ',' + py(d.ha)).join(' ')}
          stroke="#40362f"
          strokeWidth="2"
          fill="none"
        />
        {data.map((d, i) => (
          <circle key={i} cx={px(d.hours)} cy={py(d.ha)} r={2.6} fill="#40362f" />
        ))}
        <line x1={x} x2={x} y1={0} y2={84} stroke="#ca3e22" strokeWidth="2" />
        <circle r={5} cx={x} cy={py(focus.ha)} fill="#ca3e22" stroke="#fff" strokeWidth="2" />
      </svg>
    </>
  )
}

export function TwinTrace({ a, b, elapsed }: { a: Step[]; b: Step[]; elapsed: number }) {
  const left = series(a),
    right = series(b)
  const end = Math.max(...[...left, ...right].map((s) => s.hours)),
    peak = Math.max(...[...left, ...right].map((s) => s.ha))
  return (
    <div className="fa-trace">
      <small>Area · 0–{area(peak)} · left solid / right dashed</small>
      <svg viewBox="0 0 720 80" preserveAspectRatio="none" role="img" aria-label="Area by hours since the first map">
        {[left, right].map((data, i) => (
          <polyline
            key={i}
            fill="none"
            strokeWidth="2.5"
            stroke={i ? 'white' : '#ff873b'}
            strokeDasharray={i ? '5 3' : undefined}
            points={data.map((r) => (720 * r.hours) / end + ',' + (78 - (75 * r.ha) / peak)).join(' ')}
          />
        ))}
        <path d={'M' + (720 * elapsed) / end + ' 0v80'} stroke="#ffd38a" strokeWidth="2" />
      </svg>
      <small>
        0–{end.toFixed(1)} hours from first map · cursor +{elapsed.toFixed(1)} h
      </small>
    </div>
  )
}
