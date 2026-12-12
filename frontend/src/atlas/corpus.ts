// Main-thread client of the corpus worker: one shared worker, promise-based requests,
// and a tiny event bus for loading progress.
import { assetUrl } from '../lib/edition'
import type { Collection, Entry } from './data'

export type LayerId = 'replay' | 'scar' | 'event' | 'expanded'
export interface CorpusFilter {
  year: number | null
  minHa: number
  country: string
  /** Optional subset of expanded sub-sources (empty/omitted = all 9 sources). */
  expandedSources?: string[]
}
/** [lon, lat, count, ha, clusterId (-1 for a record), ref (-1 for a cluster), name, date] */
export type Packed = [number, number, number, number, number, number, string, string?]
export interface ListRow {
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
  | { type: 'init'; id: number; base: string }
  | { type: 'load'; id: number; name: 'research' | 'effis' | 'spain' | 'world' | 'expanded'; year?: number; sources?: string[] }
  | { type: 'filter'; id: number; filter: CorpusFilter }
  | { type: 'view'; id: number; bbox: [number, number, number, number]; zoom: number; layers: LayerId[]; limit: number }
  | { type: 'expand'; id: number; layer: LayerId; cluster: number }
  | { type: 'leaves'; id: number; layer: LayerId; cluster: number }
  | { type: 'search'; id: number; q: string }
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
    for (const [, [, reject]] of pending) reject(new Error(e.message || 'The corpus worker stopped.'))
    pending.clear()
  }
  return worker
}
function ask<T>(body: Body<Request>): Promise<T> {
  const w = boot()
  const id = ++seq
  return new Promise<T>((resolve, reject) => {
    pending.set(id, [resolve as (v: unknown) => void, reject])
    w.postMessage({ ...body, id })
  })
}
let ready: Promise<boolean> | undefined
export const corpus = {
  init: () => (ready ??= ask<boolean>({ type: 'init', base: new URL(assetUrl('atlas/'), location.href).href })),
  load: (name: 'effis' | 'spain' | 'world' | 'expanded', year?: number, sources?: string[]) =>
    ask<Totals>({ type: 'load', name, year, sources }),
  filter: (filter: CorpusFilter) => ask<{ hist: Hist; totals: Totals }>({ type: 'filter', filter }),
  view: (bbox: [number, number, number, number], zoom: number, layers: LayerId[], limit = 60) =>
    ask<ViewResult>({ type: 'view', bbox, zoom, layers, limit }),
  expand: (layer: LayerId, cluster: number) => ask<number | null>({ type: 'expand', layer, cluster }),
  leaves: (layer: LayerId, cluster: number) => ask<[number, number, number, number] | null>({ type: 'leaves', layer, cluster }),
  search: (q: string) => ask<ListRow[]>({ type: 'search', q }),
  entry: (ref: number) => ask<Entry | null>({ type: 'entry', ref }),
  record: (key: string, year?: number) => ask<Entry | null>({ type: 'record', key, year }),
  cell: (year: number, cell: number) => ask<[number, number, number] | null>({ type: 'cell', year, cell }),
  extent: (layers: LayerId[]) => ask<[number, number, number, number] | null>({ type: 'extent', layers }),
  research: () => ask<Entry[]>({ type: 'related' }),
  on(f: (p: Progress) => void) {
    listeners.add(f)
    return () => {
      listeners.delete(f)
    }
  },
}
