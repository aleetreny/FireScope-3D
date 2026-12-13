// Main-thread client of the corpus worker: one shared worker, promise-based requests,
// and a tiny event bus for loading progress.
import type { RecordEvidence } from '../contracts/atlasV2'
import { assetUrl } from '../lib/edition'
import type { Collection, Entry } from './data'

export type LayerId = 'replay' | 'scar' | 'event' | 'expanded'
export interface CorpusFilter {
  year: number | null
  minHa: number
  evidence?: number
  evidenceYear?: number
  country: string
  /** Optional subset of expanded sub-sources (empty/omitted = all 9 sources). */
  expandedSources?: string[]
}
/** [lon, lat, count, ha, clusterId (-1 for a record), ref (-1 for a cluster), name, date] */
export type Packed = [number, number, number, number, number, number, string, string?]
export interface ListRow extends RecordEvidence {
  ref: number
  layer: LayerId
  id: string
  name: string
  country: string
  start: string
  end: string
  ha: number
  steps: number
  collection: Collection
  source: string
  report: boolean
  sequence?: string
  year?: number
  incident?: string
  location?: string
  lon: number
  lat: number
  sourceId?: string
  hasPosition?: boolean
}
export interface ViewResult {
  clusters: Partial<Record<LayerId, Packed[]>>
  counts: Partial<Record<LayerId, number>>
  list: ListRow[]
}
export type Hist = Partial<Record<LayerId, Record<number, number>>>
export interface Totals {
  replay: number
  scar: number
  event: number
  effis: number
  spain: number
  research: number
  hourly?: number
  worldYear?: number
  expanded?: number
  expandedBySource?: Record<string, number>
}
export type Request =
  | { type: 'init'; id: number; base?: string }
  | { type: 'load'; id: number; name: 'research' | 'hourly' | 'effis' | 'spain' | 'world' | 'expanded'; year?: number; sources?: string[] }
  | { type: 'filter'; id: number; filter: CorpusFilter }
  | { type: 'view'; id: number; bbox: [number, number, number, number]; zoom: number; layers: LayerId[]; limit: number }
  | { type: 'expand'; id: number; layer: LayerId; cluster: number }
  | { type: 'leaves'; id: number; layer: LayerId; cluster: number }
  | { type: 'search'; id: number; q: string; layers?: LayerId[] }
  | { type: 'entry'; id: number; ref: number }
  | { type: 'record'; id: number; key: string; year?: number }
  | { type: 'related'; id: number }
  | { type: 'cell'; id: number; year: number; cell: number }
  | { type: 'extent'; id: number; layers: LayerId[] }
export type Progress = {
  type: 'progress'
  name: string
  year?: number
  state: 'loading' | 'ready' | 'error'
  message?: string
  hist?: Hist
  totals?: Totals
}
export type Response = { type: 'reply'; id: number; value?: unknown; error?: string } | Progress

type Body<T> = T extends { id: number } ? Omit<T, 'id'> : never
let worker: Worker | undefined
let seq = 0
const pending = new Map<number, [(v: unknown) => void, (e: Error) => void]>()
const listeners = new Set<(p: Progress) => void>()
export const progress: Record<string, Progress> = {}

function boot() {
  if (worker) return worker
  worker = new Worker(new URL('./corpus.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<Response>) => {
    const m = e.data
    if (m.type === 'progress') {
      progress[m.name + (m.year ? ':' + m.year : '')] = m
      listeners.forEach((f) => f(m))
      return
    }
    const p = pending.get(m.id)
    if (!p) return
    pending.delete(m.id)
    if (m.error) p[1](new Error(m.error))
    else p[0](m.value)
  }
  worker.onerror = (e) => {
    worker?.terminate()
    worker = undefined
    ready = undefined
    lastRecord = undefined
    for (const [, [, reject]] of pending) reject(new Error(e.message || 'The corpus worker stopped.'))
    pending.clear()
  }
  return worker
}
function ask<T>(body: Body<Request>): Promise<T> {
  // The first message can be a deep link, before the explorer calls init().
  const base = worker ? undefined : new URL(assetUrl('atlas/'), location.href).href
  const w = boot()
  const id = ++seq
  return new Promise<T>((resolve, reject) => {
    pending.set(id, [resolve as (v: unknown) => void, reject])
    w.postMessage({ ...body, id, base })
  })
}
let ready: Promise<boolean> | undefined
function init() {
  if (!ready) {
    const job = ask<boolean>({ type: 'init' })
    ready = job
    job.catch(() => {
      if (ready === job) ready = undefined
    })
  }
  return ready
}

// Opening a map selection should reuse the worker reply, including large MODIS cell
// arrays. Keep only the last selection. A partial result must be retried next time.
let lastRecord: { key: string; year?: number; job: Promise<Entry | null> } | undefined
// Hand the first request to Atlas exactly once. Even a missing record or a
// partial reply may arrive before the app mounts. Neither is cached for retries.
let opening: typeof lastRecord
export function primeCase(key: string, year?: number) {
  opening = { key, year, job: record(key, year) }
  return opening.job
}
function openCase(key: string, year?: number) {
  const first = opening
  opening = undefined
  return first && first.key === key && first.year === year ? first.job : record(key, year)
}
function selectYear(year?: number) {
  if (lastRecord && /^\d+$/.test(lastRecord.key) && lastRecord.year !== year) lastRecord = undefined
}
function record(key: string, year?: number) {
  if (!/^\d+$/.test(key)) year = undefined
  if (lastRecord?.key === key && lastRecord.year === year) return lastRecord.job
  const job = ask<Entry | null>({ type: 'record', key, year })
  lastRecord = { key, year, job }
  const forget = () => {
    if (lastRecord?.job === job) lastRecord = undefined
  }
  job.then((row) => {
    if (!row || row.issues?.length || (row.collection === 'expanded' && !row.rings) ||
        (row.collection === 'world' && (!year || !row.chronicle || !row.signals || row.dateQA === undefined))) forget()
  }, forget)
  return job
}

let applyingFilter: Promise<unknown> | undefined
export const corpus = {
  init,
  load: (name: 'hourly' | 'effis' | 'spain' | 'world' | 'expanded', year?: number, sources?: string[]) => {
    if (name === 'world') selectYear(year)
    return ask<Totals>({ type: 'load', name, year, sources })
  },
  filter: (filter: CorpusFilter) => {
    const job = ask<{ hist: Hist; totals: Totals }>({ type: 'filter', filter })
    applyingFilter = job.catch(() => undefined)
    return job
  },
  view: (bbox: [number, number, number, number], zoom: number, layers: LayerId[], limit = 60) =>
    ask<ViewResult>({ type: 'view', bbox, zoom, layers, limit }),
  expand: (layer: LayerId, cluster: number) => ask<number | null>({ type: 'expand', layer, cluster }),
  leaves: (layer: LayerId, cluster: number) => ask<[number, number, number, number] | null>({ type: 'leaves', layer, cluster }),
  search: async (q: string, layers?: LayerId[]) => {
    if (layers) await applyingFilter
    return ask<ListRow[]>({ type: 'search', q, layers })
  },
  entry: (ref: number) => ask<Entry | null>({ type: 'entry', ref }),
  record,
  openCase,
  cell: (year: number, cell: number) => {
    selectYear(year)
    return ask<[number, number, number] | null>({ type: 'cell', year, cell })
  },
  extent: (layers: LayerId[]) => ask<[number, number, number, number] | null>({ type: 'extent', layers }),
  research: () => ask<Entry[]>({ type: 'related' }),
  on(f: (p: Progress) => void) {
    listeners.add(f)
    return () => {
      listeners.delete(f)
    }
  },
}
