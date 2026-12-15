import software from '../../../reproducibility/software.json'
import pin from '../../../infra/data-base.json'
import type { Evidence } from './context'
import type { Entry } from '../atlas/data'

export const formats = ['APA', 'Harvard', 'BibTeX', 'RIS'] as const
export type Format = typeof formats[number]
export const edition = pin.base.split('/').at(-2)!
export const release = software.repository + '/releases/tag/v' + software.version
export const identifier = software.doi ? 'https://doi.org/' + software.doi : release
export {software}

export function reference(entry: Entry | undefined, facts: Evidence[], search: string, accessed: string) {
  const q = new URLSearchParams(search)
  const url = new URL(software.site)
  // Public scientific state only. In particular never copy query text, private
  // annotations, signed image URLs, uploaded paths, or a measurement identifier.
  const keys = 'lang case gy climate caseAt country layers sources year min evidence at pick incident step time clock render base tool aoi cutoff axis cv cva cvb cvx cvd cvk cvf reference t mode view'.split(' ')
  for (const key of keys) {
    const value = q.get(key)
    if (facts.some(f=>f.coordinates) && (key==='caseAt'||key==='at')) continue
    if (value && /^[\w.:,+-]+$/.test(value)) url.searchParams.set(key, value)
  }
  for (const fact of facts)
    for (const [k,v] of Object.entries(fact.params ?? {})) url.searchParams.set(k,v)
  const label = entry ? [entry.name,entry.collection,entry.id,entry.year].filter(Boolean).join(' · ')
    : q.get('incident') || q.get('tool') || ''
  const pinned=import.meta.env.VITE_DATA_BASE===pin.base
  const lines = [
    label, ...(entry ? [entry.source,entry.credit,entry.license,entry.url] : []),
    ...facts.flatMap(f => f.lines),
    ...(pinned?['Data ' + edition, 'SHA-256 (manifest) ' + pin.manifestSha256]:['Local or custom data · edition unverified']),
    url.href, 'Accessed ' + accessed,
  ].filter((x): x is string => !!x)
  return { label, lines:[...new Set(lines)], url:url.href, accessed,
    coordinates:facts.map(f=>f.coordinates).filter(Boolean).join(' · ') }
}

function tex(text:string) {
  const escapes: Record<string,string> = {'\\':'\\textbackslash{}','~':'\\textasciitilde{}','^':'\\textasciicircum{}'}
  return text.replace(/[\\~^{}%$&_#]/g, c=>escapes[c] || '\\'+c)
}

export function format(ref: ReturnType<typeof reference>, style: Format, include=false, detail=true) {
  const lines = !detail ? [] : include && ref.coordinates ? [...ref.lines,ref.coordinates] : ref.lines
  const note = lines.map(l=>l.replace(/[\r\n]+/g,' ')).join(' · ')
  const {title,version,date,doi,author} = software
  const year = date.slice(0,4)
  const publisher = doi ? 'Zenodo' : 'GitHub'
  const authorShort = author.split(',')[0] + ', A.'
  if (style === 'BibTeX') {
    const fields = {author,title:'{'+title+'}',year,version,publisher,...(doi?{doi}:{}),url:identifier,...(note?{note}:{})}
    return '@misc{TrenyOrtega'+year+'Fireline'+(detail?ref.label:'').replace(/[^a-zA-Z0-9]/g,'').slice(-28)+',\n'+
      Object.entries(fields).map(([k,v])=>'  '+k+' = {'+(k==='title'?v:tex(v))+'}').join(',\n')+'\n}'
  }
  if (style === 'RIS') return [
    'TY  - COMP','AU  - '+author,'TI  - '+title,'PY  - '+year,'ET  - '+version,'PB  - '+publisher,
    ...(doi?['DO  - '+doi]:[]),'UR  - '+identifier,'Y2  - '+ref.accessed.replace(/-/g,'/'),...(note?['N1  - '+note]:[]),'ER  - ',
  ].join('\r\n')+'\r\n'
  const main = style === 'APA'
    ? authorShort+' ('+year+'). '+title+' (Version '+version+') [Computer software]. '+publisher+'. '+identifier
    : authorShort+' ('+year+') '+title+'. Version '+version+' [Software]. '+publisher+'. Available at '+identifier+' (Accessed '+ref.accessed+').'
  return detail?main+'\n\n'+lines.join('\n'):main
}
