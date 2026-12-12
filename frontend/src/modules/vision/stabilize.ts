// Coarse block matching on nine independent patches. dx,dy map previous pixels to current.
export function motion(prev: Uint8Array, now: Uint8Array, w: number, h: number) {
  const matches: number[][] = []
  for (const cy of [0.24, 0.5, 0.76])
    for (const cx of [0.2, 0.5, 0.8]) {
      const c = Math.round(cy * h) * w + Math.round(cx * w)
      let best = Infinity,
        dx = 0,
        dy = 0,
        texture = 0
      for (let y = -5; y <= 5; y++)
        for (let x = -5; x <= 5; x++) {
          const i = c + y * w + x
          texture += Math.abs(prev[i] - prev[i + 1]) + Math.abs(prev[i] - prev[i + w])
        }
      if (texture < 480) continue
      for (let v = -6; v <= 6; v++)
        for (let u = -6; u <= 6; u++) {
          let cost = 0
          for (let y = -5; y <= 5; y++)
            for (let x = -5; x <= 5; x++) {
              const i = c + y * w + x
              cost += Math.abs(prev[i] - now[i + v * w + u])
            }
          if (cost < best) {
            best = cost
            dx = u
            dy = v
          }
        }
      if (best < 121 * 13) matches.push([dx, dy])
    }
  if (matches.length < 4) return null
  const median = (k: number) => matches.map((p) => p[k]).sort((a, b) => a - b)[Math.floor(matches.length / 2)]
  const dx = median(0),
    dy = median(1)
  if (matches.filter(([x, y]) => Math.abs(x - dx) <= 1 && Math.abs(y - dy) <= 1).length < Math.max(4, matches.length * 0.65)) return null
  return { dx, dy }
}

export function stabilize(current: Float32Array, previous: Float32Array, w: number, h: number, dx: number, dy: number) {
  for (let y = Math.max(0, dy); y < Math.min(h, h + dy); y++)
    for (let x = Math.max(0, dx); x < Math.min(w, w + dx); x++) {
      const i = y * w + x
      current[i] = 0.65 * current[i] + 0.35 * previous[i - dy * w - dx]
    }
}
