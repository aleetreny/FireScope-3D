import { ATLAS_VERSION } from '../../contracts/atlasV2'

export const models = ['persistence', 'geometric', 'rothermel', 'trees', 'cnn', 'hybrid', 'ensemble'] as const
export type Model = typeof models[number]
export type Arm = 'persistence' | 'trees' | 'cnn'
type Status = 'whole' | 'insufficient' | 'below' | 'historical'
export interface Example {
  id: string
  year?: number
  name?: string
  date: string
  masks: [string, string, string]
  maps: Record<Model, number[]>
  regions: Record<Model, string>
}
export interface Study {
  episodes: number
  growthEpisodes: number
  withAdditions: number
  scores: Record<Model, {
    brier: number
    growth: number | null
    status: Status
    strata: { episodes: number; covered: number; coverage: number | null; addedKm2: number | null }[]
    covered: number
    additionCovered: number
    additionCoverage: number | null
    coverage: number
    addedKm2: number
  }>
  late: Record<Arm, number>
  contrast: number
  examples: Example[]
}
interface Delta { observed: number; lower: number; upper: number }
export interface Horizon {
  horizon: number
  trainingActivations: number
  calibrationActivations: number
  testActivations: number
  testPairs: number
  visible: number
  scores: Record<'persistence' | 'radial' | 'trees', { brier: number; growthBrier: number }>
  versusPersistence: Record<'radial' | 'trees', Delta>
  envelopes: { level: number; radiusM?: number; covered?: number; total?: number }[]
  delay: Delta & {
    activations: number
    timelyPersistence: number
    timelyTrees: number
    latePersistence: number
    lateTrees: number
  }
}
export interface Report {
  schema: typeof ATLAS_VERSION
  modis: Study
  gofer: Study
  growthSensitivity: {
    eligibleCalibration: number
    modis: Study['scores']
    gofer: Study['scores']
  }
  train: number
  calibration: number
  cems: Horizon[]
}

export function checked(r: Report) {
  if (r.schema !== ATLAS_VERSION || r.cems.length !== 2 || r.cems[0].testActivations !== 13
    || [r.modis, r.gofer].some(s => !s.examples.length || !s.episodes
      || models.some(m => !Number.isFinite(s.scores[m].brier) || s.scores[m].strata.length !== 2)
      || s.examples.some(e => e.masks.length !== 3 || e.masks.some(mask => mask.length !== 121)
        || models.some(m => e.maps[m].length !== 121 || e.regions[m].length !== 121)))) {
    throw new Error('Invalid lab edition')
  }
  return r
}
