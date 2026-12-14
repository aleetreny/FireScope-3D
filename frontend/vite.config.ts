import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'

// Ship the two large runtimes compressed. Their workers verify the original
// bytes on demand, independently of HTTP transfer encoding.
function packRuntime(id: string, name: string) {
  const file = createRequire(import.meta.url).resolve(id)
  const binary = readFileSync(file)
  const digest = createHash('sha256').update(binary).digest('hex')
  const path = join(dirname(file), '../../.cache/fireline/gzip9', digest, name)
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, gzipSync(binary, { level: 9 }))
  }
  return { path, digest }
}
const ort = packRuntime('onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm', 'runtime.wasm.bin')
const sql = packRuntime('sql.js/dist/sql-wasm-browser.wasm', 'sql-wasm.bin')

// Relative base ('./'): the site works under any path, e.g. GitHub Pages /<repo>/. VITE_BASE overrides it.
export default defineConfig({
  base: process.env.VITE_BASE ?? './',
  resolve: { alias: [{ find: /^fireline-ort(?=\?url$)/, replacement: ort.path }, { find: /^fireline-sql(?=\?url$)/, replacement: sql.path }] },
  define: { __ORT_SHA256__: JSON.stringify(ort.digest), __SQL_SHA256__: JSON.stringify(sql.digest), __BUILD__: JSON.stringify(process.env.GITHUB_SHA || Date.now().toString(36)) },   // versions the service-worker cache
  // Module-capable browsers use WOFF2. Avoid shipping a second copy of
  // each Mono subset in the legacy WOFF format in the bounded Pages client.
  plugins: [react(), {
    name: 'mono-woff2',
    enforce: 'pre',
    transform(css, id) {
      if (!id.includes('/@fontsource/jetbrains-mono/') || !id.endsWith('.css')) return
      return css.replace(/,\s*url\([^)]+\.woff\) format\('woff'\)/g, '')
    },
  }],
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
