// Comprehensive Playwright Chrome QA for all TWIN-1..TWIN-15 replay fixes across Larouco and Pinhão (desktop + mobile).
// Usage: node scripts/replay-controls-test.mjs [buildDir] [outDir]
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const buildDir = resolve(process.argv[2] ?? 'dist');
const outDir = resolve(process.argv[3] ?? '../data/cache/neon-original/shots');
mkdirSync(outDir, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.onnx': 'application/octet-stream',
};

function startStaticServer(root) {
  return new Promise((res) => {
    const srv = createServer((req, resp) => {
      let urlPath;
      try { urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]); }
      catch { return resp.writeHead(400).end(); }
      let filePath = join(root, urlPath === '/' ? 'index.html' : urlPath);
      if (!filePath.startsWith(root + sep) || filePath.includes('\0')) return resp.writeHead(404).end();
      if (!existsSync(filePath) || statSync(filePath).isDirectory()) filePath = join(root, 'index.html');
      const st = statSync(filePath);
      const mime = MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
      const range = req.headers.range;
      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        const start = m && m[1] ? parseInt(m[1], 10) : 0;
        const end = m && m[2] ? Math.min(st.size - 1, parseInt(m[2], 10)) : st.size - 1;
        resp.writeHead(206, {
          'Content-Type': mime,
          'Content-Range': `bytes ${start}-${end}/${st.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Access-Control-Allow-Origin': '*',
        });
        createReadStream(filePath, { start, end }).pipe(resp);
        return;
      }
      resp.writeHead(200, { 'Content-Type': mime, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' });
      createReadStream(filePath).pipe(resp);
    });
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      res({ srv, base: `http://127.0.0.1:${addr.port}` });
    });
  });
}

const results = [];
const ok = (id, name, pass, detail = '') => {
  results.push({ id, name, pass: !!pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  [${id}] ${name}${detail ? ' — ' + detail : ''}`);
};

// A Pages build reads a different origin. Use the same byte-range mirror
// as the atlas, including the actual pin, rather than building another app.
const packaged=existsSync(join(buildDir,'data-base.json'))
if(packaged) process.env.ATLAS_DIST=buildDir
const qa=packaged?await import('./qa/mirror.mjs'):null
const {srv,base}=qa?{base:qa.site.slice(0,-1)}:await startStaticServer(buildDir)
const browser = await chromium.launch({
  channel: process.env.CHANNEL ?? 'chrome',
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});

async function openPage(query, viewport = { width: 1440, height: 900 }, initScript = null) {
  const mirrored=qa?await qa.session(browser,{...viewport,motion:true,tiles:true}):null
  const ctx=mirrored?mirrored.page.context():await browser.newContext({viewport})
  const page=mirrored?.page??await ctx.newPage()
  if(mirrored){
    // Exercise the real elevation archive instead of the atlas' flat fixture.
    await page.route(/^https:\/\/(tiles\.openfreemap\.org|s3\.amazonaws\.com)\//,route=>route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}}))
  }
  if(mirrored)await page.route(qa.site+'incidents/*/media/*.mp4',route=>route.fallback({url:qa.pin.base+new URL(route.request().url()).pathname.slice(1)}))

  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()} ${m.location().url}`); });
  if (initScript) await page.addInitScript(initScript);
  await page.goto(`${base}/${query}`);
  await page.waitForFunction(() => window.__scene?.ready && window.__store?.getState().loaded && !window.__store?.getState().loadMsg, null, { timeout: 60000 });
  await page.waitForTimeout(700);
  return { ctx, page, errors };
}

async function closePage(ctx) {
  await ctx.close();
}

// Helper to measure terrain mesh Y span directly from Three.js geometry
const meshYSpan = (page) => page.evaluate(() => {
  const sc = window.__scene;
  const g = sc.innerMesh?.geometry;
  if (!g) return null;
  const p = g.attributes.position;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y < lo) lo = y;
    if (y > hi) hi = y;
  }
  const ringYs = (sc.rings ?? []).map((m) => {
    const rp = m.geometry.attributes.position;
    let rlo = Infinity, rhi = -Infinity;
    for (let i = 0; i < rp.count; i++) { const y = rp.getY(i); if (y < rlo) rlo = y; if (y > rhi) rhi = y; }
    return { lo: rlo, hi: rhi };
  });
  return { lo, hi, span: hi - lo, ringYs };
});

try {
  // =========================================================================
  // 1. LAROUCO DESKTOP: TWIN-1, TWIN-2, TWIN-4, TWIN-5, TWIN-7, TWIN-8, TWIN-9, TWIN-12, TWIN-13, TWIN-14
  // =========================================================================
  {
    const { ctx, page, errors } = await openPage('?incident=larouco-2025-08&nointro', { width: 1440, height: 900 });
    await page.evaluate(() => window.__scene.ringsReady);
    await page.waitForTimeout(300);

    // ---- TWIN-1: Change vs Before in Larouco
    {
      const chgRow = page.locator('.layer', { hasText: 'Change vs Before' });
      const chgCb = chgRow.locator('input[type=checkbox]');
      const initChecked = await chgCb.isChecked();
      const initPct = (await chgRow.locator('.pct').textContent())?.trim();
      const initBeforeU = await page.evaluate(() => window.__scene.uniforms.uArrBefore.value);
      ok('TWIN-1', 'Change vs Before starts inactive when Compare is off', !initChecked && initPct === 'off' && initBeforeU < 0, `checked=${initChecked} pct=${initPct} uArrBefore=${initBeforeU}`);

      await chgCb.click();
      await page.waitForTimeout(250);
      const afterCb = await page.evaluate(() => ({
        cmpOn: window.__store.getState().compare.on,
        before: window.__store.getState().compare.before,
        uArrBefore: window.__scene.uniforms.uArrBefore.value,
        uChangeOp: window.__scene.uniforms.uChangeOp.value,
      }));
      const bannerTxt = await page.locator('.banner').textContent();
      ok('TWIN-1', 'Checking Change vs Before activates Compare + shader uniform + banner', afterCb.cmpOn && afterCb.uArrBefore >= 0 && afterCb.uChangeOp > 0.5 && /BEFORE/.test(bannerTxt ?? ''), JSON.stringify(afterCb));

      // Turn Compare off, then drag slider > 0 to verify slider also activates Compare
      await page.evaluate(() => window.__store.getState().set({ compare: { on: false, before: null } }));
      await page.waitForTimeout(150);
      await chgRow.locator('input[type=range]').fill('0.75');
      await page.waitForTimeout(200);
      const afterSlide = await page.evaluate(() => ({
        cmpOn: window.__store.getState().compare.on,
        uArrBefore: window.__scene.uniforms.uArrBefore.value,
        uChangeOp: window.__scene.uniforms.uChangeOp.value,
      }));
      ok('TWIN-1', 'Dragging Change vs Before slider activates Compare + opacity', afterSlide.cmpOn && afterSlide.uArrBefore >= 0 && Math.abs(afterSlide.uChangeOp - 0.75) < 0.02, JSON.stringify(afterSlide));

      // Reset compare
      await page.evaluate(() => window.__store.getState().set({ compare: { on: false, before: null } }));
      await page.waitForTimeout(150);
    }

    // ---- TWIN-2: Terrain (3D DEM) flattens 3D mesh while keeping scientific DEM readings
    {
      const before = await meshYSpan(page);
      const terCb = page.locator('.layer', { hasText: 'Terrain (3D DEM)' }).locator('input[type=checkbox]');
      await terCb.click();
      await page.waitForTimeout(350);
      const flat = await meshYSpan(page);
      const flatAttr = await page.locator('.attribution').textContent();
      const hoverInfo = await page.evaluate(() => {
        const sc = window.__scene;
        return { elev: sc.elevationAt(0, 0), groundY: sc.groundY(0, 0), uStyleOn: sc.uniforms.uStyleOn.value };
      });
      const ringsNonCoplanar = flat.ringYs.every((r) => r.hi < -0.5);
      ok('TWIN-2', 'Larouco Terrain (3D DEM) off flattens mesh without z-fighting & keeps real DEM elevation',
        before.span > 100 && flat.span < 0.01 && ringsNonCoplanar && hoverInfo.uStyleOn === 0 && hoverInfo.groundY === 0 && hoverInfo.elev > 200 && /DEM flat/.test(flatAttr ?? ''),
        `beforeSpan=${before.span.toFixed(1)} flatSpan=${flat.span.toFixed(3)} elev=${hoverInfo.elev.toFixed(0)} attr=${flatAttr}`);
      await page.screenshot({ path: join(outDir, 'larouco_terrain_flat.png') });

      await terCb.click();
      await page.waitForTimeout(350);
      const restored = await meshYSpan(page);
      const restAttr = await page.locator('.attribution').textContent();
      ok('TWIN-2', 'Larouco Terrain (3D DEM) back on restores full 3D relief',
        Math.abs(restored.span - before.span) < 0.5 && /DEM ×1\.8 vertical/.test(restAttr ?? ''),
        `restoredSpan=${restored.span.toFixed(1)} attr=${restAttr}`);
    }

    // ---- TWIN-4: Burn Severity (dNBR) visible when Burned Area = 0%, bounded by burned scar up to cursor
    {
      // Move to end of fire (t1) with aerial imagery clear, framing the scar
      await page.evaluate(() => {
        const s = window.__store.getState();
        s.setTime(s.t1);
        s.setLayer('burned', 0);
        s.setLayer('severity', 0);
        s.setLayer('active', 0);
        s.setLayer('hotspots', false);
        s.setLayer('ems', false);
        s.setLayer('perimeter', false);
        window.__scene.flyHome();
      });
      await page.waitForTimeout(1600);
      const sampleMap = async () => {
        const buf = await page.locator('.map canvas').screenshot();
        return buf;
      };
      const imgOff = await sampleMap();
      // Enable Burn severity via TopBar Analysis menu (while Burned Area is 0%!)
      await page.locator('.topbar .tb-menu', { hasText: 'Analysis' }).click();
      await page.locator('.menu-pop button', { hasText: 'Burn severity (dNBR)' }).click();
      await page.waitForTimeout(500);
      const imgOn = await sampleMap();
      const sevState = await page.evaluate(() => ({
        uBurnOp: window.__scene.uniforms.uBurnOp.value,
        uSevOp: window.__scene.uniforms.uSevOp.value,
      }));
      const bytesDiff = Buffer.compare(imgOff, imgOn) !== 0;
      // Measure actual pixel delta in browser via 2D canvas decode of screenshots
      const diffPct = await page.evaluate(async ([b64a, b64b]) => {
        const load = (src) => new Promise((r) => { const im = new Image(); im.onload = () => r(im); im.src = 'data:image/png;base64,' + src; });
        const [a, b] = await Promise.all([load(b64a), load(b64b)]);
        const c = document.createElement('canvas'); c.width = a.width; c.height = a.height;
        const x = c.getContext('2d');
        x.drawImage(a, 0, 0); const da = x.getImageData(0, 0, c.width, c.height).data;
        x.drawImage(b, 0, 0); const db = x.getImageData(0, 0, c.width, c.height).data;
        let changed = 0, total = da.length / 4;
        for (let i = 0; i < da.length; i += 4) {
          if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 35) changed++;
        }
        return (changed / total) * 100;
      }, [imgOff.toString('base64'), imgOn.toString('base64')]);
      ok('TWIN-4', 'Burn Severity (dNBR) renders visibly on scar when Burned Area = 0%',
        sevState.uBurnOp === 0 && sevState.uSevOp > 0.8 && bytesDiff && diffPct > 1.5,
        `uBurnOp=${sevState.uBurnOp} uSevOp=${sevState.uSevOp} changedPixels=${diffPct.toFixed(2)}%`);
      await page.screenshot({ path: join(outDir, 'larouco_severity_burn0.png') });

      // Scientific bound check: at t0 (before scar burned), dNBR must NOT paint unburned ground!
      await page.evaluate(() => { const s = window.__store.getState(); s.setTime(s.t0); s.setLayer('severity', 0); });
      await page.waitForTimeout(350);
      const t0Off = await sampleMap();
      await page.evaluate(() => window.__store.getState().setLayer('severity', 0.85));
      await page.waitForTimeout(350);
      const t0On = await sampleMap();
      const t0DiffPct = await page.evaluate(async ([b64a, b64b]) => {
        const load = (src) => new Promise((r) => { const im = new Image(); im.onload = () => r(im); im.src = 'data:image/png;base64,' + src; });
        const [a, b] = await Promise.all([load(b64a), load(b64b)]);
        const c = document.createElement('canvas'); c.width = a.width; c.height = a.height;
        const x = c.getContext('2d');
        x.drawImage(a, 0, 0); const da = x.getImageData(0, 0, c.width, c.height).data;
        x.drawImage(b, 0, 0); const db = x.getImageData(0, 0, c.width, c.height).data;
        let changed = 0, total = da.length / 4;
        for (let i = 0; i < da.length; i += 4) {
          if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 35) changed++;
        }
        return (changed / total) * 100;
      }, [t0Off.toString('base64'), t0On.toString('base64')]);
      ok('TWIN-4', 'Burn Severity respects temporal/scar scientific bounds at t0', t0DiffPct < 0.25, `t0 changedPixels=${t0DiffPct.toFixed(3)}%`);

      // Restore defaults
      await page.evaluate(() => {
        const s = window.__store.getState();
        s.setLayer('burned', 0.95); s.setLayer('severity', 0); s.setLayer('active', 1); s.setLayer('hotspots', true); s.setLayer('ems', true); s.setLayer('perimeter', true);
      });
    }

    // ---- TWIN-7: Keyboard ArrowRight/ArrowLeft + Shift on Larouco
    {
      const tStart = Date.parse('2025-08-16T12:00:00Z');
      await page.evaluate((t) => { window.__store.getState().setTime(t); (document.activeElement)?.blur?.(); }, tStart);
      await page.keyboard.press('ArrowRight');
      const tAfterR = await page.evaluate(() => window.__store.getState().time);
      await page.keyboard.press('Shift+ArrowRight');
      const tAfterSR = await page.evaluate(() => window.__store.getState().time);
      await page.keyboard.press('ArrowLeft');
      const tAfterL = await page.evaluate(() => window.__store.getState().time);
      ok('TWIN-7', 'Larouco ArrowRight/Shift+ArrowRight/ArrowLeft step by 1h / 6h / -1h',
        tAfterR - tStart === 3600000 && tAfterSR - tAfterR === 6 * 3600000 && tAfterL - tAfterSR === -3600000,
        `dR=${(tAfterR - tStart) / 60000}m dSR=${(tAfterSR - tAfterR) / 60000}m dL=${(tAfterL - tAfterSR) / 60000}m`);
    }

    // ---- TWIN-8: Reactive exaggeration & presenting in RightPanel and MapOverlays
    {
      await page.locator('.tabs button', { hasText: 'About' }).click();
      await page.waitForTimeout(150);
      const about1 = await page.locator('.right').textContent();
      const attr1 = await page.locator('.attribution').textContent();
      await page.locator('.topbar .tb-menu', { hasText: 'View' }).click();
      await page.locator('.menu-pop button', { hasText: 'Vertical exaggeration' }).click();
      await page.waitForTimeout(200);
      const about2 = await page.locator('.right').textContent();
      const attr2 = await page.locator('.attribution').textContent();
      ok('TWIN-8', 'Vertical exaggeration updates About panel and DEM attribution reactively',
        /1\.8× vertical exaggeration/.test(about1 ?? '') && /DEM ×1\.8 vertical/.test(attr1 ?? '')
        && /1× vertical exaggeration/.test(about2 ?? '') && /DEM ×1 vertical/.test(attr2 ?? ''),
        `attr1="${attr1?.slice(-20)}" attr2="${attr2?.slice(-18)}"`);

      // Test presenting hides hover tooltip reactively
      await page.evaluate(() => {
        window.__store.getState().set({ hover: { x: 200, y: 200, lon: -7, lat: 42.4, elevation: 900, slope: 15, aspect: 180, inBurned: true, inPerimeter: true }, presenting: false });
      });
      await page.waitForTimeout(100);
      const tipShown = await page.locator('.hovertip').count();
      await page.evaluate(() => window.__store.getState().set({ presenting: true }));
      await page.waitForTimeout(150);
      const tipHidden = await page.locator('.hovertip').count();
      await page.evaluate(() => window.__store.getState().set({ presenting: false, hover: null, exaggeration: 1.8 }));
      await page.waitForTimeout(150);
      ok('TWIN-8', 'Hover tooltip hides reactively when presenting becomes true', tipShown === 1 && tipHidden === 0, `shown=${tipShown} hidden=${tipHidden}`);
      await page.locator('.tabs button', { hasText: 'Layers' }).click();
    }

    // ---- TWIN-9: Sentinel-2 banner before first pass
    {
      await page.evaluate(() => {
        const s = window.__store.getState();
        s.setLayer('satellite', true);
        s.setTime(Date.parse('2025-08-16T14:00:00Z'));
      });
      await page.waitForTimeout(250);
      const pillDuring = await page.locator('.banner .pill.sat').textContent();
      await page.evaluate(() => {
        const s = window.__store.getState();
        const firstT = Date.parse(s.incident.satellite.passes[0].time);
        // Set raw time before first pass (bypasses t0 clamp to test incidents whose first pass is after t0)
        window.__store.setState({ time: firstT - 3600000 });
        window.__scene.setTime(firstT - 3600000);
      });
      await page.waitForTimeout(250);
      const pillBefore = await page.locator('.banner .pill.sat').textContent().catch(() => '');
      const satOnBefore = await page.evaluate(() => window.__scene.uniforms.uSatOn.value);
      ok('TWIN-9', 'Sentinel-2 banner informs user before first pass without draping future imagery',
        /Aug 16\s+11:29 UTC/.test(pillDuring ?? '') && /no pass yet · first pass/.test(pillBefore ?? '') && satOnBefore === 0,
        `during="${pillDuring?.trim()}" before="${pillBefore?.trim()}" uSatOn=${satOnBefore}`);
      await page.evaluate(() => {
        const s = window.__store.getState();
        s.setLayer('satellite', false);
        s.setTime(Date.parse('2025-08-16T14:00:00Z'));
      });
    }

    // ---- TWIN-12: Regional Resources KPIs (airUp at night & standby, personnel matches roster)
    {
      await page.locator('.seg button', { hasText: 'Resources' }).click();
      await page.waitForTimeout(300);
      const checkAt = async (iso) => {
        await page.evaluate((t) => window.__store.getState().setTime(t), Date.parse(iso));
        await page.waitForTimeout(200);
        return page.evaluate(() => {
          const vals = [...document.querySelectorAll('.kpis .v')].map((e) => e.textContent?.trim());
          return { air: vals[0], pers: Number(vals[3]) };
        });
      };
      const day = await checkAt('2025-08-16T14:00:00Z');
      const night = await checkAt('2025-08-16T23:30:00Z');
      const standby = await checkAt('2025-08-26T12:00:00Z');
      ok('TWIN-12', 'Larouco airUp is 6/6 daytime, 0/6 at night, 0/6 on standby',
        day.air === '6/6' && night.air === '0/6' && standby.air === '0/6',
        `day=${day.air} night=${night.air} standby=${standby.air}`);
      ok('TWIN-12', 'Larouco personnel KPI matches REGIONAL_ROSTER sum (52, not 70)',
        day.pers === 52 && night.pers === 52, `day=${day.pers} night=${night.pers}`);
      await page.locator('.seg button', { hasText: 'Incident' }).click();
      await page.waitForTimeout(200);
    }

    // ---- TWIN-14: Event Review Queue interactive Confirm / Dismiss / Undo + pending sync + persistence
    {
      await page.evaluate(() => localStorage.removeItem('fs-review-larouco-2025-08'));
      const overviewBefore = await page.locator('.right').textContent();
      const mOv0 = overviewBefore?.match(/(\d+) to review/);
      const initToReview = mOv0 ? Number(mOv0[1]) : -1;
      await page.locator('.tabs button', { hasText: 'Evidence' }).click();
      await page.waitForTimeout(200);
      const hdr0 = await page.locator('.section-h', { hasText: 'Event Review Queue' }).textContent();
      const initPending = Number(hdr0?.match(/(\d+) pending/)?.[1] ?? -1);

      await page.locator('.alert-card button', { hasText: 'Confirm' }).first().click();
      await page.waitForTimeout(150);
      await page.locator('.alert-card button', { hasText: 'Dismiss' }).first().click();
      await page.waitForTimeout(150);
      const hdr1 = await page.locator('.section-h', { hasText: 'Event Review Queue' }).textContent();
      const afterPending = Number(hdr1?.match(/(\d+) pending/)?.[1] ?? -1);
      const confirmedTags = await page.locator('.alert-card .tag.confirmed').count();
      const dismissedTags = await page.locator('.alert-card .tag.dismissed').count();

      await page.locator('.tabs button', { hasText: 'Layers' }).click();
      await page.waitForTimeout(150);
      const overviewAfter = await page.locator('.right').textContent();
      const afterToReview = Number(overviewAfter?.match(/(\d+) to review/)?.[1] ?? -1);
      const storedReviews = await page.evaluate(() => JSON.parse(localStorage.getItem('fs-review-larouco-2025-08') ?? '{}'));
      ok('TWIN-14', 'Event Review Queue Confirm/Dismiss updates pending count, Overview count, and localStorage',
        initPending > 2 && initPending === initToReview && afterPending === initPending - 2 && afterToReview === initPending - 2
        && confirmedTags === 1 && dismissedTags === 1 && Object.keys(storedReviews).length === 2,
        `init=${initPending} after=${afterPending} ov=${afterToReview} stored=${JSON.stringify(storedReviews)}`);

      // Undo both
      await page.locator('.tabs button', { hasText: 'Evidence' }).click();
      await page.waitForTimeout(150);
      await page.locator('.alert-card button', { hasText: 'Undo' }).first().click();
      await page.locator('.alert-card button', { hasText: 'Undo' }).first().click();
      await page.waitForTimeout(150);
      const hdr2 = await page.locator('.section-h', { hasText: 'Event Review Queue' }).textContent();
      const undoPending = Number(hdr2?.match(/(\d+) pending/)?.[1] ?? -1);
      ok('TWIN-14', 'Event Review Queue Undo restores pending count', undoPending === initPending, `restored=${undoPending}`);
      await page.locator('.tabs button', { hasText: 'Layers' }).click();
    }

    // ---- TWIN-13: Presenter tour on Larouco (imagery preserved, Prev disabled at 0, l-events selects event)
    {
      const imgBefore = await page.evaluate(() => window.__store.getState().layers.imagery);
      await page.locator('.topbar .tb-tour').click();
      await page.waitForSelector('.pz-bar');
      await page.waitForTimeout(300);
      const prevDisabled0 = await page.locator('.pz-bar button[aria-label="Previous chapter"]').isDisabled();
      const imgInTour = await page.evaluate(() => window.__store.getState().layers.imagery);

      await page.locator('.pz-bar button.pp').click();
      await page.waitForTimeout(250);
      const prevDisabled1 = await page.locator('.pz-bar button[aria-label="Previous chapter"]').isDisabled();

      // Jump to l-events dot (title="Key Events")
      await page.locator('.pz-dots i[title="Key Events"]').click();
      await page.waitForTimeout(1400);
      const evSelected = await page.evaluate(() => {
        const s = window.__store.getState();
        const ev = s.events.find((e) => e.event_id === s.selectedEventId);
        return { id: s.selectedEventId, title: ev?.title, img: s.layers.imagery };
      });
      await page.locator('.pz-bar button[title="Exit (Esc)"]').click();
      await page.waitForTimeout(250);
      const imgAfterExit = await page.evaluate(() => window.__store.getState().layers.imagery);
      ok('TWIN-13', 'Larouco Presenter keeps imagery=0.6, disables Previous on step 0, selects Key Event, restores on exit',
        Math.abs(imgBefore - 0.6) < 0.01 && prevDisabled0 && !prevDisabled1 && Math.abs(imgInTour - 0.6) < 0.01
        && !!evSelected.id && /fast run/i.test(evSelected.title ?? '') && Math.abs(imgAfterExit - 0.6) < 0.01,
        `prev0=${prevDisabled0} prev1=${prevDisabled1} imgIn=${imgInTour} imgOut=${imgAfterExit} ev=${evSelected.id} (${evSelected.title})`);
    }

    // ---- TWIN-5: Share URL serialization & full roundtrip in fresh page
    let sharedUrl = '';
    {
      await page.evaluate(() => {
        window.__copied = '';
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: async (txt) => { window.__copied = txt; } },
        });
        const s = window.__store.getState();
        const tNow = Date.parse('2025-08-18T12:00:00Z');
        const tBefore = Date.parse('2025-08-16T12:00:00Z');
        s.setTime(tNow);
        s.set({
          compare: { on: true, before: tBefore },
          exaggeration: 1,
          layers: {
            ...s.layers,
            severity: 0.85, isochrones: true, ems: false, realSun: false, terrain: false,
            burned: 0.25, imagery: 0.8, active: 0.5, change: 0.9,
          },
        });
      });
      await page.waitForTimeout(300);
      await page.locator('.topbar .tb-menu', { hasText: 'Share' }).click();
      await page.waitForTimeout(200);
      sharedUrl = await page.evaluate(() => window.__copied);
      const hasParams = ['cmp=', 'sev=0.85', 'iso=1', 'ems=0', 'sun=0', 'ter=0', 'exag=1', 'burn=0.25', 'img=0.8', 'act=0.5', 'chg=0.9'].every((p) => sharedUrl.includes(p));
      ok('TWIN-5', 'Share URL serializes compare, severity, isochrones, ems, realSun, terrain, exaggeration & opacities', hasParams, sharedUrl.replace(base, ''));
    }

    ok('LAROUCO-ERR', 'Larouco desktop run had zero console/page errors', errors.length === 0, errors.join(' | '));
    await closePage(ctx);

    // Reopen the exact shared URL in a fresh browser context and verify full restoration!
    if (sharedUrl) {
      const q = sharedUrl.slice(sharedUrl.indexOf('?'));
      const { ctx: ctx2, page: page2, errors: err2 } = await openPage(q, { width: 1440, height: 900 });
      const restored = await page2.evaluate(() => {
        const s = window.__store.getState(), u = window.__scene.uniforms;
        return {
          cmpOn: s.compare.on,
          cmpBefore: s.compare.before,
          sev: s.layers.severity, iso: s.layers.isochrones, ems: s.layers.ems, sun: s.layers.realSun, ter: s.layers.terrain,
          burn: s.layers.burned, img: s.layers.imagery, act: s.layers.active, chg: s.layers.change,
          exag: s.exaggeration,
          uArrBefore: u.uArrBefore.value, uSevOp: u.uSevOp.value, uIsoOp: u.uIsoOp.value,
          uBurnOp: u.uBurnOp.value, uImageryMix: u.uImageryMix.value, uFireOp: u.uFireOp.value, uChangeOp: u.uChangeOp.value, uStyleOn: u.uStyleOn.value,
          sceneExag: window.__scene.exaggeration,
        };
      });
      const flatAfterShare = await meshYSpan(page2);
      const passRestore = restored.cmpOn && restored.uArrBefore >= 0
        && Math.abs(restored.sev - 0.85) < 0.01 && Math.abs(restored.uSevOp - 0.85) < 0.01
        && restored.iso === true && restored.uIsoOp === 1
        && restored.ems === false && restored.sun === false && restored.ter === false && restored.uStyleOn === 0
        && Math.abs(restored.exag - 1) < 0.01 && Math.abs(restored.sceneExag - 1) < 0.01
        && Math.abs(restored.burn - 0.25) < 0.01 && Math.abs(restored.uBurnOp - 0.25) < 0.01
        && Math.abs(restored.img - 0.8) < 0.01 && Math.abs(restored.uImageryMix - 0.8) < 0.01
        && Math.abs(restored.act - 0.5) < 0.01 && Math.abs(restored.uFireOp - 0.5) < 0.01
        && Math.abs(restored.chg - 0.9) < 0.01 && Math.abs(restored.uChangeOp - 0.9) < 0.01
        && flatAfterShare.span < 0.01;
      ok('TWIN-5', 'Opening Share URL restores all store state, uniforms, and flattened terrain in fresh page', passRestore && err2.length === 0, JSON.stringify(restored));
      await closePage(ctx2);
    }
  }

  // =========================================================================
  // 2. PINHÃO DESKTOP: TWIN-2, TWIN-3, TWIN-6, TWIN-7, TWIN-11, TWIN-12, TWIN-15
  // =========================================================================
  {
    const roCounterScript = () => {
      window.__roCount = 0;
      const Orig = window.ResizeObserver;
      window.ResizeObserver = class extends Orig {
        constructor(cb) { super(cb); window.__roCount++; }
      };
    };
    const { ctx, page, errors } = await openPage('?incident=pinhao-2019-03-01&nointro', { width: 1440, height: 1080 }, roCounterScript);

    // ---- TWIN-11: SpreadWindCard ResizeObserver does NOT recreate on playback renders
    {
      await page.waitForSelector('.spread-card', { timeout: 10000 });
      await page.waitForTimeout(400);
      const ro0 = await page.evaluate(() => window.__roCount);
      await page.evaluate(() => window.__store.getState().set({ playing: true, speed: 8 }));
      await page.waitForTimeout(2600); // > 2s qt ticks during playback
      await page.evaluate(() => window.__store.getState().set({ playing: false }));
      const ro1 = await page.evaluate(() => window.__roCount);
      ok('TWIN-11', 'SpreadWindCard ResizeObserver is not recreated on timeline playback renders', ro1 === ro0, `roBefore=${ro0} roAfter=${ro1}`);
    }

    // ---- TWIN-2 on Pinhão: Terrain flattens AND real UAV-01 keeps positive AGL altitude
    {
      const before = await meshYSpan(page);
      const terCb = page.locator('.layer', { hasText: 'Terrain (3D DEM)' }).locator('input[type=checkbox]');
      await terCb.click();
      await page.waitForTimeout(350);
      const flat = await meshYSpan(page);
      const droneY = await page.evaluate(() => window.__scene.drone?.position.y ?? 0);
      ok('TWIN-2', 'Pinhão Terrain (3D DEM) off flattens mesh while keeping UAV-01 airborne above flat ground',
        before.span > 20 && flat.span < 0.01 && droneY > 10, `beforeSpan=${before.span.toFixed(1)} flatSpan=${flat.span.toFixed(3)} droneY=${droneY.toFixed(1)}`);
      await terCb.click();
      await page.waitForTimeout(300);
    }

    // ---- TWIN-3: Ground Truth checkbox + TopBar Analysis menu disabled when hasGT === false
    {
      const gtCb = page.locator('.layer', { hasText: 'Ground Truth' }).locator('input[type=checkbox]');
      const enabledWithGT = !(await gtCb.isDisabled());
      // Remove ground_truth_burned features to simulate source without GT
      const savedFeats = await page.evaluate(() => {
        const s = window.__store.getState();
        window.__savedFeatures = s.features;
        s.set({ features: s.features.filter((f) => f.properties.classification !== 'ground_truth_burned') });
        s.setLayer('groundTruth', false);
        return s.features.length;
      });
      await page.waitForTimeout(200);
      const disabledNoGT = await gtCb.isDisabled();
      const gtPct = (await page.locator('.layer', { hasText: 'Ground Truth' }).locator('.pct').textContent())?.trim();
      await page.locator('.topbar .tb-menu', { hasText: 'Analysis' }).click();
      const menuBtn = page.locator('.menu-pop button', { hasText: 'Ground-truth masks' });
      const menuDisabled = await menuBtn.isDisabled();
      const menuTxt = await menuBtn.textContent();
      await page.keyboard.press('Escape');
      // Restore GT features
      await page.evaluate(() => { window.__store.getState().set({ features: window.__savedFeatures }); });
      await page.waitForTimeout(150);
      ok('TWIN-3', 'Ground Truth checkbox & TopBar Analysis item disabled with n/a when hasGT=false',
        enabledWithGT && disabledNoGT && gtPct === 'n/a' && menuDisabled && /n\/a/.test(menuTxt ?? ''),
        `enabledWithGT=${enabledWithGT} disabledNoGT=${disabledNoGT} menuDisabled=${menuDisabled} saved=${savedFeats}`);
    }

    // ---- TWIN-7 on Pinhão: ArrowRight steps 8s, Shift+ArrowRight steps 60s
    {
      const tStart = await page.evaluate(() => { const s = window.__store.getState(); const t = s.t0 + 120000; s.setTime(t); (document.activeElement)?.blur?.(); return t; });
      await page.keyboard.press('ArrowRight');
      const tR = await page.evaluate(() => window.__store.getState().time);
      await page.keyboard.press('Shift+ArrowRight');
      const tSR = await page.evaluate(() => window.__store.getState().time);
      ok('TWIN-7', 'Pinhão ArrowRight / Shift+ArrowRight step by 8s / 60s',
        tR - tStart === 8000 && tSR - tR === 60000, `dR=${(tR - tStart) / 1000}s dSR=${(tSR - tR) / 1000}s`);
    }

    // ---- TWIN-6 & TWIN-15: Drone selection, localVideo clearing, citations, LocalFeed close, UAV-01 Go to drone
    {
      await page.locator('.seg button', { hasText: 'Drones' }).click();
      await page.waitForTimeout(300);

      // TWIN-15: UAV-01 button reads "Go to drone", FT-02 reads "Follow" / "Stop follow"
      const uavBtn = await page.locator('.right .btn-dark').textContent();
      await page.locator('.fleet-row', { hasText: 'FT-02' }).click();
      await page.waitForTimeout(250);
      const simBtn0 = await page.locator('.right .btn-dark').textContent();
      await page.locator('.right .btn-dark').click();
      await page.waitForTimeout(200);
      const simBtn1 = await page.locator('.right .btn-dark').textContent();
      const simPressed = await page.locator('.right .btn-dark').getAttribute('aria-pressed');
      await page.locator('.right .btn-dark').click();
      await page.waitForTimeout(150);
      ok('TWIN-15', 'UAV-01 uses "Go to drone" (stationary hover) while FT-02 toggles Follow / Stop follow',
        uavBtn?.trim() === 'Go to drone' && simBtn0?.trim() === 'Follow' && simBtn1?.trim() === 'Stop follow' && simPressed === 'true',
        `uav="${uavBtn}" sim0="${simBtn0}" sim1="${simBtn1}" pressed=${simPressed}`);

      // TWIN-6a: Open localVideo (using real mp4 bytes so <video> loads cleanly), then select FT-03 in DronePanel
      const openMockLocal = () => page.evaluate(async () => {
        if (!window.__mockVidBuf) {
          const r = await fetch('/incidents/pinhao-2019-03-01/media/drone_replay_01.mp4', { headers: { Range: 'bytes=0-262143' } });
          window.__mockVidBuf = await r.arrayBuffer();
        }
        const url = URL.createObjectURL(new Blob([window.__mockVidBuf], { type: 'video/mp4' }));
        window.__store.getState().set({ localVideo: { url, name: 'field-test.mp4' }, feedOpen: true });
      });
      await openMockLocal();
      await page.waitForSelector('.feed.local');
      await page.locator('.fleet-row', { hasText: 'FT-03' }).click();
      await page.waitForTimeout(250);
      const afterSimClick = await page.evaluate(() => ({ local: window.__store.getState().localVideo, unit: window.__store.getState().selectedUnitId, hasCanvas: !!document.querySelector('.feed canvas'), hasLocal: !!document.querySelector('.feed.local') }));
      ok('TWIN-6', 'Selecting sim drone in DronePanel clears localVideo and shows SimFeed',
        afterSimClick.local === null && afterSimClick.unit === 'FT-03' && afterSimClick.hasCanvas && !afterSimClick.hasLocal, JSON.stringify(afterSimClick));

      // TWIN-6b: Open localVideo, then select UAV-01 in DronePanel -> clears localVideo and opens RealFeed
      await openMockLocal();
      await page.waitForSelector('.feed.local');
      await page.locator('.fleet-row', { hasText: 'UAV-01' }).click();
      await page.waitForTimeout(250);
      const afterRealClick = await page.evaluate(() => ({ local: window.__store.getState().localVideo, unit: window.__store.getState().selectedUnitId, hasVid: !!document.querySelector('.feed video'), hasLocal: !!document.querySelector('.feed.local') }));
      ok('TWIN-6', 'Selecting UAV-01 in DronePanel clears localVideo and shows RealFeed',
        afterRealClick.local === null && afterRealClick.unit === null && afterRealClick.hasVid && !afterRealClick.hasLocal, JSON.stringify(afterRealClick));

      // TWIN-6c: With FT-03 selected AND localVideo open, clicking an analyst citation opens RealFeed (clears localVideo + selectedUnitId)
      await page.locator('.fleet-row', { hasText: 'FT-03' }).click();
      await openMockLocal();
      await page.waitForSelector('.feed.local');
      await page.locator('.topbar .tb-menu', { hasText: 'Analysis' }).click();
      await page.locator('.menu-pop button', { hasText: 'Ask the incident analyst' }).click();
      await page.waitForTimeout(200);
      await page.locator('.suggest button').first().click();
      await page.waitForSelector('.msg.bot .cite', { timeout: 10000 });
      await page.locator('.msg.bot .cite').first().click();
      await page.waitForTimeout(300);
      const afterCite = await page.evaluate(() => ({
        local: window.__store.getState().localVideo,
        unit: window.__store.getState().selectedUnitId,
        feedOpen: window.__store.getState().feedOpen,
        hasRealVid: !!document.querySelector('.feed:not(.local) video'),
        hasLocal: !!document.querySelector('.feed.local'),
      }));
      ok('TWIN-6', 'Analyst citation clears localVideo and selectedUnitId, opening RealFeed',
        afterCite.local === null && afterCite.unit === null && afterCite.feedOpen && afterCite.hasRealVid && !afterCite.hasLocal, JSON.stringify(afterCite));

      // TWIN-6e: 3D drone/unit click callbacks in SceneView also clear localVideo
      await openMockLocal();
      await page.waitForSelector('.feed.local');
      await page.evaluate(() => window.__scene.cb.onDroneClick?.('drone_replay_01'));
      await page.waitForTimeout(200);
      const after3dDrone = await page.evaluate(() => ({ local: window.__store.getState().localVideo, unit: window.__store.getState().selectedUnitId, hasReal: !!document.querySelector('.feed:not(.local) video') }));
      await openMockLocal();
      await page.waitForSelector('.feed.local');
      await page.evaluate(() => window.__scene.cb.onUnitClick?.('FT-02'));
      await page.waitForTimeout(200);
      const after3dUnit = await page.evaluate(() => ({ local: window.__store.getState().localVideo, unit: window.__store.getState().selectedUnitId, hasSim: !!document.querySelector('.feed canvas') }));
      ok('TWIN-6', '3D drone and unit clicks clear localVideo and switch feeds cleanly',
        after3dDrone.local === null && after3dDrone.unit === null && after3dDrone.hasReal
        && after3dUnit.local === null && after3dUnit.unit === 'FT-02' && after3dUnit.hasSim,
        JSON.stringify({ after3dDrone, after3dUnit }));

      // TWIN-6d: Closing LocalFeed sets feedOpen: false (does not reopen RealFeed/SimFeed)
      await openMockLocal();
      await page.waitForSelector('.feed.local');
      await page.locator('.feed.local button[aria-label="Close the video file"]').click();
      await page.waitForTimeout(200);
      const afterCloseLocal = await page.evaluate(() => ({
        local: window.__store.getState().localVideo,
        feedOpen: window.__store.getState().feedOpen,
        feedCount: document.querySelectorAll('.feed').length,
      }));
      ok('TWIN-6', 'Closing LocalFeed closes the camera window completely (feedOpen=false)',
        afterCloseLocal.local === null && afterCloseLocal.feedOpen === false && afterCloseLocal.feedCount === 0, JSON.stringify(afterCloseLocal));
    }

    // ---- TWIN-12 on Pinhão: personnel KPI equals 70 (site roster)
    {
      await page.locator('.seg button', { hasText: 'Resources' }).click();
      await page.evaluate(() => { const s = window.__store.getState(); s.setTime(s.t0 + 300000); });
      await page.waitForTimeout(200);
      const pinPers = await page.evaluate(() => Number([...document.querySelectorAll('.kpis .v')][3]?.textContent?.trim()));
      ok('TWIN-12', 'Pinhão personnel KPI matches site roster sum (70)', pinPers === 70, `pers=${pinPers}`);
    }

    // ---- Cross-origin check on RealFeed video
    {
      await page.locator('.seg button', { hasText: 'Drones' }).click();
      await page.waitForTimeout(250);
      const xOrigin = await page.locator('.feed video').getAttribute('crossorigin');
      ok('CORS-KEEP', 'RealFeed video preserves crossOrigin="anonymous"', xOrigin === 'anonymous', `crossorigin=${xOrigin}`);
    }

    ok('PINHAO-ERR', 'Pinhão desktop run had zero console/page errors', errors.length === 0, errors.join(' | '));
    await closePage(ctx);
  }

  // =========================================================================
  // 3. MOBILE (390x844): TWIN-10, TWIN-3 (mobile menu), TWIN-13 (mobile l-events)
  // =========================================================================
  {
    const { ctx, page, errors } = await openPage('?incident=larouco-2025-08&nointro', { width: 390, height: 844 });

    // TWIN-10a: the atlas, not a second two-item catalogue, is the switcher.
    await page.locator('.pb-menu').click();
    await page.waitForSelector('.phone-menu');
    ok('TWIN-10', 'Mobile menu offers current record and the full atlas',
      await page.locator('.phone-menu button[role="menuitemradio"]').count() === 0 &&
      await page.getByRole('menuitem', {name:'Open the atlas record'}).isVisible() &&
      await page.getByRole('menuitem', {name:'Browse all fires'}).isVisible());
    await page.screenshot({ path: join(outDir, 'mobile_menu_larouco.png') });

    // TWIN-10b: "About this demo" opens sheet to About tab even when panel was already 'notes' or coming from Drones mode
    await page.locator('.phone-menu button', { hasText: 'About this demo' }).click();
    await page.waitForTimeout(250);
    const open1 = await page.locator('.sheet.open .sheet-body.tab-about').count();
    // Collapse sheet while panel is STILL 'notes', then reopen via "About this demo"
    await page.locator('.sheet-handle').click();
    await page.waitForTimeout(200);
    await page.locator('.pb-menu').click();
    await page.locator('.phone-menu button', { hasText: 'About this demo' }).click();
    await page.waitForTimeout(250);
    const open2 = await page.locator('.sheet.open .sheet-body.tab-about').count();
    // Switch to Drones mode (panel is still 'notes'), then click "About this demo"
    await page.locator('.phone-bar .seg button[aria-label="Drones"]').click();
    await page.waitForTimeout(200);
    await page.locator('.pb-menu').click();
    await page.locator('.phone-menu button', { hasText: 'About this demo' }).click();
    await page.waitForTimeout(250);
    const open3 = await page.locator('.sheet.open .sheet-body.tab-about').count();
    ok('TWIN-10', 'Mobile "About this demo" opens About sheet from fresh, collapsed-same-panel, and Drones mode',
      open1 === 1 && open2 === 1 && open3 === 1, `open1=${open1} open2=${open2} open3=${open3}`);

    // TWIN-10c: Mobile Share updates history & notifies on clipboard failure and success
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } });
      window.__store.getState().setLayer('severity', 0.85);
    });
    await page.locator('.pb-menu').click();
    await page.locator('.phone-menu button', { hasText: 'Share this view' }).click();
    await page.waitForTimeout(250);
    const failToast = await page.locator('.toast').textContent().catch(() => '');
    const urlUpdated = await page.evaluate(() => location.search.includes('sev=0.85'));
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } });
    });
    await page.locator('.pb-menu').click();
    await page.locator('.phone-menu button', { hasText: 'Share this view' }).click();
    await page.waitForTimeout(250);
    const okToast = await page.locator('.toast').textContent().catch(() => '');
    ok('TWIN-10', 'Mobile Share updates history and notifies on both failure and success',
      urlUpdated && /Copy failed/.test(failToast ?? '') && /Link copied/.test(okToast ?? ''),
      `urlUpdated=${urlUpdated} failToast="${failToast}" okToast="${okToast}"`);

    // TWIN-13 on Mobile: l-events selects event even when .events DOM is hidden
    await page.locator('.pb-menu').click();
    await page.locator('.phone-menu button', { hasText: 'Guided tour' }).click();
    await page.waitForSelector('.pz-bar');
    await page.locator('.pz-dots i[title="Key Events"]').click();
    await page.waitForTimeout(1400);
    const mobEv = await page.evaluate(() => {
      const s = window.__store.getState();
      const ev = s.events.find((e) => e.event_id === s.selectedEventId);
      return { id: s.selectedEventId, title: ev?.title };
    });
    await page.locator('.pz-bar button[title="Exit (Esc)"]').click();
    await page.waitForTimeout(200);
    ok('TWIN-13', 'Mobile Presenter l-events step selects Key Event without hidden .events DOM', !!mobEv.id && /fast run/i.test(mobEv.title ?? ''), JSON.stringify(mobEv));

    // Fixed tile inputs isolate navigation from live providers and rate limits.
    if(!qa)await page.route(/^https:\/\//, route => route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } }));
    await page.locator('.pb-menu').click();
    await page.getByRole('menuitem', {name:'Open the atlas record'}).click();
    await page.waitForURL('**/?case=larouco-2025-08');
    await page.locator('.fa-case-title').getByText(/Larouco/).waitFor();
    ok('TWIN-10', 'Mobile replay leads to its shared atlas record', !new URL(page.url()).searchParams.has('incident'));
    await page.goto(base + '/?incident=pinhao-2019-03-01&nointro');
    await page.waitForFunction(() => window.__scene?.ready && window.__store?.getState().loaded && !window.__store?.getState().loadMsg, null, { timeout: 60000 });
    await page.waitForTimeout(500);
    const switchedId = await page.evaluate(() => window.__store.getState().incident?.id);
    ok('TWIN-10', 'Direct Pinhão flight link still opens', switchedId === 'pinhao-2019-03-01', `id=${switchedId}`);

    // TWIN-3 on Mobile: Ground-truth masks disabled when hasGT=false
    await page.evaluate(() => {
      const s = window.__store.getState();
      s.set({ features: s.features.filter((f) => f.properties.classification !== 'ground_truth_burned') });
    });
    await page.locator('.pb-menu').click();
    const mobGtBtn = page.locator('.phone-menu button', { hasText: 'Ground-truth masks' });
    const mobGtDis = await mobGtBtn.isDisabled();
    const mobGtTxt = await mobGtBtn.textContent();
    ok('TWIN-3', 'Mobile menu disables Ground-truth masks with n/a when hasGT=false', mobGtDis && /n\/a/.test(mobGtTxt ?? ''), `disabled=${mobGtDis} text="${mobGtTxt}"`);

    ok('MOBILE-ERR', 'Mobile Larouco+Pinhão run had zero console/page errors', errors.length === 0, errors.join(' | '));
    await closePage(ctx);
  }
} finally {
  await browser.close();
  srv?.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.error('Failed checks:', failed);
// Chrome helper processes can keep the original output pipes open after teardown.
await Promise.all([process.stdout, process.stderr].map((stream) => new Promise((done) => stream.write('', done))));
process.exit(failed.length ? 1 : 0);
