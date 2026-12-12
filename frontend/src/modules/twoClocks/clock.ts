import type { Clock, Delivery } from '../../contracts/atlasV2'
import type { Box } from '../../atlas/data'

export interface Product extends Delivery {
  analysed: number
  burned: number
  sensors: string[]
  box: Box
  raster: string
  regridded: boolean
  gridSHA256: string
}
export interface Area {
  id: string
  name: string
  lon: number
  lat: number
  products: Product[]
}
export function stamp(product: Product, mode: Clock) {
  const value = mode === 'delivery' ? product.delivered : product.acquiredEnd
  // Date.parse truncates subseconds past millisecond precision. Round the
  // eligibility threshold up, never down, for these UTC instants.
  const tail = value.split('.')[1]?.replace('Z', '').slice(3)
  return Date.parse(value) + (tail && /[1-9]/.test(tail) ? 1 : 0)
}
export function timeline(area: Area, mode: Clock, at: number) {
  const ordered = [...area.products].sort((a, b) => stamp(a, mode) - stamp(b, mode))
  const seen = ordered.filter((p) => stamp(p, mode) <= at)
  const current = seen[seen.length - 1] as Product | undefined
  const prior = seen.find((p) => p.product === current?.previous)
  return { current, prior, seen, next: ordered[seen.length], back: seen[seen.length - 2] }
}
export const colors = ['#625e58', '#61cdd1', '#ffb624', '#886cbb', '#a6b4a3', '#fb421e', '#a1327c', '#3467ca', '#863722']
export function paint(pixels: Uint8ClampedArray, delta: boolean, focus: number | null) {
  const rgb = colors.map((c) => parseInt(c.slice(1), 16))
  for (let i = 0; i < pixels.length; i += 4) {
    const value = Math.round(pixels[i] / 30)
    const code = delta ? value : value % 3
    const color = rgb[code]
    pixels[i] = color >> 16
    pixels[i + 1] = (color >> 8) & 255
    pixels[i + 2] = color & 255
    pixels[i + 3] = focus != null ? (focus === code ? 245 : 0) : [0, 100, 245, 140, 60, 255, 245, 245, 195][code]
  }
}
