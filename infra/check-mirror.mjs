// Compare the ONNX runtime as consumed by the browser, after HTTP decoding.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { gunzipSync } from 'node:zlib'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import worker from './wasm-worker.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const path = resolve(root, process.argv[2] || 'data/cache/cloudflare-pages')
const origin = process.argv[3]
const hash = data => createHash('sha256').update(data).digest('hex')
const routes = resolve(path, '_routes.json')
const files = existsSync(routes) ? JSON.parse(readFileSync(routes)).include : []
// Current builds use one static gzip asset, without a Pages function or routes file.
const assets = readdirSync(resolve(path, 'assets')).filter(name => /^runtime\.wasm-[\w-]+\.bin$/.test(name))
if (assets.length || !files.length) {
  assert.equal(assets.length, 1, 'Expected a single packed ONNX runtime')
  const name = 'assets/' + assets[0]
  const binary = createRequire(resolve(root, 'frontend/package.json'))
    .resolve('onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm')
  const expected = hash(readFileSync(binary))
  const packed = readFileSync(resolve(path, name))
  assert.equal(hash(packed), hash(readFileSync(resolve(root, 'frontend/dist', name))))
  assert.equal(hash(gunzipSync(packed)), expected)
  if (origin) {
    const res = await fetch(new URL(name, origin))
    assert.equal(res.status, 200)
    assert.equal(hash(new Uint8Array(await res.arrayBuffer())), hash(packed))
  }
  console.log('Verified static runtime', name, expected)
}
for (const name of files) {
  const expected = hash(readFileSync(root + 'frontend/dist' + name))
  const url = new URL(name, origin || 'https://mirror.invalid')
  const env = { ASSETS: { fetch: async address => {
    assert.equal(address, url.href + '.bin')
    return new Response(readFileSync(path + name + '.bin'))
  } } }
  for (const encoding of ['identity', 'gzip']) {
    const req = new Request(url, { headers: { 'Accept-Encoding': encoding } })
    const res = await worker.fetch(req, env)
    assert.equal(res.headers.get('Content-Type'), 'application/wasm')
    const raw = Buffer.from(await res.arrayBuffer())
    assert.equal(hash(res.headers.get('Content-Encoding') === 'gzip' ? gunzipSync(raw) : raw), expected)
  }
  if (origin) {
    const res = await fetch(url)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('Content-Type'), 'application/wasm')
    assert.equal(hash(new Uint8Array(await res.arrayBuffer())), expected)
  }
  console.log('Verified', url.href, expected)
}
