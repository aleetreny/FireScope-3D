import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'

// Package one portable runtime across all three inference workers and both static hosts.
// The uncompressed module on its own exceeds the Cloudflare Pages object limit.
const runtime = createRequire(import.meta.url).resolve('onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm')
const binary = readFileSync(runtime)
const digest = createHash('sha256').update(binary).digest('hex')
const compressed = join(dirname(runtime), '../../.cache/fireline/gzip9', digest, 'runtime.wasm.bin')
if (!existsSync(compressed)) {
  mkdirSync(dirname(compressed), { recursive: true })
  writeFileSync(compressed, gzipSync(binary, { level: 9 }))
}


// Relative base ('./'): the site works under any path, e.g. GitHub Pages /<repo>/. VITE_BASE overrides it.
export default defineConfig({
  base: process.env.VITE_BASE ?? './',
  resolve: { alias: [{ find: /^fireline-ort(?=\?url$)/, replacement: compressed }] },
  define: { __ORT_SHA256__: JSON.stringify(digest), __BUILD__: JSON.stringify(process.env.GITHUB_SHA || Date.now().toString(36)) },   // versions the service-worker cache
  plugins: [react()],
  // ORT's unused default URL would make Vite emit the uncompressed runtime
  // again. All workers supply wasmBinary and pin the matching module URL.
  worker: {
    plugins: () => [{
      name: 'skip-ort-default-url',
      enforce: 'pre',
      transform(code, id) {
        if (!id.includes('/onnxruntime-web/')) return
        return code.replaceAll('new URL("ort-wasm-simd-threaded.asyncify.wasm",',
          'new URL(/* @vite-ignore */ "ort-wasm-simd-threaded.asyncify.wasm",')
      },
    }],
  },
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      // two pages: the app and the methods-and-sources page
      input: { main: 'index.html', methods: 'methods.html' },
      output: {
        // the in-browser AI libraries stay in their own chunks, fetched only when a visitor turns them on
        // the map library and the corpus clustering load only with the atlas, never with the original replays
        manualChunks: (id) => (id.includes('node_modules/three') ? 'three'
          : /node_modules\/(@huggingface|onnxruntime)/.test(id) ? undefined
          : /node_modules\/(maplibre-gl|@maplibre|@mapbox|earcut|gl-matrix|pbf|kdbush|supercluster|potpack|quickselect|tinyqueue|murmurhash-js|bidi-js)/.test(id) ? 'maplibre'
          : id.includes('node_modules') ? 'vendor' : undefined),
      },
    },
  },
});
