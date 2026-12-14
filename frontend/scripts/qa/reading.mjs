// Check decisions a reader can verify directly, including a clock later than
// the other fire, a lone perimeter and the distinction between example and test.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { launch, session, site, out, staged } from './mirror.mjs'

const report = JSON.parse(readFileSync(staged + '/atlas/v2/lab/benchmark.json', 'utf8'))
const browser = await launch()
try {
  for (const [width, lang] of [[1440, 'es'], [320, 'pt'], [390, 'en']]) {
    const {page,errors} = await session(browser, {width, tiles:true})
    const open = async query => page.goto(site + '?lang=' + lang + '&' + query)
    const checkWidth = async () => assert.ok(await page.evaluate(() =>
      [...document.querySelectorAll('.fa-tool-body, .an-pair, .prediction-lab, .fa-land-key, .fa-layer-help')]
        .every(e=>e.scrollWidth<=e.clientWidth+1)), 'clipped reading at '+width)
    await open('case=pt-081')
    if(width < 600) await page.locator('.fa-ptabs button:nth-child(3)').click()
    await page.locator('.fa-read-time summary').click()
    assert.match(await page.locator('.fa-read-time').innerText(),/6 h/)
    const layer = page.locator('label.layer').filter({hasText:/2021/}).first().locator('input.cb')
    await layer.check()
    assert.equal(await page.locator('.fa-land-key li').count(), 11)
    await checkWidth()
    await layer.uncheck()
    assert.equal(await page.locator('.fa-land-key').count(), 0)
    const time = () => page.locator('.fa-tl .track').first().getAttribute('aria-valuenow')
    const end = await time()
    await page.locator('.fa-shelf [data-id=compare]').click()
    const sync = page.locator('.an-sync')
    await sync.waitFor()
    const pair = page.locator('.an-pair')
    assert.match(await pair.innerText(), /Covilhã/)
    assert.match(await pair.innerText(), /Arouca/)
    for (const key of ['.an-red','.an-teal']) assert.match(await sync.locator(key).innerText(),/ha\s\(/)
    assert.equal(await time(), end)
    await sync.getByRole('status').waitFor()
    await sync.locator('input').scrollIntoViewIfNeeded()
    await page.screenshot({path: out+'/comparison-'+lang+'.jpg'})
    await sync.locator('button[aria-pressed]').click()
    await sync.locator('button:not([aria-pressed])').waitFor()
    assert.doesNotMatch(await sync.locator('.an-teal').innerText(),/ha\s\(/)
    await sync.locator('button:not([aria-pressed])').click()
    assert.match(await sync.locator('.an-teal').innerText(), /ha\s\(/)
    assert.notEqual(await time(),end)
    const first=await pair.innerText()
    await page.locator('.an-v2 select:visible').nth(1).selectOption({index:1})
    assert.notEqual(await pair.innerText(),first)
    const bars=page.locator('.an-v2 details').last()
    await bars.locator('summary').click()
    await bars.locator('select').selectOption('month')
    await bars.locator('table').waitFor()
    assert.equal(await bars.locator('select').inputValue(),'month')
    await checkWidth()
    await open('case=effis-14935&tool=compare')
    await pair.waitFor()
    assert.equal(await sync.count(),0)
    assert.equal(await page.locator('.fa-read-time').count(),0)
    await checkWidth()
    await open('tool=lab')
    const lab=page.locator('.prediction-lab')
    const num = n=>n.toLocaleString(lang,{minimumFractionDigits:5,maximumFractionDigits:5})
    for (const id of ['modis','gofer','cems']) {
      await lab.getByRole('button',{name:id.toUpperCase(),exact:true}).click()
      await lab.locator('.pl-lowest').waitFor()
      if (id==='cems') {
        for (const h of report.cems) {
          await lab.getByRole('button',{name:h.horizon+' h',exact:true}).click()
          assert.ok((await lab.locator('.pl-lowest').innerText()).includes(num(Math.min(...Object.values(h.scores).map(s=>s.growthBrier)))))
        }
      } else {
        const data = report[id]
        const best = Math.min(...Object.values(data.scores).map(s=>s.growth))
        assert.ok((await lab.locator('.pl-lowest').innerText()).includes(num(best)))
        for (const example of data.examples.slice(0,2)) {
          await lab.locator('select').first().selectOption(example.id)
          const initial = Array.from(example.masks[1])
          const additions = initial.filter((x,i)=>x==='0' && example.masks[2][i]==='1').length
          for(const model of Object.keys(data.scores)) {
            await lab.locator('select').last().selectOption(model)
            const cells=await lab.locator('.pl-example dd').allInnerTexts()
            const open = example.maps[model].filter((_,i)=>initial[i]==='0')
            assert.equal(Number(cells[1]),open.length)
            assert.equal(cells[2],open.length?(Math.max(...open)/10).toLocaleString(lang,{minimumFractionDigits:1,maximumFractionDigits:1})+' %':'—')
            assert.equal(Number(cells[3]),additions)
          }
        }
        await page.screenshot({path:out+'/scores-'+id+'-'+lang+'.jpg'})
      }
      await checkWidth()
    }
    assert.deepEqual(errors,[])
    console.log(width,lang,'layers, paired timeline, single outline and 3 experiments OK')
    await page.context().close()
  }
} finally { await browser.close() }
