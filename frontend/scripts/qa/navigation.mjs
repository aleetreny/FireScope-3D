// Active navigation, history, search, selection, globe, real-map, resize, keyboard and touch QA.
// Runs locally via Playwright route interception against ATLAS_DIST (default: frontend/dist).
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { launch, session, site, move, out } from './mirror.mjs'

const dir = out + '/navigation'
mkdirSync(dir, { recursive: true })
const browser = await launch()
const report = {}

try {
  // ------------------------------------------------------------------
  // 1. Browser Back/Forward, Atlas Back, Brand Link, Real Map (?base=map)
  // ------------------------------------------------------------------
  {
    const env = await session(browser, { width: 1440, height: 900, tiles: true })
    const { page } = env
    await page.goto(site + '?lang=es')
    await page.locator('.fa-row.replay').first().waitFor()
    await page.waitForTimeout(500)
    await page.evaluate(() => {
      window.__docAlive = true
    })
    const cam0 = await page.evaluate(() => {
      const m = window.__atlas.map
      return { zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing() }
    })

    // Enter a replay case from the list, then press Browser Back
    await page.locator('.fa-row.replay').first().click()
    await page.locator('.fa-banner').waitFor({ timeout: 15000 })
    await page.waitForTimeout(600)
    const caseZoom = await page.evaluate(() => window.__atlas.map.getZoom())
    assert(caseZoom > 7, 'case must zoom into the fire: ' + caseZoom)

    await page.goBack()
    await page.locator('.fa-row').first().waitFor({ timeout: 10000 })
    await page.waitForTimeout(700)
    const afterBack = await page.evaluate(() => {
      const m = window.__atlas.map
      const btn3d = [...document.querySelectorAll('.fa-ctl button')].find((b) => b.textContent?.trim() === '3D')
      return {
        url: location.search,
        zoom: m.getZoom(),
        pitch: m.getPitch(),
        bearing: m.getBearing(),
        btn3dPressed: btn3d?.getAttribute('aria-pressed'),
        corpusVisible: m.getLayoutProperty('replay-point', 'visibility'),
      }
    })
    await page.screenshot({ path: dir + '/01-back-from-case.jpg', quality: 82 })
    assert(afterBack.zoom < 4, 'browser Back from case must return camera to globe, got zoom ' + afterBack.zoom)
    assert(afterBack.pitch < 1, 'browser Back from case must reset pitch, got ' + afterBack.pitch)
    assert(Math.abs(afterBack.bearing) < 1, 'browser Back from case must reset bearing, got ' + afterBack.bearing)
    assert.equal(afterBack.btn3dPressed, 'false')
    assert.equal(afterBack.corpusVisible, 'visible')

    // Browser Forward returns cleanly into the case
    await page.goForward()
    await page.locator('.fa-banner').waitFor({ timeout: 15000 })
    await page.waitForTimeout(600)
    assert(await page.evaluate(() => !!document.querySelector('.in-case') && window.__atlas.map.getZoom() > 7))

    // Atlas Back button returns cleanly to the globe
    await page.locator('.fa-backbtn').click()
    await page.locator('.fa-row').first().waitFor({ timeout: 10000 })
    await page.waitForTimeout(700)
    const afterBtnBack = await page.evaluate(() => {
      const m = window.__atlas.map
      return { zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing(), lang: document.documentElement.lang }
    })
    assert(afterBtnBack.zoom < 4, 'Atlas back button must restore globe zoom, got ' + afterBtnBack.zoom)
    assert(afterBtnBack.pitch < 1)
    assert.equal(afterBtnBack.lang, 'es')

    // Real map (?base=map) preserved across Case -> Browser Back
    await page.locator('.fa-ctl button', { hasText: 'Mapa' }).click()
    await page.waitForTimeout(250)
    await page.locator('.fa-row.replay').first().click()
    await page.locator('.fa-banner').waitFor({ timeout: 15000 })
    await page.waitForTimeout(500)
    assert.equal(await page.locator('.fa-map').getAttribute('data-base'), 'map')
    await page.goBack()
    await page.locator('.fa-row').first().waitFor({ timeout: 10000 })
    await page.waitForTimeout(700)
    const baseBack = await page.evaluate(() => ({
      dataBase: document.querySelector('.fa-map')?.getAttribute('data-base'),
      mapPressed: [...document.querySelectorAll('.fa-ctl button')]
        .find((b) => b.textContent?.trim() === 'Mapa')
        ?.getAttribute('aria-pressed'),
      zoom: window.__atlas.map.getZoom(),
    }))
    assert.equal(baseBack.dataBase, 'map')
    assert.equal(baseBack.mapPressed, 'true')
    assert(baseBack.zoom < 4)

    // Brand link in World preserves locale, resets filters, does NOT reload document
    await page.locator('.fa-bars button').nth(22).click() // 2022
    await page.waitForTimeout(300)
    const brandHref = await page.locator('.brand').getAttribute('href')
    assert.equal(brandHref, './?lang=es')
    await page.locator('.brand').click()
    await page.waitForTimeout(600)
    const afterBrand = await page.evaluate(() => ({
      alive: !!window.__docAlive,
      lang: document.documentElement.lang,
      hasYear: new URLSearchParams(location.search).has('year'),
      zoom: window.__atlas.map.getZoom(),
    }))
    assert.equal(afterBrand.alive, true, 'brand click in World must not reload page')
    assert.equal(afterBrand.lang, 'es', 'brand click must preserve locale')
    assert.equal(afterBrand.hasYear, false, 'brand click must reset year filter')
    assert(afterBrand.zoom < 4)
    assert.deepEqual(env.errors, [])
    report.historyAndBrand = { cam0, caseZoom, afterBack, afterBtnBack, baseBack, afterBrand }
    await page.context().close()
  }

  // ------------------------------------------------------------------
  // 2. Selection (?pick), Category Color, Locale Switch Stability, Year Filter & History Chain
  // ------------------------------------------------------------------
  {
    const env = await session(browser, { width: 1440, height: 900, tiles: true })
    const { page } = env
    await page.goto(site + '?lang=es&at=2.0,32.0,1.80')
    await page.locator('.fa-row').first().waitFor()
    await page.waitForTimeout(500)

    // Pick EFFIS scar -> orange category square -> pan out -> switch language es->pt must NOT re-fly camera
    await move(page, '?pick=effis-14935&lang=es')
    await page.locator('.fa-selected h2').waitFor({ timeout: 10000 })
    await page.waitForTimeout(500)
    const scarDot = await page.evaluate(() => getComputedStyle(document.querySelector('.fa-line small'), '::before').backgroundColor)
    assert.equal(scarDot, 'rgb(234, 122, 44)', 'scar selection must show orange category square')
    await page.evaluate(() => {
      setTimeout(() => window.__atlas.map.jumpTo({ center: [0, 40], zoom: 6, pitch: 0 }), 0)
    })
    await page.waitForTimeout(250)
    await page.locator('.plate-lang').selectOption('pt')
    await page.waitForTimeout(500)
    const afterLocale = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      zoom: window.__atlas.map.getZoom(),
      title: document.querySelector('.fa-selected h2')?.textContent,
    }))
    assert.equal(afterLocale.lang, 'pt')
    assert(afterLocale.zoom < 8, 'switching locale while picked must not re-fly camera, got ' + afterLocale.zoom)
    assert.equal(afterLocale.title, 'Losse')

    // Pick GlobFire event -> amber category square -> click year bar clears pick cleanly
    await move(page, '?pick=7880480&gy=2010&lang=es')
    await page.locator('.fa-selected h2').waitFor({ timeout: 10000 })
    await page.waitForTimeout(500)
    const eventDot = await page.evaluate(() => getComputedStyle(document.querySelector('.fa-line small'), '::before').backgroundColor)
    assert.equal(eventDot, 'rgb(242, 179, 61)', 'GlobFire selection must show amber category square')
    await page.locator('.fa-bars button').nth(20).click() // 2020
    await page.waitForTimeout(400)
    assert.equal(await page.locator('.fa-selected').count(), 0, 'selecting a year bar must clear incompatible selection')
    assert.equal(new URL(page.url()).searchParams.get('year'), '2020')

    // History chain: World -> Pick -> Case -> Browser Back (Pick) -> Browser Back (World)
    await page.goto(site + '?lang=es&at=2.0,32.0,1.80')
    await page.locator('.fa-row').first().waitFor()
    await page.waitForTimeout(500)
    await move(page, '?pick=effis-288821&lang=es')
    await page.locator('.fa-selected h2').waitFor({ timeout: 10000 })
    await page.waitForTimeout(500)
    await page.locator('.fa-actions .btn-red').click()
    await page.locator('.fa-banner').waitFor({ timeout: 15000 })
    await page.waitForTimeout(500)
    await page.goBack()
    await page.locator('.fa-selected h2').waitFor({ timeout: 10000 })
    await page.waitForTimeout(500)
    const backToPick = await page.evaluate(() => ({
      title: document.querySelector('.fa-selected h2')?.textContent,
      bearing: window.__atlas.map.getBearing(),
      pitch: window.__atlas.map.getPitch(),
    }))
    assert.equal(backToPick.title, 'Larrau')
    assert(Math.abs(backToPick.bearing) < 1, 'returning from rotated case to pick must reset bearing')
    assert(backToPick.pitch <= 46, 'returning from pitched case to pick must moderate pitch')
    await page.goBack()
    await page.waitForTimeout(600)
    const backToWorld = await page.evaluate(() => ({
      hasSelected: !!document.querySelector('.fa-selected'),
      zoom: window.__atlas.map.getZoom(),
      pitch: window.__atlas.map.getPitch(),
    }))
    assert.equal(backToWorld.hasSelected, false)
    assert(backToWorld.zoom < 3, 'browser Back from pick must return to world camera, got ' + backToWorld.zoom)
    assert(backToWorld.pitch < 1)
    assert.deepEqual(env.errors, [])
    report.selection = { scarDot, eventDot, afterLocale, backToPick, backToWorld }
    await page.context().close()
  }

  // ------------------------------------------------------------------
  // 3. Deep Links: ?at= pitch/bearing sync, Legacy ?atlas=spain, Unlocated Back, Missing Case Localization
  // ------------------------------------------------------------------
  {
    const env = await session(browser, { width: 1440, height: 900, tiles: true })
    const { page } = env
    await page.goto(site + '?lang=es&at=2.0,32.0,3.5,45,55&base=map')
    await page.locator('.fa-row').first().waitFor()
    await page.waitForTimeout(500)
    const deepAt = await page.evaluate(() => {
      const btn3d = [...document.querySelectorAll('.fa-ctl button')].find((b) => b.textContent?.trim() === '3D')
      return {
        btn3dPressed: btn3d?.getAttribute('aria-pressed'),
        northTransform: document.querySelector('.fa-north svg')?.style.transform,
        dataBase: document.querySelector('.fa-map')?.getAttribute('data-base'),
      }
    })
    assert.equal(deepAt.btn3dPressed, 'true', 'MapControls 3D button must reflect initial pitch')
    assert.match(deepAt.northTransform || '', /rotate\(-45deg\)/, 'north arrow must reflect initial bearing')
    assert.equal(deepAt.dataBase, 'map')

    // Legacy link migration
    await page.goto(site + '?atlas=spain&lang=es')
    await page.locator('.fa-row').first().waitFor()
    await page.waitForTimeout(600)
    const legacy = await page.evaluate(() => ({
      hasAtlas: new URLSearchParams(location.search).has('atlas'),
      zoom: window.__atlas.map.getZoom(),
    }))
    assert.equal(legacy.hasAtlas, false)
    assert(legacy.zoom > 4)

    // Direct unlocated case -> Back to Atlas restores canvas and globe
    await page.goto(site + '?case=1999_AZ-PHD-Y760_SHIRTTAIL&lang=es')
    await page.locator('.fd-unlocated').waitFor({ timeout: 15000 })
    await page.locator('.fa-backbtn').click()
    await page.locator('.fa-row').first().waitFor({ timeout: 15000 })
    await page.waitForTimeout(500)
    const unlocBack = await page.evaluate(() => {
      const s = document.querySelector('.fa-map').getBoundingClientRect()
      const c = document.querySelector('.fa-map canvas').getBoundingClientRect()
      return { dw: Math.abs(s.width - c.width), dh: Math.abs(s.height - c.height), rows: document.querySelectorAll('.fa-row').length }
    })
    assert(unlocBack.dw <= 1 && unlocBack.dh <= 1 && unlocBack.rows > 0)

    // Missing case error localized in ES and dynamically updated to PT
    await page.goto(site + '?case=does-not-exist-999&lang=es')
    await page.locator('.fa-case-error').waitFor({ timeout: 10000 })
    const errEs = await page.locator('.fa-case-error p').innerText()
    assert.match(errEs, /Esta ficha no existe en el atlas\./)
    await page.locator('.plate-lang').selectOption('pt')
    await page.waitForTimeout(200)
    const errPt = await page.locator('.fa-case-error p').innerText()
    assert.match(errPt, /Este registo não existe no atlas\./)
    assert.deepEqual(env.errors, [])
    report.deepLinks = { deepAt, legacy, unlocBack, errEs, errPt }
    await page.context().close()
  }

  // ------------------------------------------------------------------
  // Opening a link from outside the site defers globe indexing until Back.
  // Catch a premature reset of the pending destination, including the camera in the URL.
  report.directReturns = []
  for (const width of [1360, 390]) {
    const { page, errors } = await session(browser, { width, height: 810, tiles: true })
    for (const [id, lang, at] of [
      ['effis-14935', 'es'],
      ['ourense', 'pt'],
      ['effis-14935', 'es', '-5,44,5,0,0'],
    ]) {
      await page.goto(site + '?case=' + id + '&lang=' + lang + (at ? '&at=' + at : ''))
      await page.locator('.fa-banner').waitFor()
      await page.waitForFunction(() => window.__atlas.map.getPitch() > 45)
      await page.locator('.fa-backbtn').click()
      await page.locator('.fa-bars').first().waitFor({ state: 'attached' })
      await page.waitForFunction(() => !window.__atlas.map.isMoving() && window.__atlas.map.getPitch() < 1)
      const state = await page.evaluate(() => {
        const m = window.__atlas.map
        return { center: m.getCenter().toArray(), zoom: m.getZoom(), bearing: m.getBearing() }
      })
      assert.ok(Math.abs(state.bearing) < 0.1)
      assert.ok(at ? Math.abs(state.zoom - 5) < 0.01 : state.zoom < 3, JSON.stringify(state))
      const target = at ? [-5, 44] : [2, 32]
      state.center.forEach((c, i) => assert.ok(Math.abs(c - target[i]) < 0.01, JSON.stringify(state)))
      const current = new URL(page.url()).searchParams
      assert.equal(current.get('lang'), lang)
      assert.equal(current.has('case'), false)
      assert.ok(Math.abs(Number(current.get('at')?.split(',')[2]) - state.zoom) < 0.01)
      report.directReturns.push({ id, width, ...state })
    }
    assert.deepEqual(errors, [])
    await page.context().close()
  }

  // 4. Search: TRY Hint Focus, Arrow Keys, Evidence Filter Retention, ?q= Popstate, GlobFire #ID
  // ------------------------------------------------------------------
  {
    const env = await session(browser, { width: 1440, height: 900, tiles: true })
    const { page } = env
    await page.goto(site + '?lang=es')
    await page.locator('.fa-row').first().waitFor()
    await page.waitForTimeout(500)

    const input = page.locator('.fa-search input')
    await input.focus()
    await page.locator('.fa-hints button').first().click()
    await page.waitForTimeout(300)
    const hintState = await page.evaluate(() => ({
      value: document.querySelector('.fa-search input')?.value,
      focused: document.activeElement === document.querySelector('.fa-search input'),
      hits: document.querySelectorAll('.fa-hit').length,
    }))
    assert.equal(hintState.value, 'Larouco')
    assert.equal(hintState.focused, true, 'clicking a TRY hint must keep focus on search input')
    assert(hintState.hits > 0)

    // ArrowDown must not move text cursor and must advance aria-selected
    await input.evaluate((el) => el.setSelectionRange(2, 2))
    const beforeSelected = await page.evaluate(() =>
      [...document.querySelectorAll('.fa-hit')].findIndex((b) => b.getAttribute('aria-selected') === 'true'),
    )
    await input.press('ArrowDown')
    const arrowState = await page.evaluate(() => ({
      cursor: document.querySelector('.fa-search input').selectionStart,
      selected: [...document.querySelectorAll('.fa-hit')].findIndex((b) => b.getAttribute('aria-selected') === 'true'),
      count: document.querySelectorAll('.fa-hit').length,
    }))
    assert.equal(arrowState.cursor, 2, 'ArrowDown must call preventDefault and preserve cursor position')
    assert.equal(arrowState.selected, (beforeSelected + 1) % arrowState.count)

    // Changing evidence / minHa filters must NOT wipe user search text
    await page.locator('.ev-row select').selectOption('1')
    await page.waitForTimeout(300)
    await input.fill('Ourense')
    await page.waitForTimeout(250)
    await page.locator('.fa-filters select').nth(1).selectOption('100')
    await page.waitForTimeout(300)
    const keptText = await input.inputValue()
    assert.equal(keptText, 'Ourense', 'changing filters must preserve search text')

    // ?q= via popstate syncs search input
    await move(page, '?q=Monchique&lang=es')
    await page.waitForTimeout(300)
    assert.equal(await input.inputValue(), 'Monchique')

    // Search #7880480 + immediate Enter
    await input.fill('#7880480')
    await input.press('Enter')
    await page.locator('.fa-selected h2').waitFor({ timeout: 10000 })
    assert.equal(await page.locator('.fa-selected h2').textContent(), 'GlobFire #7880480')
    assert.deepEqual(env.errors, [])
    report.search = { hintState, arrowState, keptText }
    await page.context().close()
  }

  // ------------------------------------------------------------------
  // 5. Clusters After History/Filter Rebuild, Hover Tip Edge Clamping & Stale Clearing, Stale Toast, Table Scroll
  // ------------------------------------------------------------------
  {
    const env = await session(browser, { width: 1440, height: 900, tiles: true })
    const { page } = env
    await page.goto(site + '?lang=es')
    await page.locator('.fa-row').first().waitFor()
    await page.waitForTimeout(500)

    // Filter chain -> 3x Back -> cluster click must zoom with ZERO pageerrors
    await page.locator('.fa-country').selectOption('PT')
    await page.waitForTimeout(250)
    await page.locator('.fa-filters select').nth(1).selectOption('1000')
    await page.waitForTimeout(250)
    await page.locator('.fa-bars button').nth(17).click() // 2017
    await page.waitForTimeout(250)
    await page.goBack()
    await page.waitForTimeout(200)
    await page.goBack()
    await page.waitForTimeout(200)
    await page.goBack()
    await page.waitForTimeout(350)

    const cl = await page.evaluate(() => {
      const m = window.__atlas.map
      const f = m.queryRenderedFeatures({ layers: ['replay-cluster'] })[0]
      if (!f) return null
      const p = m.project(f.geometry.coordinates)
      const r = m.getContainer().getBoundingClientRect()
      return { x: r.left + p.x, y: r.top + p.y, z0: m.getZoom() }
    })
    assert(cl, 'replay cluster should be present')
    await page.mouse.click(cl.x, cl.y)
    await page.waitForTimeout(700)
    const z1 = await page.evaluate(() => window.__atlas.map.getZoom())
    assert(z1 > cl.z0 + 0.5, 'cluster click must zoom in even after filter/history rebuild')
    assert.deepEqual(env.errors, [], 'cluster click must not throw unhandled errors')

    // Hover tip near right edge of map flips left and clears on zoom
    await page.goto(site + '?lang=es&at=-7.0,42.4,6.0&layers=replay')
    await page.locator('.fa-row').first().waitFor()
    await page.waitForTimeout(600)
    const pt = await page.evaluate(() => {
      const m = window.__atlas.map
      const f = m.queryRenderedFeatures({ layers: ['replay-point', 'replay-cluster'] })[0]
      if (!f) return null
      const [lon, lat] = f.geometry.coordinates
      const c = m.getContainer()
      const p0 = m.project([lon, lat])
      m.panBy([p0.x - (c.clientWidth - 20), p0.y - 25], { duration: 0 })
      const p1 = m.project([lon, lat])
      const r = c.getBoundingClientRect()
      return { x: r.left + p1.x, y: r.top + p1.y }
    })
    assert(pt)
    await page.mouse.move(pt.x, pt.y)
    await page.locator('.fa-tip').waitFor({ timeout: 5000 })
    const tipCheck = await page.evaluate(() => {
      const t = document.querySelector('.fa-tip').getBoundingClientRect()
      const m = document.querySelector('.fa-map').getBoundingClientRect()
      const k = document.querySelector('.fa-key').getBoundingClientRect()
      return {
        flipped: document.querySelector('.fa-tip').classList.contains('flip-x'),
        width: Math.round(t.width),
        height: Math.round(t.height),
        overlapsKey: t.right > k.left + 1,
        clippedTop: t.top < m.top - 1,
      }
    })
    await page.screenshot({ path: dir + '/02-tip-clamped.jpg', quality: 82 })
    assert.equal(tipCheck.flipped, true)
    assert(tipCheck.width >= 140, 'flipped hover tooltip must not collapse into a narrow column: ' + tipCheck.width)
    assert.equal(tipCheck.overlapsKey, false, 'hover tooltip must not overlap right legend panel')
    assert.equal(tipCheck.clippedTop, false, 'hover tooltip must not clip top edge')
    await page.evaluate(() => window.__atlas.zoomBy(1))
    await page.waitForTimeout(350)
    assert.equal(await page.locator('.fa-tip').count(), 0, 'hover tooltip must clear when map moves/zooms')

    // Desktop table toggle scrolls .fa-list, NOT .fa-key
    await page.locator('.fa-chip.scar').click()
    await page.locator('.fa-chip.expanded').click()
    await page.waitForTimeout(500)
    const beforeScrolls = await page.evaluate(() => {
      const list = document.querySelector('.fa-list')
      const key = document.querySelector('.fa-key')
      list.scrollTop = 260
      key.scrollTop = 180
      return { list: list.scrollTop, key: key.scrollTop }
    })
    assert(beforeScrolls.list > 50, 'list must be scrollable')
    await page.locator('.plate-toggle').click()
    await page.waitForTimeout(200)
    const scrolls = await page.evaluate(() => ({
      list: document.querySelector('.fa-list').scrollTop,
      key: document.querySelector('.fa-key').scrollTop,
    }))
    assert.equal(scrolls.list, 0, 'table toggle must reset .fa-list scrollTop')
    assert.equal(scrolls.key, beforeScrolls.key, 'table toggle must not scroll right .fa-key panel')
    assert.deepEqual(env.errors, [])
    report.globeAndTable = { clusterZoom: [cl.z0, z1], tipCheck, scrolls }
    await page.context().close()

    // Stale loading toast disappears when user hides that layer
    const env2 = await session(browser, { width: 1440, height: 900, tiles: true })
    env2.fault = (path) => (path.includes('effis') ? { ms: 20000 } : null)
    await env2.page.goto(site + '?lang=es&layers=replay,scar')
    await env2.page.locator('.fa-chip.replay').waitFor()
    await env2.page.waitForTimeout(500)
    assert.match(await env2.page.locator('.fa-toast').innerText(), /EFFIS/)
    await env2.page.locator('.fa-chip.scar').click()
    await env2.page.waitForTimeout(300)
    assert.equal(await env2.page.locator('.fa-toast').count(), 0, 'hiding a loading layer must clear its loading toast')
    assert.deepEqual(env2.errors, [])
    await env2.page.context().close()
  }

  // ------------------------------------------------------------------
  // 6. Tablet Years, Responsive Resize (Phone <-> Desktop), 320px Search & Touch Back
  // ------------------------------------------------------------------
  {
    // Tablet 768px with year=2025 & base=map: reset pill must NOT overlap .fa-bars
    const envT = await session(browser, { width: 768, height: 1024, tiles: false })
    await envT.page.goto(site + '?lang=es&base=map&year=2025&layers=replay,scar,event,expanded')
    await envT.page.locator('.fa-row').first().waitFor()
    await envT.page.waitForTimeout(600)
    const tabletYears = await envT.page.evaluate(() => {
      const h = document.querySelector('.fa-years-h').getBoundingClientRect()
      const b = document.querySelector('.fa-bars').getBoundingClientRect()
      const p = document.querySelector('.fa-years-h .fa-pill').getBoundingClientRect()
      return {
        pillRight: Math.round(p.right),
        headerRight: Math.round(h.right),
        barsLeft: Math.round(b.left),
        overlap: p.right > b.left + 1,
      }
    })
    await envT.page.screenshot({ path: dir + '/03-tablet-768-years.jpg', quality: 82 })
    assert.equal(tabletYears.overlap, false, 'tablet Todos los años pill must not overlap histogram bars')
    assert.deepEqual(envT.errors, [])
    await envT.page.context().close()

    // Phone (390) -> Desktop (1440) -> Phone (320) resize + mobile search open/close + landscape (844x390) + touch case Back
    const envP = await session(browser, { width: 390, height: 844, tiles: true })
    const { page } = envP
    await page.goto(site + '?lang=es')
    await page.locator('.fa-sheet').waitFor()
    await page.waitForTimeout(500)

    // Resize phone -> desktop: search input MUST appear
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.waitForTimeout(500)
    const p2d = await page.evaluate(() => ({
      layout: document.documentElement.dataset.layout,
      hasInput: !!document.querySelector('.fa-search input'),
      dw: Math.abs(
        document.querySelector('.fa-map').getBoundingClientRect().width -
          document.querySelector('.fa-map canvas').getBoundingClientRect().width,
      ),
    }))
    await page.screenshot({ path: dir + '/04-phone-to-desktop.jpg', quality: 82 })
    assert.equal(p2d.layout, 'desktop')
    assert.equal(p2d.hasInput, true, 'resizing phone to desktop must restore full search input')
    assert(p2d.dw <= 1)

    // Resize desktop -> phone 320px: search collapses cleanly, zero topbar overflow
    await page.setViewportSize({ width: 320, height: 568 })
    await page.waitForTimeout(500)
    assert.equal(await page.locator('.fa-search input').count(), 0, 'resizing desktop to phone must collapse search bar')
    assert.equal(await page.evaluate(() => document.querySelector('.fa-top').scrollWidth <= innerWidth), true)

    // Expand search on 320px phone -> ZERO topbar overflow, close button works, outside tap collapses
    await page.locator('.fa-top button[aria-label*="Buscar"]').click()
    await page.waitForTimeout(250)
    const exp320 = await page.evaluate(() => ({
      topScrollW: document.querySelector('.fa-top').scrollWidth,
      innerW: innerWidth,
      bodyOverflow: document.documentElement.scrollWidth > innerWidth,
      hasClose: !!document.querySelector('.fa-search-close'),
    }))
    await page.screenshot({ path: dir + '/05-phone-320-search.jpg', quality: 82 })
    assert(exp320.topScrollW <= exp320.innerW, '320px expanded search must not overflow topbar: ' + exp320.topScrollW)
    assert.equal(exp320.bodyOverflow, false)
    assert.equal(exp320.hasClose, true)

    // Outside tap collapses search back to icon and restores .tb-right
    await page.mouse.click(200, 270)
    await page.waitForTimeout(250)
    assert.equal(await page.locator('.fa-search input').count(), 0, 'tapping outside on phone must collapse search')
    assert.equal(await page.locator('.tb-right').isVisible(), true)

    // Explicit close button collapses search and returns focus to search trigger
    await page.locator('.fa-top button[aria-label*="Buscar"]').click()
    await page.waitForTimeout(200)
    await page.locator('.fa-search-close').click()
    await page.waitForTimeout(200)
    assert.equal(await page.locator('.fa-search input').count(), 0)
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Buscar incendios')

    // Phone landscape 844x390 canvas sync
    await page.setViewportSize({ width: 844, height: 390 })
    await page.waitForTimeout(500)
    const land = await page.evaluate(() => {
      const s = document.querySelector('.fa-map').getBoundingClientRect()
      const c = document.querySelector('.fa-map canvas').getBoundingClientRect()
      return {
        layout: document.documentElement.dataset.layout,
        dw: Math.abs(s.width - c.width),
        dh: Math.abs(s.height - c.height),
        overflow: document.documentElement.scrollWidth > innerWidth,
      }
    })
    assert.equal(land.layout, 'phone')
    assert(land.dw <= 1 && land.dh <= 1 && !land.overflow)

    // Phone touch: tap sheet -> tap replay row -> enters case -> Browser Back returns to globe
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(site + '?lang=es&layers=replay,scar')
    await page.locator('.fa-sheet-h').waitFor()
    await page.waitForTimeout(500)
    await page.locator('.fa-sheet-h').tap()
    await page.waitForTimeout(250)
    await page.locator('.fa-row.replay').first().tap()
    await page.locator('.fa-banner').waitFor({ timeout: 15000 })
    await page.waitForTimeout(600)
    await page.goBack()
    await page.locator('.fa-sheet').waitFor({ timeout: 10000 })
    await page.waitForTimeout(700)
    const phoneBack = await page.evaluate(() => ({
      zoom: window.__atlas.map.getZoom(),
      pitch: window.__atlas.map.getPitch(),
      dw: Math.abs(
        document.querySelector('.fa-map').getBoundingClientRect().width -
          document.querySelector('.fa-map canvas').getBoundingClientRect().width,
      ),
    }))
    assert(phoneBack.zoom < 4, 'phone browser Back from case must restore globe zoom, got ' + phoneBack.zoom)
    assert(phoneBack.pitch < 1)
    assert(phoneBack.dw <= 1)
    assert.deepEqual(envP.errors, [])
    report.responsive = { tabletYears, p2d, exp320, land, phoneBack }
    await page.context().close()
  }
} finally {
  await browser.close()
  writeFileSync(dir + '/navigation.json', JSON.stringify(report, null, 2))
}
console.log('navigation.mjs PASS', JSON.stringify(report))
