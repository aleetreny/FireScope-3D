import packed from 'fireline-ort?url'
import moduleUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'

type RuntimeOptions = {
  wasmPaths?: string | { mjs?: string | URL }
  wasmBinary?: ArrayBufferLike | Uint8Array
}

// Only an active inference worker requests this file. Verify the bytes before
// handing them to ONNX. Do not depend on a server-specific Content-Encoding.
export async function prepareRuntime(options: RuntimeOptions) {
  const response = await fetch(new URL(packed, self.location.href))
  if (!response.ok || !response.body) throw Error('ONNX runtime HTTP ' + response.status)
  const raw = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw))
  if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== __ORT_SHA256__) {
    throw Error('ONNX runtime integrity check failed')
  }
  options.wasmPaths = { mjs: new URL(moduleUrl, self.location.href).href }
  options.wasmBinary = raw
}
