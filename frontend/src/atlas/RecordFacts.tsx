import { heatDays } from './dailyHeat'
// Read-only summaries of the loaded evidence. No map, store or network dependencies.
import { useMemo, type ReactNode } from 'react'
import type { Locale } from '../contracts/atlasV2'
import { Icon } from '../components/Icon'
import { downloadCsv } from '../lib/ui'
import { methodsLink } from '../lib/methods'
import { capabilities, recordLabel } from './capabilities'
import { dailySeries, EDITION_URL, METHODS_URL, workedCase } from './daily'
import { when, firmsSats, type DateQA, type EffisProfile } from './data'
import { day, pad2, published, num } from './caseFormat'
import type { Data } from './caseData'
import { effisNames, recordNote } from './coverLabels'
import { usePanelText } from './panelText'

const H = 3600000

export function Section({
  title,
  sub,
  badge,
  children,
  act,
  className,
}: {
  title: ReactNode
  sub?: ReactNode
  badge?: string
  children: ReactNode
  act?: ReactNode
  className?: string
}) {
  const { t } = usePanelText()
  const origin =
    badge === 'DERIVED'
      ? t('Calculado', 'Derived', 'Calculado')
      : badge === 'EXTERNAL'
        ? t('Externo', 'External', 'Externo')
        : badge === 'SOURCE'
          ? t('Fuente', 'Source', 'Fonte')
          : badge
  return (
    <section className={'section ' + (className ?? '')}>
      <div className="section-h">
        <span>
          {title}
          {sub && <small>{sub}</small>}
        </span>
        {badge ? <span className={'prov ' + badge.toLowerCase()}>{origin}</span> : act}
      </div>
      {children}
    </section>
  )
}

const PLATFORMS: [number, string][] = [
  [1, 'Terra'],
  [2, 'Aqua'],
  [4, 'Suomi NPP'],
  [8, 'NOAA-20'],
]
const mins = (m: number) => pad2(Math.floor(m / 60)) + ':' + pad2(m % 60)
/** FIRMS days inside a GlobFire perimeter: an independent record, shown only up to the cursor day. */
export function Detections({ data, clock }: { data: Data; clock: number }) {
  const { t, locale, n } = usePanelText()
  const rows = data.signals ?? []
  const t0 = Date.parse(data.entry.start.slice(0, 10) + 'T00:00:00Z')
  const shown = clock>=data.end ? rows : heatDays(data.entry,clock)??[]
  const later = rows.length - shown.length
  return (
    <Section
      title={t('Calor dentro del perímetro · FIRMS', 'FIRMS inside the perimeter', 'Calor dentro do perímetro · FIRMS')}
      sub={t('(por día UTC)', '(by UTC day)', '(por dia UTC)')}
      badge="EXTERNAL"
    >
      {shown.length ? (
        <div className="fa-table" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>{t('Día', 'Day', 'Dia')}</th>
                <th>{t('Detecciones', 'Detections', 'Deteções')}</th>
                <th>{t('Primera–última', 'First–last', 'Primeira–última')}</th>
                <th>{t('Máx. MW', 'Peak MW', 'Máx. MW')}</th>
                <th>{t('Sat.', 'Sats', 'Sat.')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(([d, mask, first, last, count, peak]) => (
                <tr key={d}>
                  <td>{day(t0 + d * 24 * H, locale)}</td>
                  <td>{n(count)}</td>
                  <td>{mins(first) + (last !== first ? '–' + mins(last) : '')}</td>
                  <td>{peak == null ? '—' : peak === 0 ? '<0.5' : n(peak)}</td>
                  <td
                    title={PLATFORMS.filter(([b]) => mask & b)
                      .map(([, name]) => name)
                      .join(', ')}
                  >
                    {PLATFORMS.filter(([b]) => mask & b).length}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="fa-muted">
          {t(
            'Hasta este momento no hay detecciones dentro del perímetro.',
            'No detection inside the perimeter before the cursor.',
            'Até este momento não há deteções dentro do perímetro.',
          )}
        </p>
      )}
      <p className="fa-muted fa-foot">
        {later
          ? t('Quedan días con detecciones por mostrar', 'More days with detections ahead', 'Dias com deteções ainda por mostrar') +
            ' (' +
            later +
            '). '
          : ''}
        {t(
          'Los recuentos diarios aparecen tras el último paso registrado. El máximo es la detección más potente del día, sin hora exacta. Un valor redondeado a 0 MW puede ser inferior a 0,5 MW. Los sensores tienen distinta resolución y sensibilidad. Se incluyen detecciones de baja confianza.',
          'Daily totals appear after the last recorded pass. The peak is the strongest single detection that day, with no exact time. Values below 0.5 MW may round to zero. Sensors vary in resolution and sensitivity. Low-confidence detections are included.',
          'Os totais diários aparecem após a última passagem registada. O máximo é a deteção mais potente do dia, sem hora exata. Um valor arredondado a 0 MW pode ser inferior a 0,5 MW. Os sensores têm resolução e sensibilidade diferentes. Incluem-se deteções de baixa confiança.',
        )}
      </p>
    </Section>
  )
}

// ---------------------------------------------------------------- EFFIS profile, Sentinel-2 pair, GlobFire date quality
const EFFIS_EXPORT = 'https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-effis-export-v1'
const EFFIS_EXPORT_DL = 'https://github.com/aleetreny/fireline-atlas/releases/download/atlas-effis-export-v1/'
/** records with a ready worked-case ZIP in the export release */
const EFFIS_ZIPS = new Set(['281119'])
const hhmm = (v: number) => pad2(Math.floor(v / 100)) + ':' + pad2(v % 100)
const metres = (m: number | null, locale: Locale) =>
  m == null ? '—' : m < 1000 ? num(m, 0, locale) + ' m' : num(m / 1000, m < 10000 ? 2 : 1, locale) + ' km'
function saveJson(name: string, value: unknown) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

function FirmsTable({ rows, label }: { rows: EffisProfile['firms'] & object; label: string }) {
  const { t, locale, num, n } = usePanelText()
  return (
    <div className="fa-table fa-pass-table" role="region" tabIndex={0} aria-label={label}>
      <table>
        <thead>
          <tr>
            <th>{t('Día UTC', 'UTC day', 'Dia UTC')}</th>
            <th title={t('Detecciones', 'Detections', 'Deteções')}>{t('Focos', 'Count', 'Focos')}</th>
            <th>{t('Primera–última UTC', 'First–last UTC', 'Primeira–última UTC')}</th>
            <th>{t('Máx. MW', 'Peak MW', 'Máx. MW')}</th>
            <th>{t('Satélites', 'Satellites', 'Satélites')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([d, count, first, last, sats, peak]) => (
            <tr key={d}>
              <td>{when(d, locale)}</td>
              <td>{n(count)}</td>
              <td>{hhmm(first) + (last !== first ? '–' + hhmm(last) : '')}</td>
              <td>{peak == null ? '—' : num(peak, peak < 10 ? 1 : 0)}</td>
              <td title={sats}>{firmsSats(sats).join(', ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Everything EFFIS publishes about one burn scar, beside what the atlas measures on its geometry. */
export function EffisCard({ data }: { data: Data }) {
  const { t, locale, num, n } = usePanelText()
  const e = data.entry
  const p = data.profile
  if (!p)
    return (
      <Section title={t('Datos de EFFIS', 'EFFIS profile', 'Dados do EFFIS')} badge="SOURCE">
        <p className="fa-muted">
          {t(
            'Los datos de EFFIS no están disponibles en esta vista.',
            'EFFIS profile unavailable in this view.',
            'Os dados do EFFIS não estão disponíveis nesta vista.',
          )}
        </p>
      </Section>
    )
  const firstDay = p.first?.slice(0, 10) ?? ''
  const prior = p.firms?.filter(([d]) => firstDay && d < firstDay) ?? []
  const during = p.firms?.filter(([d]) => !firstDay || d >= firstDay) ?? []
  const sum = (r: typeof prior) => r.reduce((t, x) => t + x[1], 0)
  const name = 'effis-' + p.id
  const csv = () =>
    downloadCsv(
      name + '-firms.csv',
      ['effis_id', 'utc_day', 'window', 'detections', 'first_utc', 'last_utc', 'satellite_codes', 'satellites', 'peak_frp_mw'],
      (p.firms ?? []).map(([d, c, f, l, sats, peak]) => [
        p.id,
        d,
        firstDay && d < firstDay ? 'before_first_mapping' : 'from_first_mapping',
        c,
        hhmm(f),
        hhmm(l),
        sats,
        firmsSats(sats).join('|'),
        peak,
      ]),
    )
  const coverLabels = effisNames(locale)
  const order = (p.cover ?? [])
    .map((v, i) => [v, i] as const)
    .filter(([v]) => v > 0)
    .sort((a, b) => b[0] - a[0])
  return (
    <Section
      title={t('Datos de EFFIS', 'EFFIS profile', 'Dados do EFFIS')}
      sub={p.category ? '(' + p.category + ')' : undefined}
      className="fa-effis"
      act={
        <span className="fa-effis-dl">
          <button
            className="btn-sm"
            aria-label={t(
              'Descargar ficha de EFFIS en JSON',
              'Download the EFFIS profile as JSON',
              'Descarregar ficha do EFFIS em JSON',
            )}
            onClick={() =>
              saveJson(name + '-profile.json', { ...p, effisRoundedHa: e.ha, source: e.source, credit: e.credit, license: e.license })
            }
          >
            <Icon name="download" size={11} /> JSON
          </button>
          <button
            className="btn-sm"
            aria-label={t(
              'Descargar detecciones diarias de FIRMS en CSV',
              'Download the FIRMS days as CSV',
              'Descarregar deteções diárias do FIRMS em CSV',
            )}
            disabled={!p.firms?.length}
            onClick={csv}
          >
            <Icon name="download" size={11} /> CSV
          </button>
        </span>
      }
    >
      <dl className="kv">
        <dt>{t('Área del contorno', 'Area of the geometry', 'Área do contorno')}</dt>
        <dd>
          <b>{p.areaHa != null ? num(p.areaHa, p.areaHa < 10 ? 2 : p.areaHa < 100 ? 1 : 0) + ' ha' : '—'}</b> · EPSG:3035
        </dd>
        <dt>{t('Área publicada', 'EFFIS area', 'Área publicada')}</dt>
        <dd>
          {e.ha
            ? n(e.ha) + ' ' + t('ha, redondeada por EFFIS', 'ha, rounded by EFFIS', 'ha, arredondada pelo EFFIS')
            : t('EFFIS redondea a 0 ha', 'rounded to 0 ha by EFFIS', 'O EFFIS arredonda para 0 ha')}
        </dd>
        <dt>{t('Perímetro', 'Perimeter', 'Perímetro')}</dt>
        <dd>
          {metres(p.perimeterM, locale)} {t('· geodésico', '· geodesic', '· geodésico')}
        </dd>
        <dt>{t('Partes', 'Parts', 'Partes')}</dt>
        <dd>
          {p.components == null
            ? '—'
            : p.components === 1
              ? t('1 polígono', '1 polygon', '1 polígono')
              : n(p.components) + ' ' + t('polígonos separados', 'separate polygons', 'polígonos separados')}
        </dd>
        <dt>{t('Primer mapa', 'First mapping', 'Primeiro mapa')}</dt>
        <dd>{published(p.first, false, locale)}</dd>
        <dt>{t('Último mapa', 'Last mapping', 'Último mapa')}</dt>
        <dd>
          {p.last && p.last !== p.first
            ? published(p.last, false, locale)
            : published(p.last, false, locale) + ' ' + t('· mapa único', '· single mapping', '· mapa único')}
        </dd>
        <dt>{t('Actualización', 'Record updated', 'Atualização')}</dt>
        <dd>{published(p.updated, false, locale)}</dd>
        {p.naturaPct != null && (
          <>
            <dt>Natura 2000</dt>
            <dd>
              {num(p.naturaPct, 1)}
              {t('% del área', '% of the area', '% da área')}
            </dd>
          </>
        )}
      </dl>
      <p className="fa-foot">
        {t(
          'EFFIS publica las fechas de los mapas y de sus revisiones sin indicar la zona horaria. Se desconoce cuándo empezó o terminó el fuego. Solo se dibujan los contornos publicados.',
          'EFFIS publishes mapping and revision times without a time zone. These dates cannot establish when the fire started or ended. Only published outlines are drawn.',
          'O EFFIS publica as datas dos mapas e das revisões sem indicar o fuso horário. Desconhece-se quando começou ou terminou o incêndio. Só se desenham os contornos publicados.',
        )}
      </p>
      <h4 className="fa-h4">
        {t('Qué había dentro del perímetro', 'Land cover inside the perimeter', 'Ocupação do solo no perímetro')}
      </h4>
      {p.cover ? (
        <div
          className="fa-cover"
          role="list"
          aria-label={t('Porcentaje por tipo de suelo', 'Land cover shares', 'Percentagem por cobertura')}
        >
          {order.map(([v, i]) => (
            <div key={i} className="fa-cover-row" role="listitem">
              <span className="fa-cover-name">{coverLabels[i]}</span>
              <span className="fa-cover-bar">
                <i style={{ width: Math.max(1, v) + '%' }} />
              </span>
              <span className="fa-cover-v">{num(v, v < 10 ? 1 : 0)}%</span>
            </div>
          ))}
          {!order.length && (
            <p className="fa-muted">
              {t(
                'La fuente indica un 0 % en las nueve categorías.',
                'All nine classes are 0% in the source.',
                'A fonte indica 0 % nas nove categorias.',
              )}
            </p>
          )}
        </div>
      ) : (
        <p className="fa-muted">
          {t(
            'No se publicaron porcentajes por tipo de suelo.',
            'No land-cover shares published for this record.',
            'Não foram publicadas percentagens por cobertura.',
          )}
        </p>
      )}
      <h4 className="fa-h4">
        {t('Calor dentro del perímetro final · FIRMS', 'FIRMS inside the final perimeter', 'Calor dentro do perímetro final · FIRMS')}
      </h4>
      {p.firms == null ? (
        <p className="fa-muted fa-firms-none">
          {t(
            'Falta cobertura de FIRMS. No se pudo comprobar si hubo detecciones.',
            'No FIRMS coverage for this record: detections were not checked.',
            'Sem cobertura FIRMS. Não foi possível verificar se houve deteções.',
          )}
        </p>
      ) : !p.firms.length ? (
        <p className="fa-muted fa-firms-zero">
          {t(
            'FIRMS no registró detecciones dentro del perímetro final desde siete días antes del primer mapa hasta el último.',
            'No FIRMS detection inside the final perimeter, from 7 days before the first mapping to the last one.',
            'O FIRMS não registou deteções dentro do perímetro final desde sete dias antes do primeiro mapa até ao último.',
          )}
        </p>
      ) : (
        <>
          <p className="fa-sub">
            {t('Siete días antes del primer mapa ·', '7 days before the first mapping ·', 'Sete dias antes do primeiro mapa ·')}{' '}
            {n(sum(prior))} {sum(prior) === 1 ? t('detección', 'detection', 'deteção') : t('detecciones', 'detections', 'deteções')}
          </p>
          {prior.length ? (
            <FirmsTable
              rows={prior}
              label={t('FIRMS antes del primer mapa', 'FIRMS before the first mapping', 'FIRMS antes do primeiro mapa')}
            />
          ) : (
            <p className="fa-muted">{t('Ninguna.', 'None.', 'Nenhuma.')}</p>
          )}
          <p className="fa-sub">
            {t('Desde el día del primer mapa ·', 'From the first mapping day ·', 'Desde o dia do primeiro mapa ·')} {n(sum(during))}{' '}
            {sum(during) === 1 ? t('detección', 'detection', 'deteção') : t('detecciones', 'detections', 'deteções')}
          </p>
          {during.length ? (
            <FirmsTable
              rows={during}
              label={t('FIRMS desde el primer mapa', 'FIRMS from the first mapping', 'FIRMS desde o primeiro mapa')}
            />
          ) : (
            <p className="fa-muted">{t('Ninguna.', 'None.', 'Nenhuma.')}</p>
          )}
        </>
      )}
      <p className="fa-foot">
        {t(
          'Se cuentan por día UTC los píxeles de calor de NASA FIRMS cuyo centro cae dentro del perímetro final de EFFIS. Pueden tener otro origen. No indican cómo avanzó el incendio.',
          'NASA FIRMS pixel centres that fall inside the final EFFIS perimeter, by UTC day. They are not attributed to this fire and do not time its spread.',
          'Contam-se por dia UTC os píxeis de calor do NASA FIRMS cujo centro fica no perímetro final do EFFIS. Podem ter outra origem. Não indicam como o fogo avançou.',
        )}
      </p>
      <p className="fa-foot fa-effis-export">
        <a href={EFFIS_EXPORT} target="_blank" rel="noreferrer">
          {t('Descargar la colección EFFIS ↗', 'Complete EFFIS scientific export ↗', 'Descarregar a coleção EFFIS ↗')}
        </a>
        {EFFIS_ZIPS.has(p.id) && (
          <>
            {' '}
            ·{' '}
            <a href={EFFIS_EXPORT_DL + 'effis-' + p.id + '.zip'} rel="noreferrer">
              effis-{p.id}.zip ↗
            </a>
          </>
        )}
      </p>
    </Section>
  )
}

export function DateQuality({ data, qa }: { data: Data; qa: DateQA | null }) {
  const { t, num, n } = usePanelText()
  const dated = data.entry.chronicle ? data.entry.chronicle.d.reduce((t, v) => t + (v < 254 ? 1 : 0), 0) : 0
  const share = (v: number) =>
    dated
      ? ' (' +
        num((100 * v) / dated, v && (100 * v) / dated < 1 ? 1 : 0) +
        t('% de ', '% of ', '% de ') +
        n(dated) +
        t(' celdas con fecha)', ' dated cells)', ' células com data)')
      : ''
  const d = (v: number) => num(v, v % 1 ? 1 : 0) + (v === 1 ? t(' día', ' day', ' dia') : t(' días', ' days', ' dias'))
  return (
    <Section
      title={t('Incertidumbre de la fecha', 'Date uncertainty', 'Incerteza da data')}
      sub={t('(MCD64A1 por celda)', '(MCD64A1 per cell)', '(MCD64A1 por célula)')}
      badge="DERIVED"
      className="fa-dateqa"
    >
      {qa ? (
        <>
          <dl className="kv">
            <dt>{t('Mediana', 'Median', 'Mediana')}</dt>
            <dd>
              <b>± {d(qa.median)}</b>
            </dd>
            <dt>{t('Percentil 95', '95th percentile', 'Percentil 95')}</dt>
            <dd>{d(qa.p95)}</dd>
            <dt>{t('Máximo', 'Maximum', 'Máximo')}</dt>
            <dd>{d(qa.max)}</dd>
            <dt>{t('Fecha reasignada', 'Relabelled', 'Data reatribuída')}</dt>
            <dd>
              {n(qa.relabeled)} {qa.relabeled === 1 ? t('celda', 'cell', 'célula') : t('celdas', 'cells', 'células')}
              {share(qa.relabeled)}
            </dd>
            <dt>{t('Periodo corto', 'Short period', 'Período curto')}</dt>
            <dd>
              {n(qa.shortened)} {qa.shortened === 1 ? t('celda', 'cell', 'célula') : t('celdas', 'cells', 'células')}
              {share(qa.shortened)}
            </dd>
          </dl>
          <p className="fa-foot">
            {t(
              'MODIS calcula la incertidumbre de cada celda con fecha única a partir de los huecos entre observaciones. Puede reasignar una fecha según las celdas vecinas, acortar el periodo de observación o hacer ambas cosas. Estas cifras no acotan la duración del incendio.',
              'MODIS estimates uncertainty for each uniquely dated cell from gaps between observations. A cell can get a new date from its surroundings, a shorter mapping period or both. These figures do not bound the duration of the fire.',
              'O MODIS estima a incerteza de cada célula com data única pelas lacunas entre observações. Pode reatribuir a data com base nas células vizinhas, encurtar o período observado ou fazer ambos. Estes valores não delimitam a duração do incêndio.',
            )}
          </p>
        </>
      ) : (
        <p className="fa-muted">
          {t(
            'MODIS no asigna una fecha única a ninguna celda. Sin fechas no podemos calcular la incertidumbre.',
            'No cell of this event has a unique MODIS burn date, so no uncertainty can be given.',
            'O MODIS não atribui uma data única a qualquer célula. Sem datas não é possível calcular a incerteza.',
          )}
        </p>
      )}
    </Section>
  )
}

/** GlobFire: every UTC day of the window as one CSV row, from the burn days and FIRMS days already loaded. */
export function DailySeries({ data }: { data: Data }) {
  const { t, n } = usePanelText()
  const series = useMemo(() => dailySeries(data.entry), [data.entry])
  if (!series) return null
  const zip = workedCase(data.entry)
  const missing = [
    !series.cells && t('fecha de quema por celda', 'cell burn days', 'data da queima por célula'),
    !series.detections && t('detecciones diarias', 'FIRMS days', 'deteções diárias'),
  ].filter(Boolean)
  return (
    <Section
      title={t('Datos por día', 'Daily series', 'Dados por dia')}
      sub={'(' + n(series.days) + ' ' + t('Día UTC', 'UTC day', 'Dia UTC') + (series.days > 1 ? 's' : '') + ')'}
      act={
        <button
          className="btn-sm"
          aria-label={t('Descargar datos diarios en CSV', 'Download the daily series as CSV', 'Descarregar dados diários em CSV')}
          onClick={() => downloadCsv(series.name, series.header, series.rows)}
        >
          <Icon name="download" size={11} /> CSV
        </button>
      }
    >
      <p className="fa-muted">
        {t(
          'El CSV incluye todos los días del intervalo, las celdas con fecha, el porcentaje acumulado y las detecciones de FIRMS. Las casillas vacías indican que falta el dato.',
          'Dated cells, running share and FIRMS detections for every day of the window, empty days included. Blank fields mark missing evidence.',
          'O CSV inclui todos os dias do intervalo, as células com data, a percentagem acumulada e as deteções FIRMS. Os campos vazios indicam dados em falta.',
        )}
      </p>
      {missing.length > 0 && (
        <p className="fa-foot">
          {t('Columnas sin datos', 'Missing columns', 'Colunas sem dados')} · {missing.join(', ')}
        </p>
      )}
      <p className="fa-foot">
        <a href={EDITION_URL} target="_blank" rel="noreferrer">
          {t('Edición científica ↗', 'Scientific edition ↗', 'Edição científica ↗')}
        </a>{' '}
        ·{' '}
        <a href={METHODS_URL} target="_blank" rel="noreferrer">
          {t('Métodos ↗', 'Methods ↗', 'Métodos ↗')}
        </a>
        {zip && (
          <>
            {' '}
            ·{' '}
            <a href={zip} rel="noreferrer">
              {t('Ejemplo completo en ZIP ↗', 'Worked case ZIP ↗', 'Exemplo completo em ZIP ↗')}
            </a>
          </>
        )}
      </p>
    </Section>
  )
}

export function AboutTab({ data, exaggeration }: { data: Data; exaggeration: number | null }) {
  const { t, locale, num } = usePanelText()
  const e = data.entry
  return (
    <>
      <Section title={t('Cómo leer el mapa', 'What you are seeing', 'Como ler o mapa')}>
        <p className="fa-p">
          {recordLabel(e, locale)}.{' '}
          {capabilities(e).incomplete
            ? t(
                'La cartografía está incompleta. Reintenta la carga antes de comparar áreas.',
                'Mapping is incomplete. Retry before comparing areas.',
                'A cartografia está incompleta. Tente novamente antes de comparar áreas.',
              )
            : data.unit === 'day'
              ? t(
                  'MODIS (MCD64A1, colección 6.1) estima el día en que se quemó cada celda. De oscuro a claro se lee el orden de los días. El azul indica que falta una fecha única. Las áreas diarias se estiman por el número de celdas. Se desconocen la hora y la posición del frente.',
                  'MODIS (MCD64A1, Collection 6.1) estimates the burn day for each grid cell. Dark to light means early to late. Blue cells lack a unique date. Daily areas are approximate shares based on cell counts. Time of day and flame position are unknown.',
                  'O MODIS (MCD64A1, coleção 6.1) estima o dia da queima por célula. Os tons vão do escuro ao claro por ordem de dia. O azul indica que falta uma data única. As áreas diárias estimam-se pela contagem de células. Desconhecem-se a hora e a posição da frente.',
                )
              : data.unit === 'hour'
                ? t(
                    'GOFER-Combined usa detecciones de GOES-16 y GOES-17 para estimar el área quemada cada hora. Las zonas más recientes se ven más claras. La línea pálida marca el límite estimado a la hora elegida.',
                    'GOFER-Combined estimates the area burned each hour using GOES-16 and GOES-17 detections. Lighter cells were added later. The pale line is the estimated boundary at the selected hour.',
                    'O GOFER-Combined usa deteções GOES-16 e GOES-17 para estimar a área ardida a cada hora. As zonas mais recentes são mais claras. A linha pálida marca o limite estimado na hora escolhida.',
                  )
                : data.dated
                  ? t(
                      'El tono indica cuándo aparece cada zona por primera vez, de oscuro a claro. La reproducción pasa de un mapa publicado al siguiente. Se desconoce el avance entre ellos.',
                      'Colour shows when each patch first appeared, from dark to light. Playback steps through the published maps. Spread between observations is unknown.',
                      'A cor indica quando cada zona aparece pela primeira vez, do escuro ao claro. A reprodução passa de um mapa publicado ao seguinte. Desconhece-se o avanço entre mapas.',
                    )
                  : data.steps.length
                    ? t(
                        'El contorno muestra la superficie cartografiada. No hay una secuencia para reconstruir el avance del fuego.',
                        'One published outline shows the mapped area. There is no sequence to reconstruct how the fire spread.',
                        'O contorno mostra a área cartografada. Não há uma sequência para reconstruir o avanço do fogo.',
                      )
                    : t(
                        'Solo se conoce la ubicación. La fuente no indica un contorno.',
                        'Only the location of this record is published.',
                        'Só se conhece a localização. A fonte não indica um contorno.',
                      )}
        </p>
        {data.hotspots.length > 0 && (
          <p className="fa-p">
            {t(
              'Los puntos de calor de NASA FIRMS pueden tener otro origen. Aparecen al pasar el satélite y se atenúan durante ',
              'NASA FIRMS heat detections may have other sources. They appear at the satellite pass and fade over ',
              'Os pontos de calor do NASA FIRMS podem ter outra origem. Aparecem à passagem do satélite e atenuam-se durante ',
            )}
            {data.unit === 'hour' ? '18 h' : '48 h'}.
          </p>
        )}
        <p className="fa-p">
          {exaggeration == null
            ? t('Relieve desactivado.', 'Terrain is off.', 'Relevo desativado.')
            : t(
                'Escala vertical del modelo de elevación público',
                'Vertical scale of the public elevation model',
                'Escala vertical do modelo público de elevação',
              ) +
              ' · ' +
              num(exaggeration, 1) +
              '×.'}{' '}
          {t(
            'Arrastra con el botón derecho o con dos dedos para inclinar y girar el mapa.',
            'Drag with the right mouse button or two fingers to tilt and rotate.',
            'Arraste com o botão direito ou com dois dedos para inclinar e rodar o mapa.',
          )}
        </p>
      </Section>
      {(e.notes || data.notes) && (
        <Section title={t('Notas de la fuente', 'Notes on this record', 'Notas da fonte')}>
          {e.notes && <p className="fa-p">{recordNote(e, locale)}</p>}
          {data.notes && data.notes !== e.notes && <p className="fa-p">{recordNote(e, locale, data.notes)}</p>}
        </Section>
      )}
      {e.url && (
        <Section title={t('Fuente', 'Source', 'Fonte')}>
          <p className="fa-p">
            {e.source}
            {e.credit ? ' · ' + e.credit : ''}
            {e.license ? ' · ' + e.license : ''}
          </p>
          <p className="fa-p">
            <a className="btn-ghost" href={e.url} target="_blank" rel="noreferrer">
              {e.collection === 'world'
                ? t('Fuente ↗ GWIS', 'Source ↗ GWIS', 'Fonte ↗ GWIS')
                : t('Fuente ↗', 'Source ↗', 'Fonte ↗')}
            </a>
          </p>
        </Section>
      )}
      <Section title={t('Métodos', 'Methods', 'Métodos')}>
        <p className="fa-p">
          <a {...methodsLink('atlas')}>
            {t(
              'Cómo se obtienen los datos y qué límites tienen',
              'How the data was produced and its limits',
              'Como se obtêm os dados e quais os seus limites',
            )}
          </a>
        </p>
        {data.dated && (
          <p className="fa-p">
            <kbd>{t('Espacio', 'Space', 'Espaço')}</kbd> {t('reproducir o pausar', 'play or pause', 'reproduzir ou pausar')} ·{' '}
            <kbd>←</kbd> <kbd>→</kbd> {t('paso anterior o siguiente', 'previous or next step', 'passo anterior ou seguinte')}.{' '}
            {t('Puedes descargar las gráficas en CSV.', 'You can download charts as CSV.', 'Pode descarregar os gráficos em CSV.')}
          </p>
        )}
      </Section>
    </>
  )
}
