// Stage a direct upload while preserving the build and the WASM URL embedded by Vite.
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
// Promote the exact isolated directory that passed the gates, without rebuilding it.
const source = resolve(root, process.argv[3] || 'frontend/dist')
const dest = resolve(root, process.argv[2] || 'data/cache/cloudflare-pages')
const limit = 25 * 1024 ** 2
const allowed = ['assets', 'corrections', 'evidence', 'index.html', 'methods.html', 'sw.js', 'data-base.json']
const entries = readdirSync(source)
if (entries.length !== allowed.length || entries.some(key => !allowed.includes(key))) {
  throw Error('Expected only the small Pages build. Run npm run build in frontend first.')
}
mkdirSync(dest, { recursive: true })
if (readdirSync(dest).length) throw Error('Use a new empty directory for each build.')
const paths = []
for (const item of readdirSync(source, { recursive: true, withFileTypes: true })) {
  if (item.isDirectory()) continue
  if (!item.isFile()) throw Error('Unexpected link or special file in dist')
  const path = resolve(item.parentPath, item.name)
  const name = path.slice(source.length + 1)
  const target = resolve(dest, name)
  cpSync(path, target)
  if (statSync(path).size <= limit) continue
  if (!/^assets\/ort-wasm-[\w.-]+\.wasm$/.test(name)) throw Error('Oversized asset: ' + name)
  const compressed = gzipSync(readFileSync(path), { level: 9 })
  if (compressed.length > limit) throw Error('Oversized compressed runtime')
  writeFileSync(target + '.bin', compressed)
  unlinkSync(target)
  paths.push('/' + name)
}
if (paths.length) {
  cpSync(resolve(root, 'infra/wasm-worker.mjs'), resolve(dest, '_worker.js'))
  writeFileSync(resolve(dest, '_routes.json'), JSON.stringify({ version: 1, include: paths, exclude: [] }))
}
console.log('Prepared Cloudflare Pages client', dest, paths)
