import { useEffect, useMemo, useState } from 'react'
import {
  area,
  assets,
  country,
  n,
  series,
  extent,
  getStudy,
  neighbours,
  range,
  when,
  type Entry,
  type Step,
  type Study,
} from './data'
import { Icon } from '../components/Icon'
import Terrain from './Terrain'
import Growth, { TwinTrace } from './Growth'

interface Props {
  row: Entry
  all: Entry[]
  q: URLSearchParams
  go: (changes: Record<string, string | undefined>, replace?: boolean) => void
}
function useStudy(row?: Entry) {
  const [result, set] = useState<{ row: Entry; study?: Study; error?: string }>()
  useEffect(() => {
    if (!row) return
    const c = new AbortController()
    getStudy(row, c.signal)
      .then((study) => {
        if (!c.signal.aborted) set({ row, study })
      })
      .catch((e) => {
        if (!c.signal.aborted) set({ row, error: e.message })
      })
    return () => c.abort()
  }, [row])
  return result?.row === row ? result : undefined
}

export default function StudyView({ row, all, q, go }: Props) {
  const result = useStudy(row),
    study = result?.study
  const isEMS = row.id === 'ourense',
    delivery = isEMS && q.get('clock') === 'delivery'
  const [playing, play] = useState(false)
  const steps = useMemo(() => {
    const s = study?.steps ?? []
    return delivery ? [...s].sort((a, b) => a.delivered!.localeCompare(b.delivered!)) : s
  }, [study, delivery])
  const last = steps.length - 1
  const i = Math.max(0, Math.min(last, (parseInt(q.get('step') || '') || steps.length) - 1))
  const current = steps[i]
  const matches = useMemo(() => (isEMS || !row.ha ? [] : neighbours(row, all)), [row, all, isEMS])
  const other = matches.find((r) => r.row.id === q.get('against'))?.row
  const pair = useStudy(other)
  const jump = (index: number) => go({ step: String(index + 1) }, true)
  useEffect(() => {
    if (!playing) return
    if (i >= last) {
      play(false)
      return
    }
    const handle = setTimeout(() => go({ step: String(i + 2) }, true), 1050)
    return () => clearTimeout(handle)
  }, [playing, i, last, go])
  if (result?.error)
    return (
      <div role="alert" className="fa-status">
        {result.error} <a href={row.url}>Source ↗</a>
      </div>
    )
  if (!study)
    return (
      <div role="status" className="fa-status">
        Reading source maps…
      </div>
    )
  const trace = series(steps, delivery)
  const fastest = Math.max(...trace.map((t) => t.rate))
  const c = study.context,
    w = c?.weather
  const h = w && current ? Math.floor((Date.parse(current.time) - Date.parse(w.start)) / 3600000) : -1
  const met = w?.rows[h]
  const stamp = (s: Step) => when(delivery ? s.delivered! : s.time)
  const related = all.filter((r) => row.related?.includes(r.id))
  const effisId = row.effisId ?? (row.id.startsWith('es-effis-') ? Number(row.id.slice(9)) : undefined)
  const compare = (id?: string) => go({ against: id })
  return (
    <main className="fa-layout">
      <section className="fa-left">
        {other ? (
          <div className="fa-compare">
            <div className="fa-line">
              <b>Equal scale · north up</b>
              <button className="fa-back" onClick={() => compare()}>
                Close comparison ×
              </button>
            </div>
            {pair?.error ? (
              <p role="alert">{pair.error}</p>
            ) : pair?.study ? (
              <Comparison a={row} b={other} left={study} right={pair.study} index={i} />
            ) : (
              <p>Reading comparison…</p>
            )}
          </div>
        ) : (
          <Terrain row={row} study={study} step={current} previous={steps[i - 1]} ordered={steps} />
        )}
        {last > 0 ? (
          <div className="fa-years fa-time">
            <div className="fa-line">
              <button
                className="fa-play"
                aria-label={playing ? 'Pause replay' : 'Play replay'}
                onClick={() => {
                  if (!playing && i === last) jump(0)
                  play(!playing)
                }}
              >
                <Icon name={playing ? 'pause' : 'play'} />
              </button>
              <button
                aria-label="Previous map"
                disabled={!i}
                onClick={() => {
                  play(false)
                  jump(i - 1)
                }}
              >
                <Icon name="prev" />
              </button>
              <button
                aria-label="Next map"
                disabled={i === last}
                onClick={() => {
                  play(false)
                  jump(i + 1)
                }}
              >
                <Icon name="step" />
              </button>
              <b>{stamp(current)}</b>
              <span className="fa-spacer" />
              <small>
                Map {i + 1} / {steps.length}
              </small>
              {isEMS && (
                <select
                  aria-label="Time basis"
                  value={delivery ? 'delivery' : 'image'}
                  onChange={(e) => {
                    play(false)
                    go({ clock: e.target.value, step: '1' })
                  }}
                >
                  <option value="image">Image time</option>
                  <option value="delivery">Delivery order</option>
                </select>
              )}
            </div>
            <Growth
              steps={steps}
              regional={isEMS}
              delivery={delivery}
              index={i}
              onJump={(j) => {
                play(false)
                jump(j)
              }}
            />
            <div className="fa-line">
              <small>{stamp(steps[0])}</small>
              <small>
                {isEMS ? 'Coverage varies by version' : 'Orange gain · blue revision · dots mark observations'}
              </small>
              <small>{stamp(steps[last])}</small>
            </div>
          </div>
        ) : (
          <div className="fa-single">
            {row.steps
              ? 'One mapped extent. Spread timing is unavailable.'
              : 'Reference point only. No perimeter or spread timing in this view.'}
          </div>
        )}
      </section>
      <aside className="fa-side fa-detail">
        <section>
          <div className="fa-line">
            <b>{row.source}</b>
            <small>{row.id}</small>
          </div>
          <p>
            {range(row)} ·{' '}
            <a
              href={'https://www.openstreetmap.org/#map=10/' + row.lat + '/' + row.lon}
              target="_blank"
              rel="noreferrer"
            >
              {row.lat.toFixed(3)}°, {row.lon.toFixed(3)}° ↗
            </a>
          </p>
          <div className="fa-line">
            <div className="fa-metric">{area(current?.ha ?? row.ha)}</div>
            {!!matches.length && !other && (
              <button className="fa-action" onClick={() => compare(matches[0].row.id)}>
                Compare similar ↗
              </button>
            )}
          </div>
          <small>{last > 0 ? 'Dated mapped area' : row.steps ? 'Mapped area' : 'Source area'}</small>
          {last > 0 && (
            <div className="fa-kpis">
              <span>
                Time span<b>{trace[last].hours.toFixed(1)} h</b>
              </span>
              <span>
                Maps<b>{steps.length}</b>
              </span>
              {!isEMS && (
                <button
                  title="Jump to the largest average change between maps"
                  onClick={() => {
                    play(false)
                    jump(trace.findIndex((t) => t.rate === fastest))
                  }}
                >
                  Max Δ ha/h ↗<b>{n(fastest)}</b>
                </button>
              )}
              {row.knownPct != null && (
                <span>
                  Dated<b>{row.knownPct.toFixed(1)}%</b>
                </span>
              )}
            </div>
          )}
          {last > 0 && !isEMS && (
            <small>Net change between maps can include revisions. It is an interval average.</small>
          )}
          {current && last > 0 && (
            <p>
              {when(current.time)} · {current.source}
            </p>
          )}
          {current?.delivered && (
            <p>
              Version delivered {when(current.delivered)} · {((current.seen ?? 0) * 100).toFixed(1)}% analysed
            </p>
          )}
          {row.reportedHa != null && <p>Source table · {area(row.reportedHa)}</p>}
          {row.quality && (
            <p className="fa-qual">
              {row.collection === 'europe' ? 'Source quality · ' : ''}
              {current?.quality ?? row.quality}
            </p>
          )}
          {(current?.clouds || !!current?.smoke) && (
            <p>
              {current.clouds ? 'Clouds flagged. ' : ''}
              {current.smoke ? 'Smoke ' + current.smoke + '/3.' : ''}
            </p>
          )}
          {current?.info && <p>{current.info}</p>}
          {row.tags && <p>{row.tags.join(' · ')}</p>}
          {row.notes && <p className="fa-note">{row.notes}</p>}
          {isEMS && <a href="?incident=larouco-2025-08">Open the separate Larouco reconstruction →</a>}
          {row.report && (
            <a className="fa-link" href={row.report} target="_blank" rel="noreferrer">
              Official incident report ↗
            </a>
          )}
          {effisId && row.collection !== 'effis' && (
            <a className="fa-link" href={'?atlas=effis&case=effis-' + effisId}>
              Inspect the EFFIS scar →
            </a>
          )}
          {row.sequence && (
            <a className="fa-link" href={'?atlas=europe&case=' + row.sequence}>
              Replay this MedEU record →
            </a>
          )}
          {row.collection === 'effis' && row.country === 'ES' && (
            <a className="fa-link" href={'?atlas=spain&case=es-' + row.id}>
              Same record in the Spanish archive →
            </a>
          )}
          {related.map((r) => (
            <button
              className="fa-link"
              key={r.id}
              onClick={() => go({ case: r.id, step: undefined, against: undefined })}
            >
              Overlapping record · {r.name} →
            </button>
          ))}
        </section>
        {c && (
          <section>
            <div className="fa-line">
              <b>Environmental context</b>
              <small>Retrospective</small>
            </div>
            {w && met && (
              <>
                <p>
                  ERA5 via{' '}
                  <a href={w.url} target="_blank" rel="noreferrer">
                    Open-Meteo ↗
                  </a>{' '}
                  · {when(new Date(Date.parse(w.start) + h * 3600000).toISOString())}
                </p>
                <div className="fa-weather">
                  {['Air · °C', 'RH · %', 'Wind · km/h', 'From · °', 'Rain · mm'].map((k, j) => (
                    <span key={k}>
                      <small>{k}</small>
                      <b>
                        {j === 3 && met[j] != null && (
                          <span
                            aria-hidden="true"
                            style={{ display: 'inline-block', transform: 'rotate(' + met[j] + 'deg)' }}
                          >
                            ↑
                          </span>
                        )}
                        {met[j] ?? '—'}
                      </b>
                    </span>
                  ))}
                </div>
                <small>Grid estimate at one location. Wind at 10 m.</small>
              </>
            )}
            {c.terrain && (
              <p>
                Terrain · {c.terrain.minM} to {c.terrain.maxM} m across the frame
              </p>
            )}
            {c.before && c.after && (
              <p>
                Copernicus Sentinel-2 · {c.before.date} / {c.after.date}. Clouds and smoke can obscure the view.
              </p>
            )}
          </section>
        )}
        {!!matches.length && (
          <section>
            <div className="fa-line">
              <b>Similar records</b>
              <a href="./methods.html#similarity">How ranked</a>
            </div>
            <p>
              Compare past footprints{row.collection === 'world' ? ' within this year’s outline sample' : ''}.
              Similarity uses final data.
            </p>
            {matches.map(({ row: r, why }) => (
              <button
                className="fa-match"
                key={r.id}
                aria-pressed={other === r}
                onClick={() => compare(other === r ? undefined : r.id)}
              >
                <b>
                  {r.name} · {country(r.country)}
                </b>
                <small>
                  {r.start.slice(0, 4)} · {area(r.ha)}
                  {why.length ? ' · ' + why.join(', ') : ''}
                </small>
              </button>
            ))}
          </section>
        )}
        <section>
          <b>Evidence &amp; attribution</b>
          <p>
            {row.credit ?? row.source} {row.license}
          </p>
          <div className="fa-line">
            <a href={row.url} target="_blank" rel="noreferrer">
              Original source ↗
            </a>
            {row.file && row.collection !== 'effis' && (
              <a href={assets + row.file} download>
                Map data ↓
              </a>
            )}
            {c && (
              <a href={assets + 'context/' + row.id + '.json'} download>
                Context ↓
              </a>
            )}
          </div>
          <p>Display outlines are simplified. Check the source before measuring.</p>
        </section>
      </aside>
    </main>
  )
}

function Comparison({ a, b, left, right, index }: { a: Entry; b: Entry; left: Study; right: Study; index: number }) {
  const current = left.steps[index]
  const synced = left.steps.length > 1 && right.steps.length > 1
  const elapsed = current ? Date.parse(current.time) - Date.parse(left.steps[0].time) : 0
  const other = right.steps
    .filter((s) => !synced || Date.parse(s.time) - Date.parse(right.steps[0].time) <= elapsed)
    .pop()
  const boxes = [extent(left.steps, a), extent(right.steps, b)]
  const size = Math.max(...boxes.map(([, s, , n]) => n - s))
  return (
    <>
      <div className="fa-pair">
        {[a, b].map((r, k) => {
          const step = k ? other : current
          const [w, s, e, n] = boxes[k],
            midX = (w + e) / 2,
            midY = (s + n) / 2,
            cos = Math.cos((midY * Math.PI) / 180)
          const outline = step?.rings
            .map(
              (ring) =>
                'M' +
                ring
                  .map(([x, y]) =>
                    [
                      (200 + (400 * (x - midX) * cos) / size).toFixed(1),
                      (200 - (400 * (y - midY)) / size).toFixed(1),
                    ].join(','),
                  )
                  .join('L') +
                'Z',
            )
            .join('')
          return (
            <div key={r.id}>
              <h3>{r.name}</h3>
              <svg viewBox="0 0 400 400" aria-label={r.name + ' footprint'}>
                <path d="M20 360v8h100v-8" stroke="#fff" strokeWidth="2" fill="none" />
                <text x={20} y={390} fontSize="16" fill="#eee">
                  {((size * 111.195) / 4).toFixed(2)} km
                </text>
                {outline ? (
                  <path
                    d={outline}
                    fillRule="evenodd"
                    stroke="#ffd897"
                    strokeWidth="1"
                    fill={k ? '#e9a039' : '#e5572f'}
                  />
                ) : (
                  <circle cx="200" cy="200" r="4" fill="#f8b340" />
                )}
              </svg>
              <b>{area(step?.ha ?? r.ha)}</b>
              <div>{step ? when(step.time) : 'Point only'}</div>
              {k === 1 && (
                <a href={'?atlas=' + r.collection + '&year=' + r.start.slice(0, 4) + '&case=' + r.id}>Open record →</a>
              )}
            </div>
          )
        })}
      </div>
      {synced && <TwinTrace a={left.steps} b={right.steps} elapsed={elapsed / 3600000} />}
      <p>
        {(size * 111.195).toFixed(1)} km frames ·{' '}
        {synced
          ? 'The right map is the last available by the same elapsed time since each first map.'
          : 'The right map shows its final extent.'}
      </p>
    </>
  )
}
