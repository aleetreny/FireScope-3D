import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { localize } from './absence.ts'

test('every absence written by the dossier pipeline reads in Spanish and Portuguese', () => {
  const model = readFileSync(new URL('../../../../pipeline/dossier/model.py', import.meta.url), 'utf8')
  const missing = [...model.match(/MISSING = \{([\s\S]*?)\n\}/)[1].matchAll(/: "([^"]+)"/g)].map((m) => m[1])
  assert.equal(missing.length, 12)
  for (const reason of missing)
    for (const locale of ['es', 'pt']) {
      const out = localize(reason, locale)
      assert.notEqual(out.text, reason, locale + ' ' + reason)
      assert.equal(out.original, reason)
    }
})

test('the original stays available and unknown sentences are kept verbatim', () => {
  assert.deepEqual(localize('A perimeter alone cannot establish spread.', 'en'), { text: 'A perimeter alone cannot establish spread.' })
  assert.equal(localize('A perimeter alone cannot establish spread.', 'es').text, 'Un contorno por sí solo no muestra cómo avanzó el fuego.')
  assert.equal(localize('No terrain statistics for this record.', 'pt').text, 'A ficha não traz um resumo do relevo.')
  const quality = 'Source quality from ICNF. Full case file unavailable. Local observations only.'
  assert.deepEqual(localize(quality, 'es'), {
    text: 'Source quality from ICNF. El expediente completo no está disponible. Solo hay observaciones locales.',
    original: quality,
  })
  assert.deepEqual(localize('Study window terrain samples.', 'es'), { text: 'Study window terrain samples.' })
  assert.match(localize('2020 population estimate for the representative point cell, independent of event date. Not people affected. Do not add grids.', 'es').text, /^Estimación de población de 2020.*No son personas afectadas\. No se suman las rejillas\.$/)
})
