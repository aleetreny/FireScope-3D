// Distinguish record tools from standalone atlas views. Exercise changing language without
// losing the record or tool and returning to the same keyboard target.
import { launch, session, link, site, out, staged } from './mirror.mjs'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

// A zero-height MapLibre host may still have a canvas and a loaded product.
// Check layout and pixels after composition, including the standalone route.
async function drawn(page) {
  await page.waitForFunction(()=>{
    const el=document.querySelector('.fa-map')
    const c=el?.querySelector('canvas.maplibregl-canvas')
    return el && c && el.clientHeight>100 && Math.abs(el.clientHeight-el.parentElement.clientHeight)<2 &&
      Math.abs(c.clientHeight-el.clientHeight)<2 && Math.abs(c.clientWidth-el.clientWidth)<2
  })
  const map=page.locator('.fa-map')
  const deadline=Date.now()+9000
  do {
    const png=await map.screenshot()
    const reds=await page.evaluate(async src=>{
      const img=new Image()
      img.src=src
      await img.decode()
      const ctx=document.createElement('canvas').getContext('2d')
      ctx.canvas.width=img.width
      ctx.canvas.height=img.height
      ctx.drawImage(img,0,0)
      const data=ctx.getImageData(0,0,img.width,img.height).data
      let hits=0
      for(let i=0;i<data.length;i+=4)if(data[i]>230 && data[i+1]<110 && data[i+2]<80)hits++
      return hits
    },'data:image/png;base64,'+png.toString('base64'))
    if(reds>50)return
  } while(Date.now()<deadline)
  assert.fail('Ourense comparison missing from the rendered map at '+page.url())
}
const browser = await launch()
const checks = []
try {
  for (const [width, id, year] of [
    [320, 'effis-14935'],
    [390, '21391187', 2025],
    [768, 'pt-081'],
    [1440, 'ourense'],
  ]) {
    const { page, errors, requests } = await session(browser, { width, height: 840, tiles: true })
    await page.goto(site + link(id, year, 'es'))
    await page.locator('.fa-banner').waitFor()
    if (width < 600) await page.locator('.fa-details,.fa-ptabs button:nth-child(3)').first().click()
    const shelf = page.locator('.fa-shelf')
    await shelf.waitFor()
    const ids = await shelf.locator('button[data-id]').evaluateAll((list) => list.map((el) => el.dataset.id))
    const expected=['dossier','analyst','twin3d','compare','proTools']
    if(id==='ourense') expected.splice(1,0,'twoClocks')
    assert.deepEqual(ids,expected)
    for (const tool of ids) {
      const from = shelf.locator('[data-id="' + tool + '"]')
      await from.click()
      const body = page.locator('.fa-tool-body[data-tool="' + tool + '"]')
      await body.locator('> :not([role=status]):visible').first().waitFor({ timeout: 15000 })
      for (const lang of ['es', 'pt', 'en']) {
        const bar = page.locator('.fa-tool-bar')
        await bar.locator('select').last().selectOption(lang)
        await page.locator('.fa-tool-bar[lang=' + lang + ']').waitFor()
        await page.evaluate(() => document.fonts.ready)
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const params = new URL(page.url()).searchParams
        assert.equal(params.get('case'), id)
        assert.equal(params.get('tool'), tool)
        assert.equal(params.get('lang'), lang)
        if (tool === 'analyst' && id === 'effis-14935') {
          const article=body.locator('.fa-ask article')
          await article.locator('h3').waitFor()
          assert.equal(await article.locator('svg,.fa-jump').count(),0)
          await body.locator('.fa-examples button').filter({hasText:'FRP'}).first().click()
          await article.locator('h3').filter({hasText:/FRP.*210[.,]36 MW/}).waitFor()
          const inPanel = el => {
            const bounds=el.getBoundingClientRect(), panel=el.closest('.scroll').getBoundingClientRect()
            return bounds.top>=panel.top-1 && bounds.bottom<=Math.min(innerHeight,panel.bottom)+1
          }
          assert(await article.locator('h3').evaluate(inPanel), 'Answer should be visible after choosing a question')
          assert.equal(await article.locator('svg,.fa-jump,pre:visible').count(),0)
          await article.locator('summary').click()
          await article.locator('pre').waitFor()
          await body.locator('.fa-ask > button').click()
          const input=body.locator('.fa-ask input')
          assert(await input.evaluate(el=>el === document.activeElement))
          await input.fill('¿Por qué ocurrió?')
          await input.press('Enter')
          await body.locator('.fa-ask [aria-live] p').nth(1).waitFor()
          assert(await body.locator('.fa-ask [aria-live] p').nth(1).evaluate(inPanel),'Explain a missing answer in view')
        }
        if (tool === 'proTools' && id === 'effis-14935') {
          assert.equal(await body.locator('.ft-block h3 small:visible').first().innerText(), '2018-02-26')
        }
        if (tool === 'twoClocks') {
          const context = body.locator('[data-coverage]')
          await context.waitFor()
          if (lang==='es') await drawn(page)
          assert.equal(await context.getAttribute('data-coverage'), 'linked')
          assert.equal(await body.locator('option[value*=AOI]:not([value^="EMSR837_"])').count(),0)
        }
        const result = await body.evaluate((el) => {
          const check = [
            el,
            el.closest('.scroll'),
            document.querySelector('.fa-tool-bar'),
            document.documentElement,
            ...el.querySelectorAll('button,summary,h2,h3,h4'),
          ]
          return check
            .filter(
              (n) =>
                n &&
                n.clientWidth > 0 &&
                n.scrollWidth > n.clientWidth + 2 &&
                !['auto', 'scroll'].includes(getComputedStyle(n).overflowX),
            )
            .map((n) => [n.className, n.textContent.trim().slice(0, 38), n.scrollWidth - n.clientWidth])
        })
        checks.push({ width, id, tool, lang, overflow: result })
        if (result.length) console.log('overflow', width, tool, lang, JSON.stringify(result).slice(0, 320))
        if (lang === 'es') await page.screenshot({ path: out + '/tool-' + width + '-' + tool + '.jpg', quality: 80 })
      }
      await page.locator('.fa-tool-bar .back').click()
      await from.waitFor()
      await page.waitForFunction((id) => document.activeElement?.getAttribute('data-id') === id, tool, { timeout: 4000 })
    }
    for (const [tool,ready] of [['vision','.fv-switch'],['lab','.pl-growth-audit'],['twoClocks','.tc-v2 [data-coverage=catalogue]']]) {
      const requestStart=requests.length
      const legacy = tool==='twoClocks' ? 'effis-14935' : id
      await page.goto(site + link(legacy, year, 'es')+'&tool='+tool+'&step=2&tab=analysis&country=FR')
      const body=page.locator('.library[data-library='+tool+']')
      await body.locator(ready).first().waitFor()
      assert.equal(await page.locator('.fa-case-title,.fa-tool-bar,.fa-shelf').count(),0)
      if(tool==='vision') {
        assert.equal(await body.locator('video,.fv-score,[aria-pressed=true]').count(),0)
        assert.equal(await body.locator('input[type=file]').count(),1)
        assert(!requests.slice(requestStart).some(r=>/pinhao|evo-|[.]onnx|[.]mp4/.test(JSON.stringify(r))))
      }
      if(tool==='twoClocks') {
        const zones=body.locator('.tc-v2 label select')
        assert.equal(await zones.locator('option[value^=EMSR]').count(),152)
        assert.equal(await zones.inputValue(),'')
        assert.equal(await body.locator('.tc-key').count(),0)
        const last=body.locator('.tc-zones button').last()
        await last.focus()
        await last.press('Enter')
        await body.locator('.tc-v2 select[title^=EMSR]').waitFor()
        assert(await zones.evaluate(el=>el===document.activeElement))
        assert.equal(await body.locator('.library-panel').evaluate(el=>el.scrollTop),0)
        await zones.selectOption('')
        await body.locator('.tc-zones button').last().click()
        await body.locator('.tc-v2 select[title^=EMSR]').waitFor()
        assert.equal(await body.locator('.library-panel').evaluate(el=>el.scrollTop),0)
        await zones.selectOption('EMSR837-AOI01')
        await body.locator('.tc-v2 select[title^=EMSR837]').waitFor()
        await body.locator('.tc-key').first().waitFor()
        await page.waitForURL(/aoi=EMSR837-AOI01/)
        await drawn(page)
      }
      for (const lang of ['es','pt','en']) {
        await body.locator('header select').selectOption(lang)
        await page.locator('.library[lang='+lang+']').waitFor()
        const params=new URL(page.url()).searchParams
        assert.equal(params.get('lang'),lang)
        for (const key of ['case','step','tab','pick']) assert(!params.has(key),key)
        const back=new URL(await body.locator('.fa-backbtn').getAttribute('href'),page.url()).searchParams
        assert.equal(back.get('lang'),lang)
        assert.equal(back.get('country'),'FR')
        assert(!back.has('tool'))
        const overflow=await body.evaluate(el=>[document.documentElement,el,el.querySelector('main'),el.querySelector('.library-panel')]
          .filter(n=>n && n.scrollWidth>n.clientWidth+2).map(n=>[n.className,n.scrollWidth-n.clientWidth]))
        checks.push({width,id:null,tool,lang,overflow})
        if(lang==='es') await page.screenshot({path:out+'/global-'+width+'-'+tool+'.jpg',quality:87})
      }
      if(tool==='vision' && width===1440) {
        await body.locator('input[type=file]').setInputFiles(staged+'/incidents/pinhao-2019-03-01/media/drone_replay_01.mp4')
        await body.getByRole('button',{name:'Live overlay'}).click()
        await page.waitForFunction(()=>document.querySelector('.fv-live video')?.readyState>=2)
        assert.match(await body.locator('.fv-live video').getAttribute('src'),/^blob:/)
        await body.getByRole('button',{name:'Close the video file'}).click()
        assert.equal(await body.locator('video').count(),0)
      }
      if(tool==='twoClocks' && width===1440) {
        await page.goto(site+'?case=EMSR837_AOI01_DEL_MONIT01_v1&tool=twoClocks&lang=es')
        await page.locator('.tc-v2 [data-coverage=linked]').waitFor()
        assert.equal(await page.locator('.tc-v2 select[title]').inputValue(),'EMSR837_AOI01_DEL_MONIT01_v1')
        assert.equal(await page.locator('.tc-v2 label select').count(),0)
      }
    }
    assert.deepEqual(errors, [])
    console.log('ok', width, id)
    await page.context().close()
  }
  assert.equal(checks.length, 99)
  assert.equal(checks.filter((c) => c.overflow.length).length, 0)
} finally {
  writeFileSync(out + '/tool-language.json', JSON.stringify(checks, null, 2))
  await browser.close()
}
