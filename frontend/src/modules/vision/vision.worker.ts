/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web/webgpu'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import mjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import { motion, stabilize } from './stabilize'

ort.env.wasm.wasmPaths = { wasm: new URL(wasm, self.location.href).href, mjs: new URL(mjs, self.location.href).href }
ort.env.wasm.numThreads = 1
ort.env.logLevel = 'error'
let model: ort.InferenceSession | undefined
let generation = 0
let last: { at: number; gray: Uint8Array; prob: Float32Array } | undefined
self.onmessage = async ({
  data,
}: MessageEvent<{
  reset?: boolean
  url: string
  pixels: Uint8ClampedArray
  width: number
  height: number
  at: number
  smooth: boolean
  burn: boolean
}>) => {
  if (data.reset) {
    generation++
    last = undefined
    return
  }
  const request = generation
  const { url, pixels, width: w, height: h, at, smooth, burn } = data
  try {
    model ??= await ort.InferenceSession.create(url, { executionProviders: ['wasm'] })
    const start = performance.now(),
      n = w * h
    const rgb = new Float32Array(n * 3),
      gray = new Uint8Array(n / 16)
    const mean = burn ? [0.485, 0.456, 0.406] : [0, 0, 0],
      sd = burn ? [0.229, 0.224, 0.225] : [1, 1, 1]
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) rgb[c * n + i] = (pixels[4 * i + c] / 255 - mean[c]) / sd[c]
      if (i % 4 === 0 && Math.floor(i / w) % 4 === 0) gray[(Math.floor(i / w) / 4) * (w / 4) + (i % w) / 4] = pixels[4 * i + 1]
    }
    const out = await model.run({ image: new ort.Tensor('float32', rgb, [1, 3, h, w]) })
    const prob = out[burn ? 'burned' : 'smoke'].data as Float32Array
    if (prob.length !== n) throw Error('shape')
    const shift = smooth && last && at > last.at && at - last.at < 0.55 ? motion(last.gray, gray, w / 4, h / 4) : null
    if (shift && last) stabilize(prob, last.prob, w, h, shift.dx * 4, shift.dy * 4)
    if (request === generation) last = { at, gray, prob: prob.slice() }
    postMessage({ prob, ms: performance.now() - start, aligned: !!shift }, [prob.buffer])
  } catch {
    postMessage({ error: true })
  }
}
