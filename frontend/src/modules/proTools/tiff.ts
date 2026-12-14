import type { Grid } from '../twin3d/terrain'

// Single-strip, signed 16-bit or floating 32-bit, north-up. RasterPixelIsPoint specifies a tie at
// the NW sample, not the outer edge half a grid spacing away.
export function terrainTiff({ box: [w, s, e, n], width, height, values, source, zoom }: Grid) {
  const bytes = new ArrayBuffer(512 + values.byteLength)
  const v = new DataView(bytes)
  const short = (i: number, x: number) => v.setUint16(i, x, true)
  const long = (i: number, x: number) => v.setUint32(i, x, true)
  const doubles = (i: number, arr: number[]) => arr.forEach((x, j) => v.setFloat64(i + 8 * j, x, true))
  short(0, 0x4949)
  short(2, 42)
  long(4, 8)
  const floating = values instanceof Float32Array
  const provider = (source ?? 'AWS Terrain Tiles') + (zoom != null ? ' z'+zoom : '')
  const description = new TextEncoder().encode('Elevation (metres) | ' + provider + ' | Fireline Atlas\0')
  const tags = [
    [256, 4, 1, width],
    [257, 4, 1, height],
    [258, 3, 1, floating ? 32 : 16],
    [259, 3, 1, 1],
    [262, 3, 1, 1],
    [270, 2, description.length, 384],
    [273, 4, 1, 512],
    [277, 3, 1, 1],
    [278, 4, 1, height],
    [279, 4, 1, values.byteLength],
    [284, 3, 1, 1],
    [339, 3, 1, floating ? 3 : 2],
    [33550, 12, 3, 224],
    [33922, 12, 6, 248],
    [34735, 3, 20, 296],
  ]
  short(8, tags.length)
  tags.forEach(([tag, type, count, value], j) => {
    const i = 10 + 12 * j
    short(i, tag)
    short(i + 2, type)
    long(i + 4, count)
    long(i + 8, value)
  })
  doubles(224, [(e - w) / (width - 1), (n - s) / (height - 1), 0])
  doubles(248, [0, 0, 0, w, n, 0])
  ;[1, 1, 0, 4, 1024, 0, 1, 2, 1025, 0, 1, 2, 2048, 0, 1, 4326, 2054, 0, 1, 9102].forEach((x, i) => short(296 + 2 * i, x))
  new Uint8Array(bytes, 384).set(description)
  values.forEach((z, i) => floating ? v.setFloat32(512 + i * 4, z, true) : v.setInt16(512 + i * 2, z, true))
  return bytes
}
