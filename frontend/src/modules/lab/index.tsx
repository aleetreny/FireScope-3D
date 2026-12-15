import {useEvidence} from '../../citation/context'
import { useEffect, useState } from 'react'
import type { CaseToolsProps, Locale } from '../../contracts/atlasV2'
import { strings, type Word } from './copy'
import { checked, models, type Example, type Horizon, type Model, type Report, type Study } from './schema'
import './lab.css'

function format(locale: Locale) {
  const t = strings(locale)
  const num = (n: number, digits = 0) => n.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })
  const pct = (n: number) => num(100 * n, 1) + ' %'
  const delta = (n: number) => (n > 0 ? '+' : '') + num(n, 5)
  const name = (k: Model | 'radial') => k === 'rothermel' ? 'Rothermel' : t(k)
  return { t, num, pct, delta, name }
}
type Text = ReturnType<typeof format>
type Source = 'modis' | 'gofer' | 'cems'
type Row = { id: Model | 'radial'; brier: number; growth: number | null }

function Scores({ f, rows, selected, choose }: {
  f: Text; rows: Row[]; selected?: Model; choose?: (model: Model) => void
}) {
  const { t, num, delta, name } = f
  const minimum = Math.min(...rows.map(r => r.growth ?? Infinity))
  const winners = rows.filter(r => r.growth === minimum).map(r => name(r.id))
  return <section>
    <h3>{t('scores')}</h3>
    {winners.length > 0 && <p className="pl-lowest">{t('lowest')}<br/><strong>{winners.join(' · ')} · {num(minimum,5)}</strong></p>}
    <p>{t('better')}</p>
    {choose && <p>{t('scoreHint')}</p>}
    <table>
      <thead><tr><th>{t('model')}</th><th>{t('common')}</th><th>{t('growth')}</th></tr></thead>
      <tbody>{rows.map(({ id, brier, growth }) => <tr key={id} className={selected === id ? 'pl-selected' : ''}>
        <th scope="row">{choose && id !== 'radial'
          ? <button aria-pressed={selected === id} onClick={() => choose(id)}>{name(id)}</button> : name(id)}</th>
        {[brier, growth].map((value, i) => {
          const ref = i ? rows[0].growth : rows[0].brier
          return <td key={i}>{value === null ? '—' : num(value, 5)}
            {id !== 'persistence' && value !== null && ref !== null && <small>Δ {delta(value - ref)}</small>}
          </td>
        })}
      </tr>)}</tbody>
    </table>
    <p>{t('domains')}</p>
  </section>
}

function Contrast({ f, rows, value, label }: {
  f: Text; rows: [Word, number, number][]; value: number; label: 'contrast' | 'delayedTrees'
}) {
  const { t, num, delta } = f
  return <>
    <table><thead><tr><th>{t('model')}</th><th>{t('timely')}</th><th>{t('delayed')}</th></tr></thead>
      <tbody>{rows.map(([id, now, late]) => <tr key={id}>
        <th scope="row">{t(id)}</th><td>{num(now, 5)}</td><td>{num(late, 5)}</td>
      </tr>)}</tbody>
    </table>
    <p>{t(label)} <strong>{delta(value)}</strong>. {value !== 0 && t(value > 0 ? 'favorsTime' : 'favorsModel')}</p>
  </>
}

function Triptych({ sample, model, f }: { sample: Example; model: Model; f: Text }) {
  const { t, name } = f
  const [first, current, target] = sample.masks
  const probability = sample.maps[model]
  const open = probability.filter((_, i) => current[i] !== '1')
  const added = Array.from(target).filter((v, i) => current[i] !== '1' && v === '1').length
  return <figure aria-label={name(model)}>
    <div className="pl-grids">
      {(['before', 'forecast', 'after'] as const).map(stage => <div key={stage}>
        <svg viewBox="0 0 110 110" role="img" aria-label={t(stage)}>
          {probability.map((v, i) => {
            const marked = current[i] === '1'
            const color = first[i] === '1' ? '#303b3c' : marked ? '#13716b'
              : stage === 'after' && target[i] === '1' ? '#bd481c'
              : stage === 'forecast' ? '#bd481c' : '#e3ddd2'
            return <rect key={i} x={i % 11 * 10} y={Math.floor(i / 11) * 10} width="9.5" height="9.5"
              fill={color} opacity={!marked && stage === 'forecast' ? Math.sqrt(v / 1000) : 1}>
              <title>{first[i] === '1' ? t('initial') : marked ? t('update')
                : stage === 'forecast' ? f.pct(v / 1000) : stage === 'after' && target[i] === '1' ? t('new') : '—'}</title>
            </rect>
          })}
        </svg>
        {t(stage)}
      </div>)}
    </div>
    <figcaption>
      <div className="pl-key"><span>{t('initial')}</span><span>{t('update')}</span><span>{t('new')}</span></div>
      <div className="pl-scale">{t('probability')} <span>0</span><i />100 %</div>
      <dl className="pl-example" aria-live="polite">
        <dt><b>{t('exampleOnly')}</b></dt><dd>{name(model)}</dd>
        <dt>{t('unmarked')}</dt><dd>{open.length}</dd>
        <dt>{t('highest')}</dt><dd>{open.length ? f.pct(Math.max(...open)/1000) : '—'}</dd>
        <dt>{t('observedNew')}</dt><dd>{added}</dd>
      </dl>
    </figcaption>
  </figure>
}

function Experiment({ report, source, f, go, active }: {
  report: Report; source: 'modis' | 'gofer'; f: Text; go: CaseToolsProps['go']; active: string
}) {
  const { t, name, num, pct } = f
  const study: Study = report[source]
  const params=new URLSearchParams(location.search)
  const [id, setId] = useState(params.get('example')??active)
  const [model, setModel] = useState<Model>(models.find(k=>k===params.get('model'))??'ensemble')
  const sample = study.examples.find(e => e.id === id) ?? study.examples[0]
  const { scores, episodes, growthEpisodes } = study
  const score = scores[model]
  useEvidence(()=>({
    lines:['Fireline Lab · '+source.toUpperCase()+' · '+model,'Example '+sample.id+' · '+sample.date,
      'Brier ('+episodes+' episodes) · '+score.brier],
    params:{dataset:source,model,example:sample.id},
  }))
  const wider = report.growthSensitivity[source][model]
  const region = sample.regions[model]
  const group = sample.masks[0] === sample.masks[1] ? 0 : 1
  const showRegion = score.status === 'historical' && (score.strata[group].coverage ?? 0) >= .8
  return <>
    <p>{t(source)}</p>
    <div className="pl-selects">
      <label>{t('examples')}
        <select value={sample.id} onChange={e => setId(e.target.value)}>
          {study.examples.map(e => <option key={e.id} value={e.id}>{e.name ?? e.year + ' · #' + e.id}</option>)}
        </select>
      </label>
      <label>{t('model')}
        <select value={model} onChange={e => setModel(e.target.value as Model)}>
          {models.map(k => <option key={k} value={k}>{name(k)}</option>)}
        </select>
      </label>
    </div>
    <p>{t('read')}</p>
    <Triptych sample={sample} model={model} f={f} />
    <div className="pl-nav"><time>{sample.date}</time>
      <button onClick={() => go({ case: sample.id, gy: sample.year?.toString(), pick: undefined, step: undefined,
        time: undefined, t: undefined, against: undefined, clock: undefined })}>{t('open')} ↗</button></div>
    <p>{t('spatial')}</p>
    <details><summary>{t('info')}</summary>
      {source === 'modis' && <p>{t('selection')}</p>}
      <p>{t('method')}</p><p>{t('physics')}</p>
      <dl>
        <dt>{t('train')} · 2002–15</dt><dd>{num(report.train)}</dd>
        <dt>{t('calibration')} · 2016–18</dt><dd>{num(report.calibration)}</dd>
        <dt>{t('test')} · {source === 'modis' ? '2019–25' : '2019–21'}</dt><dd>{num(episodes)}</dd>
      </dl>
    </details>
    <h3 className="pl-tests">{t('tests')}</h3>
    <p><strong>{num(episodes)} {t('cases')}</strong> · {num(study.withAdditions)} {t('additions')}</p>
    <Scores rows={models.map(k => ({ id: k, ...scores[k] }))} selected={model} choose={setModel} f={f} />
    {episodes !== growthEpisodes && <p>{t('growth')} · {num(growthEpisodes)} {t('cases')}</p>}
    <section aria-live="polite">
      <h3>{t('envelope')} · {name(model)}</h3>
      <p>{num(score.covered)} / {num(episodes)} {t('covered')} <strong>{pct(score.coverage)}</strong></p>
      <div className="pl-meter"><i style={{ width: score.coverage * 100 + '%' }} /></div>
      {score.additionCoverage != null && <p className="pl-growth-audit">{t('onlyGrowth')} · {num(score.additionCovered)} / {num(study.withAdditions)} <strong>{pct(score.additionCoverage)}</strong><br />{t('diagnostic')}</p>}
      {score.additionCoverage != null && <p>{t('coverageNote')}</p>}
      <p>{t('width')} <strong>{num(score.addedKm2, 2)} km²</strong></p>
      <p className={score.status === 'historical' ? '' : 'pl-abstain'}>{t(score.status)}</p>
      <details className="pl-sensitivity">
        <summary>{t('sensitivity')}</summary>
        <p>{t('sensitivityIntro')} · {num(report.growthSensitivity.eligibleCalibration)}</p>
        <dl>
          <dt>{t('onlyGrowth')}</dt><dd>{wider.additionCoverage==null?'—':pct(wider.additionCoverage)}</dd>
          <dt>{t('width')}</dt><dd>{num(wider.addedKm2,2)} km²</dd>
          <dt>{t('allWindows')}</dt><dd>{pct(wider.coverage)}</dd>
        </dl>
        <p>{t('posthoc')}</p>
      </details>
      <p>{t('strata')}</p>
      <dl>{score.strata.map((s, i) => <div key={i}>
        <dt>{t(i === 0 ? 'noUpdate' : 'updated')} · {num(s.episodes)}</dt>
        <dd>{s.coverage === null ? '—' : pct(s.coverage)}</dd>
      </div>)}</dl>
      {score.status === 'historical' && !showRegion && <p className="pl-abstain">{t('subgroup')}</p>}
      {showRegion && <div className="pl-region">
        <svg viewBox="0 0 110 110" role="img" aria-label={t('envelope')}>
          {Array.from(region, (v, i) => <g key={i} transform={'translate(' + (i % 11 * 10) + ' ' + (Math.floor(i / 11) * 10) + ')'}>
            <rect width="9.5" height="9.5" fill={sample.masks[1][i] === '1' ? '#303b3c' : v === '1' ? '#7db7ad' : '#e3ddd2'} />
            {sample.masks[2][i] !== sample.masks[1][i] && <circle cx="4.75" cy="4.75" r="3" fill="#ad360c" />}
          </g>)}
        </svg>
        <span>{t('examples')} · {sample.name ?? '#' + sample.id}<br />{t('regionKey')}</span>
      </div>}
      <p>{t('criterion')}</p>
    </section>
    <section>
      <h3>{t('comparison')}</h3>
      <p>{t('compare')}</p>
      <Contrast f={f} label="contrast" value={study.contrast} rows={[
        ['persistence', scores.persistence.brier, study.late.persistence],
        ['trees', scores.trees.brier, study.late.trees],
        ['cnn', scores.cnn.brier, study.late.cnn],
      ]} />
    </section>
  </>
}

function Published({ horizons, f, url }: { horizons: Horizon[]; f: Text; url: string }) {
  const { t, name, pct, delta, num } = f
  const [i, setI] = useState(()=>Math.max(0,horizons.findIndex(h=>String(h.horizon)===new URLSearchParams(location.search).get('horizon'))))
  const h = horizons[i]
  const d = h.delay
  const outer = h.envelopes.find(e => e.level === .8)
  const rows = (['persistence', 'radial', 'trees'] as const).map(k => ({
    id: k, brier: h.scores[k].brier, growth: h.scores[k].growthBrier,
  }))
  useEvidence(()=>({lines:['Fireline Lab · CEMS · '+h.horizon+' h',...rows.map(r=>r.id+' · Brier '+r.brier)],
    params:{dataset:'cems',horizon:String(h.horizon)}}))
  const range = (v: { lower: number; upper: number }) => '[' + delta(v.lower) + ', ' + delta(v.upper) + ']'
  return <>
    <p>{t('cemsNote')}</p>
    <div className="pl-switch" role="group" aria-label={t('horizon')}>
      {horizons.map((v, j) => <button key={v.horizon} aria-pressed={i === j} onClick={() => setI(j)}>{v.horizon} h</button>)}
    </div>
    <p><strong>{h.testActivations} {t('activations')}</strong> · {h.testPairs} {t('pairs')} · {pct(h.visible)} {t('visible')}</p>
    <p>{t('train')} {h.trainingActivations} · {t('calibration')} {h.calibrationActivations} · {t('test')} {h.testActivations}</p>
    <Scores f={f} rows={rows} />
    <section><h3>{t('known')}</h3><p>{t('observed')}</p>
      <dl>{(['radial', 'trees'] as const).map(k => <div key={k}><dt>{name(k)}</dt><dd>{delta(h.versusPersistence[k].observed)}</dd></div>)}</dl>
      <h3>{t('bounds')}</h3><p>{t('boundNote')}</p>
      <dl>{(['radial', 'trees'] as const).map(k => <div key={k}><dt>{name(k)}</dt><dd>{range(h.versusPersistence[k])}</dd></div>)}</dl>
    </section>
    <section><h3>{t('envelope')}</h3>
      {outer?.total && outer.covered !== undefined && outer.radiusM !== undefined ? <>
        <p>{outer.covered} / {outer.total} {t('activations')} · {pct(outer.covered / outer.total)}</p>
        <p>{t('radius')} · {num(outer.radiusM, 0)} m</p>
        {outer.covered / outer.total < .8 && <p className="pl-abstain">{t('below')}</p>}
      </> : <p>{t('insufficient')}</p>}
    </section>
    <section><h3>{t('comparison')}</h3><p>{d.activations} {t('activations')}. {t('delay')}</p>
      <Contrast f={f} label="delayedTrees" value={d.observed} rows={[
        ['persistence', d.timelyPersistence, d.latePersistence], ['trees', d.timelyTrees, d.lateTrees],
      ]} />
      <p>{t('bounds')} <strong>{range(d)}</strong></p>
    </section>
    <a href={url}>{t('source')}</a>
  </>
}

export default function Lab({ assetUrl, locale, go, entry }: Pick<CaseToolsProps,'assetUrl'|'locale'|'go'> & Partial<Pick<CaseToolsProps,'entry'>>) {
  const f = format(locale)
  const { t } = f
  const url = assetUrl('atlas/v2/lab/benchmark.json')
  const [result, setResult] = useState<{ url: string; report?: Report }>()
  const [attempt, setAttempt] = useState(0)
  const [source, setSource] = useState<Source>(()=> (['modis','gofer','cems'] as const).find(s=>
    s===new URLSearchParams(location.search).get('dataset')) ?? (entry?.collection==='gofer'?'gofer':'modis'))
  useEffect(() => {
    const request = new AbortController()
    fetch(url, { signal: request.signal })
      .then(res => { if (!res.ok) throw new Error(String(res.status)); return res.json() })
      .then(checked)
      .then(report => { if (!request.signal.aborted) setResult({ url, report }) })
      .catch(() => { if (!request.signal.aborted) setResult({ url }) })
    return () => request.abort()
  }, [url, attempt])
  const report = result?.url === url ? result.report : undefined
  return <div className="prediction-lab" lang={locale}>
    <h2>{t(source === 'cems' ? 'cems' : 'title')}</h2>
    <p className="pl-warning">{t('warning')}</p>
    {report ? <>
      <p>{t('groups')}</p>
      <div className="pl-switch" role="group" aria-label={t('dataset')}>
        {(['modis', 'gofer', 'cems'] as const).map(k => <button key={k} onClick={() => setSource(k)}
          aria-pressed={k === source}>{k.toUpperCase()}</button>)}
      </div>
      {source === 'cems'
        ? <Published f={f} horizons={report.cems} url={assetUrl('atlas/lab/benchmark.json')} />
        : <Experiment key={source + (entry?.id ?? '')} f={f} report={report} source={source} go={go} active={entry?.id ?? ''} />}
      <a href={assetUrl('atlas/v2/lab/evidence.json')} download>{t('evidence')}</a>
    </> : result?.url === url ? <div role="alert">{t('error')} <button onClick={() => {
      setResult(undefined)
      setAttempt(n => n + 1)
    }}>{t('retry')}</button></div> : <p role="status">{t('loading')}</p>}
  </div>
}
