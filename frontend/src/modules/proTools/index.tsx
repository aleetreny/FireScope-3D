import { useMemo, useState } from 'react'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import type { Point } from '../../atlas/data'
import { translate, utc } from '../../i18n/field'
import { parseInstant } from '../twoClocks/clock'
import { usePick, useSceneClock } from '../twin3d/shared'
import { useOverlay } from '../twin3d/overlay'
import { fieldTime, importAreas, key, readLibrary, type Imported, type Library, type Note } from './records'
import { Teaching } from './Teaching'
import Workspace from './Workspace'
import { Exports } from './Exports'
import '../twin3d/field.css'
import './style.css'

const imports=new Map<string,Imported>()
export default function ProTools(p: CaseToolsProps) {
  const {
    entry,
    engine: { map },
    locale,
    clockMs,
  } = p
  useSceneClock(p)
  const t = translate(locale)
  const [lib, setLib] = useState<Library | null>(() => {
    try {
      return readLibrary()
    } catch {
      return null
    }
  })
  const [warning, warn] = useState(false)
  const [bookName, name] = useState('')
  const [body, write] = useState('')
  const [editing, edit] = useState<Note>()
  const [position, locate] = useState<Point>()
  const [picking, pick] = useState(false)
  const record=[entry.collection,entry.year,entry.id].join('/')
  const [file, present] = useState<Imported|undefined>(()=>imports.get(record))
  function load(value?:Imported){
    if(value) imports.set(record,value)
    else imports.delete(record)
    present(value)
  }
  const [invalid, fail] = useState(false)
  const [view, show] = useState(0)
  const [recording, live] = useState(false)
  const id=record
  // Keep large imported polygons out of MapLibre's worker queue on each clock tick.
  const byTime = useMemo(() => [...(lib?.notes[id] ?? [])].sort((a, b) => (a.at ?? '').localeCompare(b.at ?? '')), [lib, id])
  const hidden = byTime.findIndex((n) => n.at && parseInstant(n.at) > clockMs)
  const notes = useMemo(() => byTime.slice(0, hidden === -1 ? byTime.length : hidden).reverse(), [byTime, hidden])
  const features = useMemo(() => {
    const points: GeoJSON.Feature[] = notes.map((n) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: n.point },
    }))
    if (position)
      points.push({ type: 'Feature', properties: { cursor: true }, geometry: { type: 'Point', coordinates: position } })
    file?.areas.forEach((geometry) => points.push({ type: 'Feature', geometry, properties: {} }))
    return points
  }, [notes, position, file])
  useOverlay(map, 'field-data', features)
  usePick(p, picking && !view, (point) => {
    locate(point)
    pick(false)
  })
  function save(update: (current: Library) => Library) {
    try {
      const next = update(readLibrary())
      localStorage.setItem(key, JSON.stringify(next))
      setLib(next)
      warn(false)
      return true
    } catch {
      warn(true)
      return false
    }
  }
  function reset() {
    write('')
    locate(undefined)
    pick(false)
    edit(undefined)
  }
  function add() {
    if (!body.trim() || !position) return
    const now = new Date().toISOString()
    const n: Note = {
      body: body.trim(),
      point: position,
      id: editing?.id ?? now,
      created: editing?.created ?? now,
      at: editing ? editing.at : fieldTime(p),
    }
    if (
      save((current) => ({
        ...current,
        notes: { ...current.notes, [id]: [n, ...(current.notes[id] ?? []).filter((old) => old.id !== n.id)] },
      }))
    )
      reset()
  }
  function toggle(book: string, remove?: string) {
    const href =
      '?' +
      new URLSearchParams({
        case: entry.id,
        tool: 'proTools',
        lang: locale,
        ...(entry.year ? { gy: String(entry.year) } : {}),
      })
    save((current) => ({
      ...current,
      books: current.books.map((b) =>
        b.name === book
          ? {
              ...b,
              items: remove
                ? b.items.filter((item) => item.id !== remove)
                : [...b.items.filter((item) => item.id !== id), { id, title: entry.name, href }],
            }
          : b,
      ),
    }))
  }
  const buttons = [
    t('Cuaderno', 'Notebook', 'Caderno'),
    t('Exportar', 'Export', 'Exportar'),
    t('Clase y vídeo', 'Class & video', 'Aula e vídeo'),
  ]
  const remove = t('Eliminar', 'Delete', 'Remover')
  return (
    <section className="ft">
      <div className="ft-nav">
        {buttons.map((label, i) => (
          <button
            key={i}
            aria-pressed={view === i}
            onClick={() => {
              show(i)
              pick(false)
            }}
          >
            {label}
            {recording && i === 2 ? ' ● REC' : ''}
          </button>
        ))}
      </div>
      <Workspace p={p} file={file} restore={(library,area)=>{setLib(library);load(area);pick(false);fail(false)}}/>
      <div hidden={view !== 0}>
        <div className="ft-block">
          <h3>
            {t('Notas de campo', 'Field notes', 'Notas de campo')}
            <small>{utc(fieldTime(p) ?? '')}</small>
          </h3>
          <small>
            {p.steps.length <= 1 ? t(
              'Anota lo que ves en el mapa. La nota se guarda solo en este navegador.',
              'Note what you see on the map. Notes stay in this browser.',
              'Anote o que vê no mapa. A nota é guardada apenas neste navegador.',
            ) : t(
              'Anota lo que ves en un punto del mapa. Se guarda solo en este navegador y aparece al llegar a su hora en la línea de tiempo.',
              'Note what you see at a point on the map. Stored in this browser only; it appears at its time on the timeline.',
              'Anote o que vê num ponto do mapa. Fica só neste navegador e aparece ao chegar à sua hora na linha do tempo.',
            )}
          </small>
          {(!lib || warning) && (
            <p role="alert">
              {t(
                'No se puede guardar en este navegador.',
                'Local storage unavailable.',
                'Não é possível guardar neste navegador.',
              )}
            </p>
          )}
          <textarea
            aria-label={buttons[0]}
            value={body}
            onChange={(e) => write(e.target.value)}
            maxLength={2000}
            rows={3}
            placeholder={t(
              'Qué observas y por qué importa',
              'What do you see and why does it matter?',
              'O que observa e porquê?',
            )}
          />
          <div className="ft-actions">
            <button aria-pressed={picking} onClick={() => pick(!picking)}>
              {picking ? t('Toca el mapa', 'Tap map', 'Toque no mapa') : t('Marcar punto', 'Pick point', 'Marcar ponto')}
            </button>
            <button
              onClick={() => {
                locate(map.getCenter().wrap().toArray())
                pick(false)
              }}
            >
              {t('Centro', 'Centre', 'Centro')}
            </button>
            <button className="ft-main" disabled={!position || !body.trim() || !lib} onClick={add}>
              {t('Guardar', 'Save', 'Guardar')}
            </button>
            {(editing || position) && <button onClick={reset}>{t('Cancelar', 'Cancel', 'Cancelar')}</button>}
          </div>
          {position && <small>{position.map((n) => n.toFixed(5)).join(', ')}</small>}
          {notes.map((note) => (
            <div className="ft-note" key={note.id}>
              <small>
                {utc(fieldTime(p, note.at) ?? '')} · {note.point.map((n) => n.toFixed(5)).join(', ')}
              </small>
              <p>{note.body}</p>
              <div className="ft-actions">
                <button onClick={() => map.easeTo({ center: note.point })}>{t('Localizar', 'Locate', 'Localizar')}</button>
                <button
                  onClick={() => {
                    edit(note)
                    write(note.body)
                    locate(note.point)
                  }}
                >
                  {t('Editar', 'Edit', 'Editar')}
                </button>
                <button
                  onClick={() => {
                    if (
                      window.confirm(t('¿Eliminar esta nota?', 'Delete this note?', 'Remover esta nota?')) &&
                      save((current) => ({
                        ...current,
                        notes: { ...current.notes, [id]: current.notes[id].filter((n) => n.id !== note.id) },
                      })) &&
                      editing === note
                    )
                      reset()
                  }}
                >
                  {remove}
                </button>
              </div>
            </div>
          ))}
        </div>
        <div className="ft-block">
          <h3>{t('Tu propio contorno', 'Your own outline', 'O seu próprio contorno')}</h3>
          <small>
            {t(
              'Carga un contorno tuyo para verlo en el mapa. No se sube ni se guarda.',
              'Load your own outline to see it on the map. Not uploaded or saved.',
              'Carregue um contorno seu para o ver no mapa. Não é enviado nem guardado.',
            )}{' '}
            GeoJSON · Polygon / MultiPolygon · WGS 84 · 2D · ≤5 MB
          </small>
          <input
            className="ft-file"
            type="file"
            accept=".geojson,.json"
            aria-label={t('Cargar un contorno propio', 'Load your own outline', 'Carregar um contorno próprio')}
            onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              try {
                if (f.size > 5000000) throw Error('Size')
                load(importAreas(f.name, await f.text()))
                fail(false)
              } catch {
                fail(true)
              }
            }}
          />
          {invalid && (
            <p role="alert">
              {t(
                'No se pudo leer el archivo. Revisa el formato, el tamaño y los anillos. Deben estar cerrados, sin cruces ni huecos exteriores. Máximo 100.000 vértices.',
                'The file could not be read. Check format, size and rings. Close all rings and check for intersections or holes outside the outline. Limit 100,000 vertices.',
                'Não foi possível ler o ficheiro. Verifique o formato, o tamanho e os anéis. Feche os anéis e verifique cruzamentos e buracos exteriores. Máximo de 100 000 vértices.',
              )}
            </p>
          )}
          {file && (
            <>
              <p>
                {file.name} · {file.areas.length} {t('polígonos', 'polygons', 'polígonos')}
              </p>
              <div className="ft-actions">
                <button onClick={() => map.fitBounds(file.box, { padding: 40, maxZoom: 17 })}>
                  {t('Encuadrar', 'Fit', 'Enquadrar')}
                </button>
                <button onClick={() => load(undefined)}>{remove}</button>
              </div>
            </>
          )}
        </div>
        <div className="ft-block">
          <h3>{t('Tus colecciones', 'Your collections', 'As suas coleções')}</h3>
          <small>
            {t(
              'Listas de incendios guardadas solo en este navegador.',
              'Lists of fires, stored in this browser only.',
              'Listas de incêndios guardadas só neste navegador.',
            )}
          </small>
          <form
            className="ft-actions"
            onSubmit={(e) => {
              e.preventDefault()
              if (save((current) => ({ ...current, books: [...current.books, { name: bookName.trim(), items: [] }] })))
                name('')
            }}
          >
            <input
              aria-label={t('Nombre de colección', 'Collection name', 'Nome da coleção')}
              maxLength={60}
              placeholder={t('Nombre de colección', 'Collection name', 'Nome da coleção')}
              value={bookName}
              onChange={(e) => name(e.target.value)}
            />
            <button disabled={!lib || !bookName.trim() || lib.books.some((b) => b.name === bookName.trim())}>
              {t('Crear', 'Create', 'Criar')}
            </button>
          </form>
          {lib?.books.map((b) => (
            <div key={b.name} className="ft-note">
              <b>
                {b.name} · {b.items.length}
              </b>
              {!b.items.some((item) => item.id === id) && (
                <button onClick={() => toggle(b.name)}>{t('+ Este caso', '+ This case', '+ Este caso')}</button>
              )}
              {!b.items.length && (
                <button
                  onClick={() =>
                    save((current) => ({ ...current, books: current.books.filter((book) => book.name !== b.name) }))
                  }
                >
                  {remove}
                </button>
              )}
              {b.items.map((item) => (
                <div className="ft-actions" key={item.id}>
                  <a href={item.href}>{item.title}</a>
                  <button onClick={() => toggle(b.name, item.id)}>{remove}</button>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div hidden={view !== 1}>
        <Exports key={file?.name} p={p} notes={notes} file={file} />
      </div>
      <div hidden={view !== 2}>
        <Teaching p={p} recording={recording} set={live} />
      </div>
    </section>
  )
}
