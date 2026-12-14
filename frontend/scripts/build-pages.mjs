// The standard build is the Pages client. Data are pinned independently and fetched on demand.
import { build } from 'vite'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { copyFileSync, cpSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const pin = JSON.parse(readFileSync(join(root, '../infra/data-base.json'), 'utf8'))
const evidence = JSON.parse(readFileSync(join(root, 'src/atlas/evidence-index.json'), 'utf8'))
if (pin.manifestSha256 !== evidence.pin) throw Error('Regenerate evidence masks for the pinned atlas')
// The calendar histograms and quartiles must be regenerated together with the archive.
if (pin.manifestSha256 !== 'aff568257dcc98566749a6697aa24d80c1c4ceffe800cd427681ec6ab816b8ac')
  throw Error('Regenerate dossier statistics for the current edition')
for (const [name, hash] of Object.entries({
  'area-reference.json':'b3446fd91560d13adbc3312cf268d25be1ae23290bc926bc4df228fa9b2dd5e7',
  'burn-window.json':'d9b51aab91ec32c35e83eedfdc2ced55cf784069e982534a7f5ff4cbbbf96332',
})) {
  if (createHash('sha256').update(readFileSync(join(root, 'src/modules/dossier', name))).digest('hex') !== hash)
    throw Error('Dossier data mismatch for '+name)
}
const indexes = join(root, 'public/evidence')
for (const name of ['revisit.csv','timing.csv','composite.csv','acquisitions.csv','dates.csv','masks.csv']) {
  if (createHash('sha256').update(readFileSync(join(indexes,name))).digest('hex') !== evidence.reviewFiles[name])
    throw Error('Wrong review data for this edition: '+name)
}
if (createHash('sha256').update(readFileSync(join(indexes, 'landsat.csv'))).digest('hex') !== evidence.auditSha256) {
  throw Error('Wrong Landsat sample for this edition')
}
if (createHash('sha256').update(readFileSync(join(indexes, 'strict.csv'))).digest('hex') !== evidence.strictSha256) {
  throw Error('Wrong strict crosswalk for this edition')
}
const tiles = JSON.parse(readFileSync(join(root,'scripts/evidence-tiles.json'),'utf8'))
const manifest = {...evidence.files,...tiles}
for (const [key, hash] of Object.entries(manifest)) {
  const bytes = readFileSync(join(indexes, key + '-' + hash.slice(0,16) + '.bin'))
  if (createHash('sha256').update(gunzipSync(bytes)).digest('hex') !== hash) throw Error('Invalid evidence file ' + key)
}
if (readdirSync(indexes).filter(k => k.endsWith('.bin')).length !== Object.keys(manifest).length)
  throw Error('Remove obsolete evidence files before packaging')
const digest = /^[0-9a-f]{64}$/
const url = new URL(pin.base)
const climate = JSON.parse(readFileSync(join(root, 'src/modules/dossier/seasonal.json'), 'utf8'))
if (climate.parent !== url.pathname.split('/').at(-2) || !digest.test(climate.edition) ||
    !digest.test(climate.root) || climate.cells !== 44123 ||
    climate.first !== '1990-01-01' || climate.last !== '2026-11-30')
  throw Error('Verify CPC dates, cellular coverage and edition against the current atlas')
if (url.protocol !== 'https:' || url.href !== pin.base || url.username || url.password ||
    url.search || url.hash || !url.pathname.endsWith('/') || !digest.test(url.pathname.split('/').at(-2)) ||
    !digest.test(pin.manifestSha256)) throw Error('Invalid data release pin')

process.env.VITE_DATA_BASE = pin.base
// A validation run may stage a new candidate without replacing the client
// another suite is reading. Never clean or reuse an earlier candidate.
const isolated = process.env.QA_ISOLATED === '1'
let out = join(root, 'dist')
if (isolated) {
  const parent = realpathSync(process.env.QA_OUT)
  if (!parent.startsWith(realpathSync(join(root, '../data/cache')) + sep)) throw Error('Invalid QA output directory')
  out = join(parent, 'client')
  mkdirSync(out)
}
await build({ root, build: { copyPublicDir: false, outDir: out, emptyOutDir: !isolated } })
copyFileSync(join(root, 'public/sw.js'), join(out, 'sw.js'))
copyFileSync(join(root, 'public/assets/fireline-atlas.jpg'), join(out, 'assets/fireline-atlas.jpg'))
// These content-addressed fixes travel with the client, independently of the immutable atlas.
cpSync(join(root, 'public/corrections'), join(out, 'corrections'), { recursive: true })
cpSync(join(root, 'public/evidence'), join(out, 'evidence'), { recursive: true })
writeFileSync(join(out, 'data-base.json'), JSON.stringify(pin))
const files = readdirSync(out, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
const bytes = files.reduce((n, file) => n + statSync(file).size, 0)
const runtime = files.filter(file => /runtime\.wasm-[\w-]+\.bin$/.test(file))
if (runtime.length !== 1 || files.some(file => statSync(file).size > 25 * 1024 ** 2)) throw Error('Expected one packed runtime and no oversized assets')
if (bytes >= 50_000_000 || !files.some(file => file.endsWith('.js') && readFileSync(file).includes(pin.base))) {
  throw Error('Unpinned or oversized Pages client')
}
console.log('Pages client', bytes, 'bytes ·', files.length, 'files')
