import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { root } from './mirror.mjs'
const script = await build({
  stdin: { contents: "export * from './atlas/capabilities'; export * from './contracts/atlasV2'", resolveDir: root + '/frontend/src' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
})
const { evidence, capabilities, SECTIONS, ATLAS_VERSION, firmsEvidence } = await import(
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
