import { day, hm, when2, extentWord, num, tickHours, weatherAt, weatherSeries, interval, powerWindow } from './caseFormat'
import { useCallback, useEffect, useState, useMemo, useRef } from 'react'
import { Icon } from '../components/Icon'
import { MiniChart, type Pt } from '../components/MiniChart'
import { downloadCsv } from '../lib/ui'
import { activeTimes, peakPower, type Data } from './caseData'
import { translate } from '../i18n/field'
import { haShort, type Step } from './data'
import { compass } from './map/geo'
import type { Locale } from '../contracts/atlasV2'
const H = 3600000

type Third = 'frp' | 'wind' | 'rh' | 'temp' | 'det' | 'peak'
interface SeriesProps {
  data: Data
  locale: Locale
  clock: number
  delivery: boolean
}
export function Charts({ data, locale, clock, delivery, compare }: SeriesProps & { compare?: { pts: Pt[] } | null }) {
  const t = translate(locale)
  const times = activeTimes(data, delivery)
  const x0 = data.start
  const hx = useCallback((t: number) => (t - x0) / H, [x0])
  const domain = useMemo<[number, number]>(() => [0, hx(data.end)], [data.end, hx])
  const xTicks = useMemo(() => {
    const hours = domain[1]
    const stepH = tickHours(hours) * (hours > 24 * 5 ? 2 : 1)
    const out: { x: number; label: string }[] = []
    for (let t = Math.ceil(x0 / (stepH * H)) * stepH * H; t <= data.end; t += stepH * H)
      out.push({ x: hx(t), label: stepH < 24 ? hm(t) : day(t, locale) })
    return out
  }, [data.end, locale, x0, hx, domain])
  const areaPts = useMemo(() => {
    const p: Pt[] = []
    data.steps.forEach((s, i) => {
      if (i) p.push({ x: hx(times[i]) - 1e-6, y: data.steps[i - 1].ha })
      p.push({ x: hx(times[i]), y: s.ha })
    })
    if (times[times.length - 1] < data.end) p.push({ x: domain[1], y: data.steps[data.steps.length - 1].ha })
    return p
  }, [data, times, hx, domain])
  const daily = data.unit === 'day'
  const intervals = useMemo(() => data.steps.slice(1).map((_, i) => interval(data, i + 1)!), [data])
  const growth = useMemo(
    () =>
      intervals.flatMap(({ delta, rate }, i) => {
        const y = delivery ? delta : rate
        const x = hx(times[i])
        return [
          { x, y },
          { x: Math.max(x, hx(times[i + 1]) - 1e-6), y },
        ]
      }),
    [intervals, delivery, times, hx],
  )
  const cmpPts = useMemo(
    () => (compare ? compare.pts.map((p) => ({ x: p.x + hx(data.times[0]), y: p.y })).filter((p) => p.x <= domain[1] * 1.02) : null),
    [compare, data.times, hx, domain],
  )
  const hasFire = data.hotspots.length > 0
  const hasWx = !!data.context?.weather?.rows?.length
  const hasDays = !!data.signals?.length
  const [requested, setThird] = useState<Third>()
  const third =
    requested && (requested === 'det' || requested === 'peak' ? hasDays : requested === 'frp' ? hasFire : hasWx)
      ? requested
      : hasDays
        ? 'det'
        : hasFire
          ? 'frp'
          : 'wind'
  const windowHours = powerWindow(domain[1])
  const thirdPts = useMemo((): Pt[] => {
    if (third === 'det' || third === 'peak') {
      // one bar per UTC day with FIRMS detections inside the perimeter
      const t0 = Date.parse(data.entry.start.slice(0, 10) + 'T00:00:00Z')
      const out: Pt[] = []
      for (const [d, , , , count, peak] of data.signals ?? []) {
        const x = hx(t0 + d * 24 * H)
        out.push(
          { x: x - 1e-6, y: 0 },
          { x, y: third === 'det' ? count : peak },
          { x: x + 24 - 1e-6, y: third === 'det' ? count : peak },
          { x: x + 24, y: 0 },
        )
      }
      return out
    }
    if (third === 'frp') {
      // Use the same interval for the data, chart label and reading guide.
      const w = windowHours
      const nb = Math.ceil(domain[1] / w) + 1
      const sum = new Array<number | null>(nb).fill(0)
      for (const p of data.hotspots) {
        const i = Math.floor(hx(data.origin + p.h * H) / w)
        if (i >= 0 && i < nb) {
          const previous = sum[i]
          sum[i] = p.frp == null || previous == null ? null : previous + p.frp
        }
      }
      return sum.map((v, i) => ({ x: i * w + w / 2, y: v }))
    }
    const field = third === 'wind' ? 'wind_speed_10m' : third === 'rh' ? 'relative_humidity_2m' : 'temperature_2m'
    return weatherSeries(data.context, field)
      .filter((r) => r.t >= data.start - H && r.t <= data.end + H)
      .map((r) => ({ x: hx(r.t), y: r.v }))
  }, [third, data, hx, domain, windowHours])
  const cursor = hx(clock)
  const thirdMeta: Record<Third, [string, string, string, string]> = {
    frp: [t('Potencia', 'Fire power', 'Potência'), 'MW · ' + windowHours + ' h · FIRMS', t('EXTERNO', 'EXTERNAL', 'EXTERNO'), '#d9822b'],
    wind: [t('Viento', 'Wind', 'Vento'), 'km/h · ERA5', t('EXTERNO', 'EXTERNAL', 'EXTERNO'), '#3b82c4'],
    rh: [t('Humedad', 'Humidity', 'Humidade'), '% · ERA5', t('EXTERNO', 'EXTERNAL', 'EXTERNO'), '#4f7a3a'],
    temp: [t('Temperatura', 'Temperature', 'Temperatura'), '°C · ERA5', t('EXTERNO', 'EXTERNAL', 'EXTERNO'), '#c2410c'],
    det: [
      t('Detecciones', 'Detections', 'Deteções'),
      t('por día', 'per day', 'por dia') + ' · FIRMS',
      t('EXTERNO', 'EXTERNAL', 'EXTERNO'),
      '#d9822b',
    ],
    peak: [t('Pico', 'Peak detection', 'Pico'), 'MW · FIRMS', t('EXTERNO', 'EXTERNAL', 'EXTERNO'), '#c2410c'],
  }
  const tm = thirdMeta[third]
  const dateOf = (s: Step) => (delivery && s.delivered ? s.delivered : daily ? s.time.slice(0, 10) : s.time)
  const save = (name: string, header: string[], rows: (string | number | null)[][]) =>
    downloadCsv(data.entry.id + '-' + name + '.csv', header, rows)
  return (
    <div className="charts">
      <div className="chart">
        <div className="chart-h">
          <span>
            {t('Superficie', 'Mapped area', 'Área')}{' '}
            <small>{data.approx ? t('(ha, ≈ por celda)', '(ha, ≈ cell share)', '(ha, ≈ por célula)') : '(ha)'}</small>{' '}
            <span className={'prov ' + (data.approx ? 'derived' : 'real')}>
              {data.approx ? t('DERIVADA', 'DERIVED', 'DERIVADA') : t('MAPA', 'MAPPED', 'MAPA')}
            </span>
          </span>
          <button
            className="fa-dl"
            aria-label={t('Descargar superficies', 'Download mapped areas', 'Descarregar áreas')}
            onClick={() =>
              save(
                'areas',
                [delivery ? 'delivery_utc' : daily ? 'date_utc' : 'time_utc', 'mapped_ha'],
                data.steps.map((s) => [dateOf(s), s.ha]),
              )
            }
          >
            <Icon name="download" size={12} />
          </button>
        </div>
        <MiniChart
          locale={locale}
          pts={areaPts}
          pts2={cmpPts}
          color2="#2b8fb3"
          cursor={cursor}
          color="#d2402a"
          kind="area"
          xTicks={xTicks}
          domain={domain}
          label={t('Superficie por mapa', 'Mapped area at each map', 'Área em cada mapa')}
        />
      </div>
      <div className="chart">
        <div className="chart-h">
          <span>
            {delivery
              ? t('Cambio por entrega', 'Delivered change', 'Variação por entrega')
              : t('Cambio neto', 'Net growth', 'Variação líquida')}{' '}
            <small>
              {delivery
                ? '(ha)'
                : data.unit === 'day'
                  ? t('(ha/día)', '(ha/day)', '(ha/dia)')
                  : data.unit === 'hour'
                    ? '(ha/h)'
                    : t('(ha/h)', '(ha/h between maps)', '(ha/h)')}
            </small>{' '}
            <span className="prov derived">{t('DERIVADO', 'DERIVED', 'DERIVADO')}</span>
          </span>
          <button
            className="fa-dl"
            aria-label={t('Descargar cambios', 'Download growth', 'Descarregar variações')}
            onClick={() =>
              save(
                'growth',
                delivery
                  ? ['from_delivery_utc', 'to_delivery_utc', 'net_ha', 'hours_between_deliveries']
                  : daily
                    ? ['from_date_utc', 'to_date_utc', 'net_ha', 'days', 'ha_per_day']
                    : ['from_utc', 'to_utc', 'net_ha', 'hours', 'ha_per_hour'],
                intervals.map(({ delta, gap, rate }, i) => {
                  const row = [dateOf(data.steps[i]), dateOf(data.steps[i + 1]), delta, gap]
                  return delivery ? row : [...row, rate]
                }),
              )
            }
          >
            <Icon name="download" size={12} />
          </button>
        </div>
        <MiniChart
          locale={locale}
          pts={growth}
          cursor={cursor}
          color="#ea7a2c"
          kind="area"
          xTicks={xTicks}
          domain={domain}
          label={
            delivery
              ? t('Cambio entre entregas', 'Change in mapped area between deliveries', 'Variação entre entregas') + ' (ha)'
              : t('Cambio neto', 'Net mapped change', 'Variação líquida') +
                (daily ? t(' (ha/día)', ' (ha/day)', ' (ha/dia)') : ' (ha/h)')
          }
        />
      </div>
      <div className="chart">
        <div className="chart-h">
          <span className="fa-third">
            {hasFire || hasWx || hasDays ? (
              <select
                aria-label={t('Tercera gráfica', 'Third chart', 'Terceiro gráfico')}
                value={third}
                onChange={(e) => setThird(e.target.value as Third)}
              >
                {hasDays && <option value="det">{thirdMeta.det[0]}</option>}
                {hasDays && <option value="peak">{thirdMeta.peak[0]}</option>}
                {hasFire && <option value="frp">{thirdMeta.frp[0]}</option>}
                {hasWx && <option value="wind">{thirdMeta.wind[0]}</option>}
                {hasWx && <option value="rh">{thirdMeta.rh[0]}</option>}
                {hasWx && <option value="temp">{thirdMeta.temp[0]}</option>}
              </select>
            ) : (
              tm[0]
            )}{' '}
            <small>({tm[1]})</small> <span className="prov">{tm[2]}</span>
          </span>
          <button
            className="fa-dl"
            disabled={!thirdPts.some((p) => p.y != null)}
            aria-label={t('Descargar serie', 'Download series', 'Descarregar série')}
            onClick={() =>
              save(
                third,
                ['hours_from_start', third],
                thirdPts.map((p) => [+p.x.toFixed(3), p.y]),
              )
            }
          >
            <Icon name="download" size={12} />
          </button>
        </div>
        {hasFire || hasWx || hasDays ? (
          <MiniChart
            locale={locale}
            pts={thirdPts}
            cursor={cursor}
            color={tm[3]}
            kind={third === 'frp' || third === 'det' || third === 'peak' ? 'area' : 'line'}
            zero={third !== 'temp'}
            xTicks={xTicks}
            domain={domain}
            label={tm[0]}
          />
        ) : (
          <p className="fa-nochart">
            {t(
              'Sin detecciones ni meteorología publicadas.',
              'No satellite detections or weather published for this record.',
              'Sem deteções nem meteorologia publicadas.',
            )}
          </p>
        )}
      </div>
    </div>
  )
}

interface Ev {
  t: number
  icon: string
  title: string
  color?: string
}
function useEvents(data: Data, delivery: boolean, locale: Locale) {
  return useMemo(() => {
    const times = activeTimes(data, delivery)
    const out: Ev[] = []
    const t = translate(locale)
    const st = data.steps
    const pre = data.approx ? '≈' : ''
    out.push({
      t: times[0],
      icon: 'map',
      title: t('Inicio', 'First ' + extentWord(data), 'Início') + ' · ' + pre + haShort(st[0].ha, locale),
    })
    for (const th of [100, 1000, 10000, 50000]) {
      const i = st.findIndex((s) => s.ha >= th)
      if (i > 0 && st[0].ha < th)
        out.push({ t: times[i], icon: 'area', title: t('Supera ', 'Passes ', 'Supera ') + num(th, 0, locale) + ' ha' })
    }
    let best = -1,
      gain = 0
    for (let i = 1; i < st.length; i++)
      if (st[i].ha - st[i - 1].ha > gain) {
        gain = st[i].ha - st[i - 1].ha
        best = i
      }
    if (best > 0 && st.length > 2)
      out.push({
        t: times[best],
        icon: 'delta',
        title: t('Mayor aumento +', 'Largest jump +', 'Maior aumento +') + pre + haShort(gain, locale),
        color: '#d2402a',
      })
    if (data.signals?.length) {
      const t0 = Date.parse(data.entry.start.slice(0, 10) + 'T00:00:00Z')
      const first = data.signals[0]
      out.push({
        t: t0 + first[0] * 24 * H + first[2] * 60000,
        icon: 'flame',
        title: t('Primera detección FIRMS', 'First FIRMS detection', 'Primeira deteção FIRMS'),
        color: '#ea7a2c',
      })
      // the peak carries no acquisition minute: it belongs to its day, not to an hour
      const peak = data.signals.reduce((a, b) => ((b[5] ?? -1) > (a[5] ?? -1) ? b : a))
      if (peak[5] != null && peak[5] > 0)
        out.push({
          t: t0 + peak[0] * 24 * H,
          icon: 'flame',
          title:
            t('Detección máxima ', 'Peak detection ', 'Deteção máxima ') +
            num(peak[5], 0, locale) +
            t(' MW ese día', ' MW (that day)', ' MW nesse dia'),
          color: '#ea7a2c',
        })
    }
    if (data.hotspots.length) {
      const first = data.hotspots.reduce((a, b) => (b.h < a.h ? b : a))
      out.push({
        t: data.origin + first.h * H,
        icon: 'flame',
        title: t('Primera detección · ', 'First detection · ', 'Primeira deteção · ') + first.sensor,
        color: '#ea7a2c',
      })
      const peak = peakPower(data.hotspots)
      if (peak && peak.frp > 0)
        out.push({
          t: data.origin + peak.h * H,
          icon: 'flame',
          title: t('Potencia máxima ', 'Peak FRP ', 'Potência máxima ') + num(peak.frp, 0, locale) + ' MW',
          color: '#ea7a2c',
        })
    }
    const wx = data.context?.weather
    if (wx?.rows?.length) {
      const rh = weatherSeries(data.context, 'relative_humidity_2m').filter(
        (r) => r.t >= data.times[0] && r.t <= data.times[times.length - 1] && r.v != null,
      )
      const wind = weatherSeries(data.context, 'wind_speed_10m').filter(
        (r) => r.t >= data.times[0] && r.t <= data.times[times.length - 1] && r.v != null,
      )
      if (rh.length) {
        const m = rh.reduce((a, b) => (b.v! < a.v! ? b : a))
        out.push({
          t: m.t,
          icon: 'tri',
          title: t('Humedad mínima · ', 'Driest hour · ', 'Humidade mínima · ') + m.v + t('%', '% RH', '%'),
          color: '#b8641c',
        })
      }
      if (wind.length) {
        const m = wind.reduce((a, b) => (b.v! > a.v! ? b : a))
        const w = weatherAt(data.context, m.t)
        out.push({
          t: m.t,
          icon: 'tri',
          title:
            t('Viento máximo ', 'Wind peak ', 'Vento máximo ') +
            num(m.v, 0, locale) +
            ' km/h' +
            (w?.dir != null ? ' ' + compass(w.dir) : ''),
          color: '#3b82c4',
        })
      }
    }
    if (st.length > 1)
      out.push({
        t: times[times.length - 1],
        icon: 'map',
        title: t('Final', 'Last ' + extentWord(data), 'Fim') + ' · ' + pre + haShort(st[st.length - 1].ha, locale),
      })
    return out.sort((a, b) => a.t - b.t)
  }, [data, delivery, locale])
}
export function Events({ data, locale, clock, delivery, flat, seek }: SeriesProps & { flat?: boolean; seek: (time: number) => void }) {
  const t = translate(locale)
  const events = useEvents(data, delivery, locale)
  const cur = events.reduce((c, e, i) => (e.t <= clock ? i : c), -1)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.querySelector('.ev.sel')?.scrollIntoView({ block: 'nearest' })
  }, [cur])
  return (
    <div className={'events' + (flat ? ' flat' : '')}>
      {!flat && (
        <div className="events-h">
          {t('Hitos', 'Key events', 'Marcos')} <small className="muted">{t('de la serie', 'from the data', 'da série')}</small>
        </div>
      )}
      <div className="scroll" ref={list}>
        {events.map((e, i) => (
          <div
            key={i}
            className={'ev' + (i === cur ? ' sel' : '') + (e.t > clock ? ' future' : '')}
            role="button"
            tabIndex={0}
            onClick={() => seek(e.t)}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault()
                seek(e.t)
              }
            }}
          >
            <Icon
              name={e.icon}
              size={13}
              color={e.t > clock ? '#b9b1a5' : (e.color ?? '#4a453e')}
              fill={e.icon === 'flame' || e.icon === 'tri'}
            />
            <span className="ev-title">{e.title}</span>
            <span className="t">{when2(data, e.t, locale)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
