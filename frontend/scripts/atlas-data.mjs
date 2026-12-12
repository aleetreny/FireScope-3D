// Pinned derived data. No private key, third-party API or live GIS backend.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const data = fileURLToPath(new URL('../../data/', import.meta.url))
const dest = fileURLToPath(new URL('../public/atlas/', import.meta.url))
const release = 'https://github.com/aleetreny/fireline-atlas/releases/download/'
const assets = [
  ['lab/lab.zip', 'lab', 'ac72ff875c8eb4a73b69d1d9878dde4bcbad001d5e049ae710bdc779bee1b857', 'atlas-lab-v2'],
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
for (const name of ['euro-atlas', 'global-atlas', 'geography', 'context']) {
  const target = join(dest, name)
  rmSync(target, { force: true, recursive: true })
  cpSync(join(data, 'processed', name), target, { recursive: true })
}
const spain = join(data, 'processed/spain-atlas')
unpack(join(spain, 'cases.zip'), join(dest, 'spain-atlas'))
cpSync(join(spain, 'index.json'), join(dest, 'spain-atlas/index.json'))
