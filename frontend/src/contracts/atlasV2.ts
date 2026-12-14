// Stable wire names shared with pipeline/contracts_v2.py. Times are ISO 8601 UTC.
// Never infer a delivery from a capture, a source identity from overlap, or zero from missing data.
import type { Analysis, Box, Context, EffisProfile, Entry, Spectral, Step } from '../atlas/data'
import type { Engine, Hotspot } from '../atlas/map/engine'

export const ATLAS_VERSION = 'fireline/2' as const
export const SECTIONS = [
  'identity', 'timeline', 'geometry', 'terrain', 'weather', 'vegetation', 'behaviour',
  'thermal', 'impact', 'exposure', 'response', 'recovery', 'documents', 'quality',
] as const
export type SectionId = typeof SECTIONS[number]
export type Availability = 'available' | 'partial' | 'unavailable' | 'not_applicable'
export type Locale = 'es' | 'en' | 'pt'
export interface SourceRef {
  id: string
  title: string
  url: string
  version?: string
  license?: string
  sha256?: string
  acquiredAt?: string
  availableAt?: string
}
export interface Fact {
  key: string
  value: number | string | boolean | null
  source: string
  unit?: string
  kind: 'reported' | 'derived' | 'estimated' | 'simulated'
  time?: string
  uncertainty?: string
}
export interface Section {
  status: Availability
  facts: Fact[]
  reason?: string
}
export interface EntityLink {
  id: string
  source: string
  relation: 'same_id' | 'candidate' | 'part' | 'conflict'
  iou?: number
  basis: string
}
export interface Dossier {
  schema: typeof ATLAS_VERSION
  id: string
  sections: Record<SectionId, Section>
  sources: SourceRef[]
  links: EntityLink[]
}
// Indexed by 3 * previous + current. 0 = unassessed, 1 = outside, 2 = mapped burn.
export const CHANGE_CLASSES = [
  'outside_both', 'new_support_clear', 'new_support_burn', 'lost_support_clear',
  'still_clear', 'clear_to_burn', 'lost_support_burn', 'burn_to_clear', 'still_burn',
] as const
export type Clock = 'capture' | 'delivery'
export interface Delivery {
  aoi: string
  product: string
  previous: string | null
  acquiredStart: string
  acquiredEnd: string
  delivered: string
  source: string
  changes: Record<typeof CHANGE_CLASSES[number], number> | null
  raster?: string
}
export interface Analog {
  id: string
  distance: number
  features: Record<string, number | null>
  hours: number | null
  sources: string[]
}
export interface ForecastScore {
  model: string
  horizonHours: number
  split: 'train' | 'calibration' | 'test' | 'prospective'
  episodes: number
  domain: 'common' | 'growth'
  brier: number | null
  coverage: number | null
  nominal: number | null
  issuedAt?: string
  sha256?: string
}
export interface Flight {
  id: string
  incident: string
  source: string
  camera: string
  split: 'train' | 'calibration' | 'test' | 'unlabelled'
  frames: number
  iou: number | null
}
export interface Answer {
  text: string
  formula: string
  sources: SourceRef[]
  uncertainty: string
  points: { time: string; value: number | null }[]
  href: string
  unit?: string
}
export type AssetFormat = 'pmtiles' | 'geoparquet' | 'cog' | 'json' | 'binary' | 'media' | 'wasm'
export interface Asset {
  path: string
  url: string
  format: AssetFormat
  bytes: number
  sha256: string
  range: boolean
  release?: string
}
export interface AssetManifest {
  schema: typeof ATLAS_VERSION
  assets: Asset[]
}
export type ToolId = 'dossier' | 'twoClocks' | 'compare' | 'lab' | 'vision' | 'analyst' | 'twin3d' | 'proTools'
// Each frontend/src/modules/<tool>/index.tsx default-exports a component with these props.
// The case owns the map. Tool effects must clean up their own listeners and overlay IDs.
// Asset paths are relative to dist (e.g. atlas/lab/benchmark.json). No leading slash.
export interface CaseToolsProps {
  entry: Entry
  steps: Step[]
  step: number // zero based, -1 for no current step
  clockMs: number // UTC milliseconds
  /** Capture indexes in active clock order, limited to the current cutoff. */
  knownSteps?: number[]
  clockBasis?: 'capture' | 'delivery'
  readOutline?: (index: number) => import('../atlas/data').Point[][]
  thermalPixels?: Hotspot[]
  reference?:{on:boolean;opacity:number}
  reliefLayers?:Record<string,{on:boolean;opacity:number}>
  setReliefLayers?:(next:Record<string,{on:boolean;opacity:number}>)=>void
  pause?: () => void
  exaggeration?:number
  restoreView?:(view:import('../modules/proTools/project').View)=>boolean
  comparingDates?:boolean
  dateView?:()=>Record<string,string>|undefined
  frame: Box
  engine: Engine
  hotspots: Hotspot[]
  context?: Context
  analysis?: Analysis
  profile?: EffisProfile
  spectral?: Spectral
  dossier?: Dossier
  dossierState?: EvidenceStatus
  locale: Locale
  setLocale: (next: Locale) => void
  /** Currently decoded drapes, owned and revoked by the host case. */
  images?: Partial<Record<'surface'|'after'|'land'|'dnbr',string>>
  layers: Record<string, { on: boolean; opacity: number }>
  setLayer: (key: string, on: boolean, opacity?: number) => void
  seek: (step: number) => void
  go: (query: Record<string, string | undefined>, replace?: boolean) => void
  assetUrl: (path: string) => string
  close: () => void
}

// Runtime evidence is separate from the archived availability of a dossier section.
// In particular, a failed transfer cannot change a source fact to zero or absent.
export type RecordMode = 'unlocated' | 'point' | 'perimeter' | 'sequence'
export type SequenceKind = 'day' | 'hour' | 'map' | 'video'
export type EvidenceStatus = 'unknown' | 'not_applicable' | 'absent' | 'zero' | 'pending' | 'partial' | 'error' | 'available'
export type Resource = 'outline' | 'days' | 'signals' | 'quality' | 'profile' | 'scene' | 'context' | 'analysis' | 'spectral' | 'land' | 'terrain' | 'imagery' | 'thermal' | 'lab'
export interface RecordEvidence {
  // Number of distinct uniquely dated cells' days, not the event duration.
  burnDays?: number
  videoFrames?: boolean
  issues?: Resource[]
}

export type EvidenceOrigin = 'unknown' | 'not_applicable' | 'absent' | 'zero' | 'available'
export type Transfer = 'idle' | 'pending' | 'partial' | 'error' | 'available'
export interface EvidenceDecision {
  origin: EvidenceOrigin
  transfer: Transfer
  status: EvidenceStatus
  visible: boolean
}

/** Runtime only. Transient retrieval and viewport state never rewrite archival facts. */
export function evidence(origin: EvidenceOrigin, transfer: Transfer, visible = false): EvidenceDecision {
  const status = origin === 'absent' || origin === 'not_applicable' || transfer === 'idle' ? origin
    : transfer === 'available' ? (origin === 'zero' ? 'zero' : 'available') : transfer
  return {origin, transfer, status, visible:visible && (status==='available'||status==='partial'||status==='zero')}
}
