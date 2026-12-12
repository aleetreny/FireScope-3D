// Pinned derived data. No private key, third-party API or live GIS backend.
import { execFileSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const data = fileURLToPath(new URL('../../data/', import.meta.url))
const dest = fileURLToPath(new URL('../public/atlas/', import.meta.url))
const release = 'https://github.com/aleetreny/fireline-atlas/releases/download/'
const assets = [
  ['effis-profiles/effis-profiles.zip', 'effis-profiles', '78f7cef719efc3eacd65f53d75dd2c18f0a662524bb55d6dd1d54f503eae2683', 'atlas-records-v1'],
  ['chronicle/event-quality/event-quality.zip', 'event-quality', '94b05247171188b4f21f7836637523c88558ebc853a0f0e9d64a622e39a8ac57', 'atlas-records-v1'],
  ['chronicle/native/days.zip', 'days', '6eb51e3aec6346040e5fcff56a786f93e3382ac89556e34358be7c8570c6b50f', 'atlas-chronicle-v2'],
  ['chronicle/signals.zip', 'signals', '241650f3b7c825c334c36161d691a0286371dd508dad44cea8de2756986775a2', 'atlas-chronicle-v1'],
  ['global-geometry/shapes.zip', 'shapes', 'ef580472b608e9c62e9ddb4faa8a89fb14a1de5b637f9446b630ba46fe6df022', 'atlas-shapes-v1'],
  ['lab/revision/lab.zip', 'lab', 'a8045d73268c9e9a1010b1e71bdf11f767da0da5f9685b44d59155494599ba70', 'atlas-lab-v2.1'],
  ['global-atlas/globfire-points.zip', 'points', '3bcc611abeffb0fa76fd5f674250248ea947870a58e65ea88bcebecd802b297e'],
  ['global-atlas/countries.zip', 'countries', '4d8e71c9349d9e5412dea79ed06879a3eec37499b473f888d7b2e36c9179c6bb'],
  ['context/effis.zip', 'effis', 'c0b5bd5cc00c8ded3bd846f8958a0294596ab59a6156882137edad80a94b86ec'],
]
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
function unpack(path, folder) {
  mkdirSync(folder, { recursive: true })
  execFileSync('unzip', ['-oq', path, '-d', folder])
}
for (const [name, folder, checksum, tag = 'atlas-data-v1'] of assets) {
  const path = join(data, 'cache', name)
  if (!existsSync(path) || sha(path) !== checksum) {
    mkdirSync(dirname(path), { recursive: true })
    execFileSync('curl', ['-fsSL', '--retry', '3', '-o', path + '.part', release + tag + '/' + name.split('/').pop()])
    if (sha(path + '.part') !== checksum) throw Error('Checksum mismatch for ' + name)
    renameSync(path + '.part', path)
  }
  if (folder === 'lab') rmSync(join(dest, folder), { recursive: true, force: true })
  unpack(path, join(dest, folder))
  console.log('Verified ' + name)
}
for (const name of ['euro-atlas', 'global-atlas', 'geography', 'context', 'effis-scenes', 'case-evidence']) {
  const target = join(dest, name)
  rmSync(target, { force: true, recursive: true })
  cpSync(join(data, 'processed', name), target, { recursive: true })
}
// A static directory index keeps the other EFFIS cases from requesting absent pairs.
const sceneDir = join(dest, 'effis-scenes')
const prepared = readdirSync(sceneDir).filter(id => /^\d+$/.test(id) && existsSync(join(sceneDir, id, 'index.json'))).sort()
writeFileSync(join(sceneDir, 'index.json'), JSON.stringify(prepared))
// Add the independent source checks after copying. The original research
// distributions and their dates remain reproducible without the crosswalk.
const notes = JSON.parse(readFileSync(join(data, 'processed/portugal-evidence/notes.json'), 'utf8'))
const studiesPath = join(dest, 'euro-atlas/index.json')
const studies = JSON.parse(readFileSync(studiesPath, 'utf8'))
const pending = new Set(Object.keys(notes))
for (const study of studies) {
  if (!pending.delete(study.id)) continue
  const path = join(dest, 'euro-atlas', study.file)
  const original = JSON.parse(readFileSync(path, 'utf8'))
  if (original.notes !== study.notes) throw Error('Inconsistent note ' + study.id)
  study.notes = [notes[study.id], study.notes].filter(Boolean).join(' ')
  writeFileSync(path, JSON.stringify({ ...original, notes: study.notes }))
}
if (pending.size || studies.some(s => s.id.startsWith('pt-') && !notes[s.id])) throw Error('Unmatched study note')
writeFileSync(studiesPath, JSON.stringify(studies))
const spain = join(data, 'processed/spain-atlas')
unpack(join(spain, 'cases.zip'), join(dest, 'spain-atlas'))
cpSync(join(spain, 'index.json'), join(dest, 'spain-atlas/index.json'))

// Keep exceptional antimeridian geometries local to their representative points.
// Retain the unmodified source WKB in shapes and a display copy in the fallback list.
const seams = JSON.parse(readFileSync(join(data, 'processed/dateline.json'), 'utf8'))
for (const [year, entries] of Object.entries(seams)) {
  const path = join(dest, 'global-atlas', year + '.json')
  const annual = JSON.parse(readFileSync(path, 'utf8'))
  const ids = new Set(annual.events.map((r) => r.id))
  if (entries.some((r) => ids.has(r.id))) throw Error('Duplicate dateline record in ' + year)
  annual.events.push(...entries)
  writeFileSync(path, JSON.stringify(annual))
}

// Release 2 predates the explicit availability and composite-date fields.
const availability = join(dest, 'lab/index.json')
const flags = JSON.parse(readFileSync(availability, 'utf8'))
for (const [id, record] of Object.entries(flags)) {
  record.spectral = existsSync(join(dest, 'lab', id, 'spectral.json'))
}
writeFileSync(availability, JSON.stringify(flags))

// The full California thermal archive is a separate, optional download per episode.
// Store gzip bytes explicitly so the static build stays below the Pages size limit.
const gofer = join(dest, 'lab/gofer')
for (const { id } of JSON.parse(readFileSync(join(gofer, 'index.json'), 'utf8')).records) {
  const manifest = join(gofer, id, 'before.json')
  const photo = JSON.parse(readFileSync(manifest, 'utf8'))
  if (!photo.date && photo.dates?.length) {
    const dates = [...photo.dates].sort()
    photo.dateRange = [dates[0], dates.at(-1)]
    photo.date = dates.at(-1)
    writeFileSync(manifest, JSON.stringify(photo))
  }
  const thermal = join(gofer, id, 'thermal.json')
  writeFileSync(thermal + '.gz', gzipSync(readFileSync(thermal), { level: 9 }))
  rmSync(thermal)
}

// Compress only fetch-based data. The client checks the gzip magic for both
// compressed and uncompressed copies. Keep public analysis JSON directly readable.
for (const dir of ['points', 'countries', 'effis', 'spain-atlas', 'spain-atlas/cases', 'global-atlas', 'euro-atlas/cases']) {
  for (const file of readdirSync(join(dest, dir))) {
    if (!/\.(json|bin)$/.test(file) || (dir === 'global-atlas' && file === 'index.json')) continue
    const path = join(dest, dir, file)
    const original = readFileSync(path)
    writeFileSync(path + '.packed', gzipSync(original, { level: 6 }))
    renameSync(path + '.packed', path)
  }
}

await import('./research-data.mjs')
