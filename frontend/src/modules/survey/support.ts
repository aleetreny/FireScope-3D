import type {CaseToolsProps} from '../../contracts/atlasV2'
import type {Step} from '../../atlas/data'

// The last acquisition can be delivered before earlier captures.
export function completeSequence(p:Clock){
  return p.step>=0 && (p.knownSteps?.length ?? p.step+1)===p.steps.length
}
type Clock = Pick<CaseToolsProps,'steps'|'clockMs'|'step'|'knownSteps'>
export function known(p:Clock) {
  if(p.step<0)return []
  if(p.knownSteps)return p.knownSteps
  return p.steps.flatMap((s,i)=>i<=p.step && (p.steps.length===1 || Date.parse(s.time)<=p.clockMs)?[i]:[])
}

export function frameAt(p:CaseToolsProps, index:number): Step|undefined {
  const s=p.steps[index]
  if(!s || !known(p).includes(index))return
  if(s.rings.length || !p.readOutline)return s
  return {...s,rings:p.readOutline(index)}
}
