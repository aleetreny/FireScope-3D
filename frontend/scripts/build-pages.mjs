// The standard build is the Pages client. Data are pinned independently and fetched on demand.
import { build } from 'vite'
import { copyFileSync, cpSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const pin = JSON.parse(readFileSync(join(root, '../infra/data-base.json'), 'utf8'))
const digest = /^[0-9a-f]{64}$/
const url = new URL(pin.base)
if (url.protocol !== 'https:' || url.href !== pin.base || url.username || url.password ||
    url.search || url.hash || !url.pathname.endsWith('/') || !digest.test(url.pathname.split('/').at(-2)) ||
    !digest.test(pin.manifestSha256)) throw Error('Invalid data release pin')

process.env.VITE_DATA_BASE = pin.base
await build({ root, build: { copyPublicDir: false } })
const out = join(root, 'dist')
copyFileSync(join(root, 'public/sw.js'), join(out, 'sw.js'))
// These content-addressed fixes travel with the client, independently of the immutable atlas.
cpSync(join(root, 'public/corrections'), join(out, 'corrections'), { recursive: true })
writeFileSync(join(out, 'data-base.json'), JSON.stringify(pin))
const files = readdirSync(out, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
const bytes = files.reduce((n, file) => n + statSync(file).size, 0)
if (bytes >= 50_000_000 || !files.some(file => file.endsWith('.js') && readFileSync(file).includes(pin.base))) {
  throw Error('Unpinned or oversized Pages client')
}
console.log('Pages client', bytes, 'bytes ·', files.length, 'files')
