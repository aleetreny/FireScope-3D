import { useEffect, useState } from 'react'
import type { Engine } from './engine'
import type { Data } from '../caseData'
import { anchor } from './geo'

// A valid polygon can be smaller than a single screen pixel even at z19.
// Keep the actual polygon in the case source. The locator is only a symbol,
// never an invented footprint or an enlargement of the geometry exported.
export function useFootprintLocator(engine: Engine, data: Data | undefined, enabled: boolean) {
  const [shown, setShown] = useState<Data>()
  useEffect(() => {
    if (!enabled || !data || data.steps.length !== 1 || !data.steps[0].rings.length) return
    const { map } = engine
    const [w, s, e, n] = data.frame
    let active = false
    const update = () => {
      const corners = [
        [w, s],
        [w, n],
        [e, n],
        [e, s],
      ].map(([lon, lat]) => map.project([lon, lat]))
      const xs = corners.map((p) => p.x),
        ys = corners.map((p) => p.y)
      const diameter = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
      if (active === diameter < 8) return
      active = !active
      const point = active ? anchor(data.steps[0].rings, [data.entry.lon, data.entry.lat]) : undefined
      engine.select(null, point)
      setShown(point ? data : undefined)
    }
    update()
    map.on('move', update)
    map.on('resize', update)
    return () => {
      map.off('move', update)
      map.off('resize', update)
      if (active) engine.select(null)
    }
  }, [engine, data, enabled])
  return !!data && enabled && shown === data
}
