import { unpackRuntime } from '../lib/packedRuntime'
import packed from 'fireline-ort?url'
import moduleUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'

type RuntimeOptions = {
  wasmPaths?: string | { mjs?: string | URL }
  wasmBinary?: ArrayBufferLike | Uint8Array
}

// Only an active inference worker requests this file. Verify the bytes before
// handing them to ONNX. Do not depend on a server-specific Content-Encoding.
export async function prepareRuntime(options: RuntimeOptions) {
  const raw = await unpackRuntime(packed, __ORT_SHA256__)
  options.wasmPaths = { mjs: new URL(moduleUrl, self.location.href).href }
  options.wasmBinary = raw
}
