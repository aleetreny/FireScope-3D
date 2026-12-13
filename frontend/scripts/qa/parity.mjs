import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { root, staged } from './mirror.mjs'
const script = await build({
  stdin: { contents: "export * from './atlas/capabilities'; export * from './contracts/atlasV2'; export * from './atlas/toolScope'", resolveDir: root + '/frontend/src' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
})
const { evidence, capabilities, SECTIONS, ATLAS_VERSION, firmsEvidence, atlasTool, atlasQuery, recordTools, linkedArea } = await import(
  'data:text/javascript;base64,' + Buffer.from(script.outputFiles[0].contents).toString('base64')
)
const { version, sections, modes, states } = JSON.parse(
  execFileSync(process.env.PYTHON || 'python3', ['-m', 'pipeline.validation.contract'], { cwd: root, maxBuffer: 4e6 }),
)
assert.equal(version, ATLAS_VERSION)
assert.deepEqual(SECTIONS, sections)
for (const [row, expected] of modes) assert.deepEqual(capabilities(row), expected, JSON.stringify(row))
for (const [args, expected] of states) assert.deepEqual(evidence(...args), expected)
assert.equal(firmsEvidence(null).status, 'absent')
assert.equal(firmsEvidence([], false).status, 'zero')
assert.equal(firmsEvidence(undefined, true).status, 'error')
assert.equal(firmsEvidence(undefined).status, 'pending')
assert.equal(firmsEvidence([['2025-03-04', 1]], false, false).visible, false)
console.log(version, sections.length, 'sections', modes.length, 'cases', states.length, 'states')

// A case may open its own EMS area, never the nearest unrelated one.
const { areas } = JSON.parse(readFileSync(staged + '/atlas/v2/two-clocks/index.json'))
const productIds = new Set()
for (const area of areas) {
  for (const { product } of area.products) {
    assert(!productIds.has(product),product)
    productIds.add(product)
    assert.equal(linkedArea(product),area.id)
    assert(recordTools(product).includes('twoClocks'))
    const deep = new URLSearchParams({case: product, tool:'twoClocks', aoi:area.id})
    assert.equal(atlasTool(deep),undefined)
    deep.set('aoi','unrelated')
    assert.equal(atlasTool(deep),'twoClocks')
  }
}
assert(productIds.size > 0)
for (const id of ['effis-14935','pt-081','21391187','gofer-2020-bobcat','pinhao-2019-03-01','au-v4-74948']) {
  assert.equal(linkedArea(id),undefined)
  for (const tool of ['twoClocks','lab','vision']) {
    assert(!recordTools(id).includes(tool))
    const q = new URLSearchParams({case:id, tool, step:'2', reference:'x', at:'1,2,3', lang:'pt',country:'FR'})
    assert.equal(atlasTool(q),tool)
    assert.deepEqual(Object.fromEntries(atlasQuery(tool,q)),{lang:'pt',country:'FR',tool})
  }
}
console.log(productIds.size, 'Copernicus products in', areas.length, 'areas, independent atlas pages OK')
