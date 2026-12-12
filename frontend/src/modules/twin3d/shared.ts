import { useEffect, useState } from 'react'
import type { CaseToolsProps } from '../../contracts/atlasV2'
import type { Point } from '../../atlas/data'
import type { MapMouseEvent } from 'maplibre-gl'
import { loadGrid, terrainPath, type Grid } from './terrain'

export function useGrid(p: CaseToolsProps) {
  const path = terrainPath(p),
    box = p.context?.bbox,
    url = path && p.assetUrl(path)
  const [grid, set] = useState<Grid | null>()
  useEffect(() => {
    if (!url || !box) return
    const c = new AbortController()
    loadGrid(url, box, c.signal)
      .then((g) => {
        if (!c.signal.aborted) set(g)
      })
      .catch(() => {
        if (!c.signal.aborted) set(null)
      })
    return () => c.abort()
  }, [box, url])
  return url ? grid : null
}

export function usePick({ engine: { map } }: CaseToolsProps, active: boolean, pick: (point: Point) => void) {
  useEffect(() => {
    if (!active) return
    const canvas = map.getCanvas(),
      prev = canvas.style.cursor
    canvas.style.cursor = 'crosshair'
    const click = (event: MapMouseEvent) => pick(event.lngLat.wrap().toArray())
    map.on('click', click)
    return () => {
      map.off('click', click)
      canvas.style.cursor = prev
    }
  }, [active, map, pick])
}

export function download(name: string, body: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

type Cell = number | string | null | undefined
export function csv(rows: Cell[][]) {
  return (
    rows
      .map((row) =>
        row
          .map((v) => {
            if (typeof v === 'number') return String(v)
            const s = String(v ?? '').replace(/^([\s]*[=+@-])/, "'$1")
            return '"' + s.replace(/"/g, '""') + '"'
          })
          .join(','),
      )
      .join('\r\n') + '\r\n'
  )
}

// Retrospective scene layers can outlive the tool that switched them on.
export function useSceneClock(p: CaseToolsProps) {
  const { step, steps, clockMs, layers, setLayer } = p
  useEffect(() => {
    if (step === steps.length - 1 && step >= 0) return
    for (const key of ['after', 'dnbr', 'surface']) {
      if (key === 'surface' && Date.parse(p.analysis?.image?.date ?? '') <= clockMs) continue
      if (layers[key].on) setLayer(key, false)
    }
  }, [step, steps.length, clockMs, p.analysis, layers, setLayer])
}
