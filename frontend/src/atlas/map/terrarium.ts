// Interpolate the scalar height (in 1/256 m units) before packing it back to
// RGB. Rounding the channels independently can move a slope by 128 metres.
// Samples are pixel-centred. Allow the neighbouring samples from the full
// parent at child boundaries, clamping only at the outermost pixel centres.
export function resampleTerrarium(
  input: Uint8ClampedArray, size: number, scale: number, x: number, y: number, width = 512,
): Uint8ClampedArray | undefined {
  const stride = size / scale / width
  const coordinate = (tile: number, i: number) =>
    Math.min(size - 1, Math.max(0, (tile % scale) * (size / scale) + (i + 0.5) * stride - 0.5))
  const left = Math.floor(coordinate(x, 0)), right = Math.ceil(coordinate(x, width - 1))
  const top = Math.floor(coordinate(y, 0)), bottom = Math.ceil(coordinate(y, width - 1))
  const w = right - left + 1
  const samples = new Uint32Array(w * (bottom - top + 1))
  let n = 0
  for (let row = top; row <= bottom; row++) {
    let p = 4 * (row * size + left)
    for (let col = left; col <= right; col++, p += 4) {
      if (input[p + 3] !== 255) return // never turn no-data into a deep pit
      samples[n++] = (input[p] << 16) | (input[p + 1] << 8) | input[p + 2]
    }
  }
  const x0 = new Uint16Array(width), x1 = new Uint16Array(width), fx = new Float64Array(width)
  for (let i = 0; i < width; i++) {
    const u = coordinate(x, i) - left
    x0[i] = Math.floor(u)
    x1[i] = Math.ceil(u)
    fx[i] = u - x0[i]
  }
  const output = new Uint8ClampedArray(width * width * 4)
  let p = 0
  for (let j = 0; j < width; j++) {
    const v = coordinate(y, j) - top
    const row0 = Math.floor(v) * w, row1 = Math.ceil(v) * w, fy = v - Math.floor(v)
    for (let i = 0; i < width; i++) {
      const a = samples[row0 + x0[i]], b = samples[row1 + x0[i]]
      const upper = a + (samples[row0 + x1[i]] - a) * fx[i]
      const lower = b + (samples[row1 + x1[i]] - b) * fx[i]
      const h = Math.round(upper + (lower - upper) * fy)
      output[p++] = h >> 16
      output[p++] = (h >> 8) & 255
      output[p++] = h & 255
      output[p++] = 255
    }
  }
  return output
}

export function terrainWindow(bitmap: ImageBitmap, scale: number, x: number, y: number) {
  const size = bitmap.width
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')!
  context.drawImage(bitmap, 0, 0)
  const result = resampleTerrarium(context.getImageData(0, 0, size, size).data, size, scale, x, y)
  if (!result) return
  const image = context.createImageData(512, 512)
  image.data.set(result)
  return createImageBitmap(image, { colorSpaceConversion: 'none' })
}
