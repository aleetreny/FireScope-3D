import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { launch, session, site, link, move, staged, out } from './mirror.mjs'
const dir = staged + '/atlas/euro-atlas/'
const read = (file) => {
  const buf = readFileSync(dir + file)
  return JSON.parse(buf[0] === 31 ? gunzipSync(buf) : buf)
}
const rows = []
for (const entry of read('index.json')) {
  if (!entry.file) continue
  const { steps } = read(entry.file)
  for (let i = 1; i < steps.length; i++)
    if (steps[i].ha < steps[i - 1].ha) rows.push({ id: entry.id, delta: steps[i].ha - steps[i - 1].ha, utc: steps[i].time })
}
assert.equal(rows.length, 2)
const browser = await launch()
try {
  const { page, errors } = await session(browser, { tiles: true })
  for (const row of rows) {
    await page.goto(site + link(row.id, undefined, 'en'))
    const chart = page.locator('.charts .chart').nth(1)
    await chart.locator('svg[role="img"] text').first().waitFor()
    const [download] = await Promise.all([page.waitForEvent('download'), chart.locator('button.fa-dl').click()])
    const csv = readFileSync(await download.path(), 'utf8')
    const line = csv.split('\n').find((l) => l.includes(row.utc))
    assert(line)
    row.exported = Number(line.split(',')[2])
    row.ticks = await chart.locator('svg[role="img"] text').allTextContents()
    console.log(row)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  writeFileSync(out + '/signed-change.json', JSON.stringify(rows, null, 2))
}
for (const row of rows) {
  assert(Math.abs(row.exported - row.delta) < 0.001)
  assert(
    row.ticks.some((label) => parseFloat(label) < 0),
    row.id + ' chart masks a negative change',
  )
}
