import type { RecordFeature } from './records'

// A north-up schematic of the selected outline. Use the case coordinates,
// not a screenshot of third-party tiles or the user's private overlays.
export async function sketch(features: RecordFeature[]) {
  const outline = features.find((f) => f.properties.kind === 'outline')?.geometry
  if (outline?.type !== 'MultiPolygon' || typeof OffscreenCanvas === 'undefined') return
  let w = Infinity,
    e = -Infinity,
    n = -Infinity,
    s = Infinity
  for (const polygon of outline.coordinates)
    for (const [x, y] of polygon[0]) {
      w = Math.min(x, w)
      s = Math.min(y, s)
      e = Math.max(x, e)
      n = Math.max(y, n)
    }
  if (!(e > w && n > s)) return
  const aspect = Math.cos(((n + s) * Math.PI) / 360)
  const width = 1000,
    height = 340
  const scale = Math.min((width - 24) / ((e - w) * aspect), (height - 24) / (n - s))
  const canvas = new OffscreenCanvas(width, height)
  const g = canvas.getContext('2d')
  if (!g) return
  g.fillStyle = '#f7f5f1'
  g.fillRect(0, 0, width, height)
  g.fillStyle = '#d56b42'
  g.strokeStyle = '#993817'
  for (const polygon of outline.coordinates) {
    g.beginPath()
    for (const ring of polygon) {
      ring.forEach(([lon, lat], i) => {
        const x = width / 2 + (lon - (e + w) / 2) * aspect * scale
        const y = height / 2 - (lat - (n + s) / 2) * scale
        if (!i) g.moveTo(x, y)
        else g.lineTo(x, y)
      })
      g.closePath()
    }
    g.fill('evenodd')
    g.stroke()
  }
  return {
    bytes: await (await canvas.convertToBlob()).arrayBuffer(),
    bounds: [w, s, e, n].map((x) => x.toFixed(4)).join(', '),
  }
}
