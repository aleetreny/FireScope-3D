// Offline comparator and budget gate for Fireline Atlas performance baselines.
// Usage:
//   node frontend/scripts/qa/product-perf-compare.mjs <baseline.json> <candidate.json> [--budgets <budgets.json>] [--out <dir>] [--no-fail]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { compareAgainstBaseline, formatComparisonMd } from './product-perf-lib.mjs'

const args = process.argv.slice(2)
const positional = []
let budgetsPath = null
let outDir = null
let noFail = false

for (let i = 0; i < args.length; i++) {
  const a = args[i]
  if (a === '--budgets' && args[i + 1]) budgetsPath = args[++i]
  else if (a === '--out' && args[i + 1]) outDir = args[++i]
  else if (a === '--no-fail') noFail = true
  else positional.push(a)
}

if (positional.length < 2) {
  console.error(
    'Uso: node frontend/scripts/qa/product-perf-compare.mjs <baseline.json> <candidate.json> [--budgets <budgets.json>] [--out <dir>] [--no-fail]',
  )
  process.exit(2)
}

const basePath = resolve(positional[0])
const candPath = resolve(positional[1])
const baseline = JSON.parse(readFileSync(basePath, 'utf8'))
const candidate = JSON.parse(readFileSync(candPath, 'utf8'))
const budgets = budgetsPath ? JSON.parse(readFileSync(resolve(budgetsPath), 'utf8')) : baseline.budgets

const comparison = compareAgainstBaseline(baseline, candidate, budgets)
const md = formatComparisonMd(baseline, candidate, comparison)

const targetDir = outDir ? resolve(outDir) : dirname(candPath)
mkdirSync(targetDir, { recursive: true })
writeFileSync(resolve(targetDir, 'comparison.json'), JSON.stringify(comparison, null, 2))
writeFileSync(resolve(targetDir, 'comparison.md'), md)

console.log(
  `Estado: ${comparison.passed ? 'APROBADA (0 regresiones)' : `REGRESIÓN (${comparison.regressionCount} incumplimientos)`} | Avisos: ${comparison.warnCount} | Comprobaciones: ${comparison.totalChecks}`,
)
for (const w of comparison.warnings) console.log('AVISO:', w)
for (const c of comparison.causes) console.log('CAUSA:', c)
if (!comparison.passed) {
  for (const r of comparison.checks.filter((x) => x.status === 'REGRESSION')) {
    console.log(`  FAIL ${r.scope}.${r.metric}: base=${r.baseVal} cand=${r.candVal} budget=${r.budgetMax}`)
  }
}
console.log('Informe escrito en:', resolve(targetDir, 'comparison.md'))

if (!comparison.passed && !noFail) {
  process.exitCode = 1
}
