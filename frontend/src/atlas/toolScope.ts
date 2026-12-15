import type { ToolId, Locale } from '../contracts/atlasV2'
import { translate } from '../i18n/field'

export const atlasTools = ['twoClocks', 'vision', 'lab'] as const
export type AtlasTool = (typeof atlasTools)[number]
export type RecordTool = Exclude<ToolId, 'vision' | 'lab'>

// All 480 EMS product identifiers have a corresponding entry in the edition.
// The archive also checks exact membership before displaying a product.
export function linkedArea(id: string) {
  if (id === 'ourense' || id === 'larouco-2025-08') return 'EMSR837-AOI01'
  const match = /^(EMSR\d+)_(AOI\d+)_DEL_/.exec(id)
  return match ? match[1] + '-' + match[2] : undefined
}

export function recordTools(id: string): RecordTool[] {
  const tools: RecordTool[] = ['dossier', 'analyst', 'twin3d', 'compare', 'proTools']
  if (linkedArea(id)) tools.splice(1, 0, 'twoClocks')
  return tools
}

export function atlasTool(q: URLSearchParams) {
  const tool = atlasTools.find(k => k === q.get('tool'))
  if (tool === 'twoClocks') {
    const linked = linkedArea(q.get('case') ?? '')
    if (linked && (!q.get('aoi') || q.get('aoi') === linked)) return
  }
  return tool
}

// Preserve explorer filters on the return trip. A global view has no selected
// fire, final outline, case clock or implicit comparison with a nearby event.
export function explorerQuery(input: URLSearchParams) {
  const q = new URLSearchParams()
  for (const key of ['lang','q','country','layers','sources','year','min','evidence','base','at','gy']) {
    if ((key === 'at' || key === 'gy') && (input.has('case') || input.has('pick'))) continue
    if (input.has(key)) q.set(key, input.get(key)!)
  }
  return q
}

export function atlasQuery(tool: AtlasTool, input: URLSearchParams) {
  const q = explorerQuery(input)
  q.set('tool',tool)
  if(tool==='lab') for (const k of ['dataset','example','model','horizon']) if(input.has(k)) q.set(k,input.get(k)!)
  if (tool === 'twoClocks') {
    for (const k of ['aoi','axis','cutoff']) if (input.has(k)) q.set(k,input.get(k)!)
  }
  return q
}

export function atlasTitles(locale: Locale) {
  const t = translate(locale)
  return {
    twoClocks: t('Comparar mapas de Copernicus','Compare Copernicus maps','Comparar mapas do Copernicus'),
    vision: t('Analizar mi vídeo','Analyse my video','Analisar o meu vídeo'),
    lab: t('Comparar modelos de predicción','Compare prediction models','Comparar modelos de previsão'),
  }
}
