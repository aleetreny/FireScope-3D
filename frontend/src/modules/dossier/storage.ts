import { deadline, dataUrl, json, unzip } from '../../atlas/data'
import { ATLAS_VERSION, SECTIONS, type Dossier, type Fact } from '../../contracts/atlasV2'

type Directory = Record<string,[number,number,string]>
const folders = new Map<string,Promise<Directory>>()
const hex = async (data:ArrayBuffer) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('')
export async function loadDossier(id:string,year:number|undefined,signal:AbortSignal) {
  const numeric=/^\d+$/.test(id)
  const group=numeric?String(year):'records'
  if(numeric && !/^20\d\d$/.test(group)) throw new Error('GlobFire requires a year')
  const key=numeric?String(Math.floor(Number(id)/256)):(await hex(new TextEncoder().encode(id).buffer)).slice(0,3)
  const path='v2/dossier/'+group
  if(!folders.has(path)){
    if(folders.size>=5) folders.delete(folders.keys().next().value!)
    const promise=json<Directory>(path+'.json.gz')
    folders.set(path,promise)
    promise.catch(()=>{if(folders.get(path)===promise) folders.delete(path)})
  }
  const index=await folders.get(path)!
  const item=index[key]
  if(!item) throw new Error('No entry for this case')
  const [start,size,sha]=item
  const end=start+size-1
  const res=await fetch(dataUrl(path+'.bin'),{headers:{Range:'bytes='+start+'-'+end},signal:deadline(signal)})
  if(res.status!==206 || !res.headers.get('content-range')?.startsWith('bytes '+start+'-'+end+'/')){
    await res.body?.cancel()
    throw new Error('Expected a partial response')
  }
  const bytes=await res.arrayBuffer()
  if(bytes.byteLength!==size || await hex(bytes)!==sha) throw new Error('Damaged case data')
  const row=JSON.parse(new TextDecoder().decode(await unzip(bytes)))[id] as Dossier
  if(row?.schema!==ATLAS_VERSION || (row.id!==id && row.id!==id.replace(/^es-effis-/, 'effis-')) ||
    !SECTIONS.every(k=>Array.isArray(row.sections[k]?.facts))) throw new Error('Unexpected dossier')
  return classifyArchiveDates(row)
}

// The original edition and GIS stay immutable. Preserve the rejected values
// with their source in Quality, outside the chronology used for analysis.
function classifyArchiveDates(row: Dossier): Dossier {
  if (!/^(au-v4-|ca-NFDB_poly_|nifc-)/.test(row.id)) return row
  const sections = { ...row.sections }
  const excluded: Fact[] = []
  for (const id of ['timeline','identity'] as const) {
    const original = sections[id]
    const facts = original.facts.filter(f => {
      const sentinel = ((f.source === 'au' || f.source === 'ca') && f.value === '1899-12-30' && (f.key === 'start' || f.key === 'end')) ||
        (f.source === 'au' && f.key === 'registerYear' && f.value === 1899 && row.sections.timeline.facts.some(v => v.key === 'start' && v.value === '1899-12-30'))
      const future = row.id === 'nifc-ca53b756-8f29-48f3-9ec9-ebf51c4b7bcc' && f.key === 'end' && f.value === '2027-01-01T07:59:00Z'
      if (!sentinel && !future) return true
      excluded.push({...f, key:'excluded_' + f.key, uncertainty:future
        ? 'Unconfirmed end after the archive snapshot of 12 December 2026.'
        : 'Placeholder date in the archive. No date was inferred from the name.'})
      return false
    })
    if (facts.length !== original.facts.length) sections[id] = {
      facts, status:facts.length ? 'partial' : 'unavailable', reason:'Excluded source values are listed under Data quality.',
    }
  }
  if (!excluded.length) return row
  sections.quality = {...sections.quality, status:'partial', facts:[...sections.quality.facts, ...excluded]}
  return {...row, sections}
}

// Enrich the frozen register record with the measured replay and archive checks.
// Never overwrite a source field, or silently change which reference a fact cites.
export function enrich(row:Dossier, live:Dossier):Dossier {
  const sections={...row.sections}
  const sources=[...row.sources]
  const sourceKeys=new Map(live.sources.map(s=>{
    const prior=sources.find(v=>v.url===s.url && v.title===s.title)
    if(prior) return [s.id,prior.id]
    const id='case_'+s.id
    sources.push({...s,id})
    return [s.id,id]
  }))
  for(const id of SECTIONS) {
    const original=row.sections[id]
    const add=live.sections[id].facts.filter(f=>{
      if(!original.facts.length) return true
      if(['identity','vegetation'].includes(id)) return false
      if(['thermal','exposure'].includes(id) && original.facts.some(g=>g.value!=null)) return false
      if(['geometry','documents','timeline'].includes(id) && f.source==='record') return false
      return !original.facts.some(g=>g.key===f.key || (g.value===f.value && g.unit===f.unit && g.source===f.source))
    }).map(f=>({...f,source:sourceKeys.get(f.source)??f.source}))
    if(add.length) sections[id]={
      status:original.status==='available'?'available':'partial',
      facts:[...original.facts,...add],
      reason:original.facts.length?original.reason:live.sections[id].reason,
    }
  }
  const links=[...row.links,...live.links.filter(l=>!row.links.some(p=>p.id===l.id))]
  return {...row,sections,sources,links}
}
