import { sceneCredits } from '../lib/portugal';
import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { qt, useStore } from '../state/store';
import { sceneRef } from '../scene/SceneView';
import { aspectName, formatLat, formatLon } from '../scene/geo';
import { fmtClock, fmtArea, fmtWhen } from '../lib/format';

const SEVERITY = ['', 'Unburned', 'Low', 'Moderate-low', 'Moderate-high', 'High'];
import { Icon } from './Icon';
import { getLayout, useLayout } from '../lib/layout';

function niceScale(mpp: number) {
  const target = mpp * 90;
  const pow = 10 ** Math.floor(Math.log10(target));
  const n = [1, 2, 2.5, 5, 10].map((k) => k * pow).reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
  return { m: n, px: n / mpp };
}
const fmtM = (m: number) => (m >= 1000 ? `${m / 1000} km` : `${m} m`);
const fmtAgo = (ms: number) => (ms >= 48 * 3600e3 ? `${Math.round(ms / 86400e3)} days` : `${Math.round(ms / 3600e3)} h`);

/** Full-screen the map pane (its overlays and the drone camera come along); Safari needs the webkit prefix. */
export function toggleFullscreen() {
  const d = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
  const map = document.querySelector('.map') as (HTMLElement & { webkitRequestFullscreen?: () => void }) | null;
  if (d.fullscreenElement || d.webkitFullscreenElement) { (d.exitFullscreen ?? d.webkitExitFullscreen)?.call(d); return; }
  if (!map) return;
  const req = map.requestFullscreen?.bind(map) ?? map.webkitRequestFullscreen?.bind(map);
  if (!req) { useStore.getState().notify('Full screen is not available in this browser'); return; }
  Promise.resolve(req()).catch(() => useStore.getState().notify('Full screen was blocked by the browser'));
}

export function MapOverlays() {
  const {missing,archive,ortho}=useStore(s=>s.mapStatus);
  const [retrying,setRetrying]=useState(false);
  const { cam, view, set, hover, loadMsg, loadError, loaded, compare, time, features, layers, incident, scenario, feedOpen, exaggeration, presenting } = useStore(useShallow((s) => ({ cam: s.cam, view: s.view, set: s.set, hover: s.hover, loadMsg: s.loadMsg, loadError: s.loadError, loaded: s.loaded, compare: s.compare, time: s.compare.on ? s.time : 0, features: s.features, layers: s.layers, incident: s.incident, scenario: s.scenario, feedOpen: s.feedOpen, exaggeration: s.exaggeration, presenting: s.presenting })));
  const phone = useLayout() === 'phone';
  const [attrOpen, setAttrOpen] = useState(false);
  // how much of the map's bottom-right the controls take (they move with the drawer and the phone sheet)
  const ctl = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ctl.current, map = el?.parentElement;
    if (!el || !map) return;
    const upd = () => {
      const r = el.getBoundingClientRect(), m = map.getBoundingClientRect(), reserve = Math.max(0, Math.round(m.right - r.left));
      map.style.setProperty('--ctl-reserve', `${reserve}px`);
      map.style.setProperty('--ctl-right', `${Math.max(0, Math.round(m.right - r.right))}px`);
      // too narrow beside the controls (tablet with the drawer open): the credits take the row above them instead
      map.classList.toggle('attr-stack', getLayout() !== 'phone' && m.width - reserve < 260);
    };
    upd();
    const ro = new ResizeObserver(upd); ro.observe(el); ro.observe(map);
    const mo = new MutationObserver(upd); mo.observe(map, { attributes: true, attributeFilter: ['class'] });
    el.addEventListener('transitionend', upd); map.addEventListener('transitionend', upd);
    return () => { ro.disconnect(); mo.disconnect(); el.removeEventListener('transitionend', upd); map.removeEventListener('transitionend', upd); };
  }, []);
  const sc = niceScale(cam.metersPerPx || 1);
  const frames = useStore((s) => s.timeline?.frames);
  const regional = incident?.scale === 'regional';
  // the Sentinel-2 pass draped now: the latest one taken before the cursor (-1 = before first pass, -2 = hidden)
  const visiblePass = useStore(s=>s.visiblePass);
  const satIdx = useStore((s) => {
    const ps = s.incident?.satellite?.passes;
    if (!ps?.length || !s.layers.satellite) return -2;
    let k = -1;
    for (let i = 0; i < ps.length; i++) if (Date.parse(ps[i].time) <= s.time) k = i;
    return k;
  });
  const satPasses = incident?.satellite?.passes;
  const satPass = satIdx >= 0 ? satPasses?.[satIdx] ?? null : null;
  const firstSatPass = satIdx === -1 ? satPasses?.[0] ?? null : null;
  const nowM = useStore((s) => qt(s.time, 60e3));
  const burnedAt = (t: number) => {
    if (regional) { let v: number | null = null; for (const f of frames ?? []) { if (Date.parse(f.timestamp) <= t) v = f.burned_area_m2.value; else break; } return v; }
    let best: number | null = null, bt = -Infinity;
    for (const f of features) if (f.properties.classification === 'burned_area') { const ft = Date.parse(f.properties.timestamp); if (ft <= t && ft > bt) { bt = ft; best = f.properties.area_m2 ?? null; } }
    return best;
  };
  const delta = compare.on && compare.before != null ? (burnedAt(time) ?? 0) - (burnedAt(compare.before) ?? 0) : null;
  const da = fmtArea(delta);

  return (
    <>
      <div className={'loading' + (loaded && !loadMsg ? ' done' : '')}>
        <div style={{ textAlign: 'center' }}>
          {loadError ? <div className="err">Failed to load: {loadError} <button onClick={()=>location.reload()}>Reload replay</button></div> : <><div className="sp" /><div>{loadMsg || 'Loading'}…</div></>}
        </div>
      </div>

      {missing.length>0 && <div className="map-degraded" role="status">
        <span>Unavailable · {missing.join(' · ')}</span>
        <button disabled={retrying} onClick={async()=>{setRetrying(true);try{await sceneRef.current?.retryLayers()}finally{setRetrying(false)}}}>{retrying?'Retrying…':'Retry'}</button>
      </div>}
      <div className="compass" role="button" tabIndex={0} aria-label="Reset north" onClick={() => sceneRef.current?.resetNorth()} onKeyDown={(e) => { if (e.key === 'Enter') sceneRef.current?.resetNorth(); }} title="Reset north">
        <svg width="36" height="36" viewBox="0 0 36 36" style={{ transform: `rotate(${cam.azimuth}deg)` }}>
          <path d="M18 9l4.5 14L18 20l-4.5 3z" fill="#fff" />
          <path d="M18 9v11l-4.5 3z" fill="#d8d2c8" />
          <text x="18" y="7.5" textAnchor="middle" fontSize="7" fontWeight="700" fill="#fff">N</text>
        </svg>
      </div>

      <div className={'banner' + (feedOpen ? ' left' : '')}>
        {compare.on && compare.before != null && (
          <span className="pill"><Icon name="compare" size={12} /> BEFORE {regional ? fmtWhen(compare.before) : fmtClock(compare.before)} ┆ CURRENT {regional ? fmtWhen(time) : fmtClock(time)} · Δ burned <b>{delta != null && delta >= 0 ? '+' : ''}{da.v} {da.u}</b></span>
        )}
        {layers.projection && regional && incident?.scenario && (
          <span className="pill exp" title={`${incident.scenario.method}. Calibrated only on the ${incident.scenario.calibrated_on.image_time.slice(0, 10)} EMS perimeter, then run freely. IoU against the later perimeters: ${incident.scenario.perimeters.map((r) => r.iou.toFixed(2)).join(', ')}.`}>
            SPREAD SCENARIO (HINDCAST) · IoU {incident.scenario.perimeters.find((r) => r.perimeter === 'DEL_MONIT02')?.iou.toFixed(2) ?? incident.scenario.final_iou.toFixed(2)} vs what burned · NOT WHAT HAPPENED
          </span>
        )}
        {layers.satellite && regional && satPass && (
          <span className="pill sat" title={`Copernicus Sentinel-2 L2A true colour, ${satPass.products.join(' + ')} (${satPass.cloud_cover_pct}% cloud). The latest pass before the timeline cursor.`}>
            <Icon name="layers" size={12} /> SENTINEL-2 · {visiblePass!==satIdx?(missing.some(m=>m.startsWith('Sentinel-2'))?'Unavailable · ':'Loading · '):''}{fmtWhen(Date.parse(satPass.time))} UTC{nowM - Date.parse(satPass.time) > 3 * 3600e3 ? ` · ${fmtAgo(nowM - Date.parse(satPass.time))} before the cursor` : ''}
          </span>
        )}
        {layers.satellite && regional && firstSatPass && (
          <span className="pill sat" title={`No Sentinel-2 pass before the timeline cursor; the first available pass is ${fmtWhen(Date.parse(firstSatPass.time))} UTC (${firstSatPass.cloud_cover_pct}% cloud).`}>
            <Icon name="layers" size={12} /> SENTINEL-2 · no pass yet · first pass {fmtWhen(Date.parse(firstSatPass.time))} UTC
          </span>
        )}
        {layers.projection && !regional && <span className="pill exp" title={`Illustrative wind- and slope-driven spread on the real terrain. The 15-minute timeline replays the scenario as a ×${Math.round(scenario.lapse)} time-lapse.`}>SIMULATED FIRE SCENARIO · T+{Math.floor(scenario.hours)}h{String(Math.floor((scenario.hours % 1) * 60)).padStart(2, '0')} · {Math.round(scenario.ha).toLocaleString('en-US')} ha · ×{Math.round(scenario.lapse).toLocaleString('en-US')} time-lapse · NOT A FORECAST</span>}
      </div>

      {hover && !presenting && (
        <div className="hovertip" style={{ left: hover.x, top: hover.y, transform: `translate(${hover.x > (document.querySelector('.map')?.clientWidth ?? 9999) - 290 ? 'calc(-100% - 14px)' : '14px'}, ${hover.y > (document.querySelector('.map')?.clientHeight ?? 9999) - 110 ? 'calc(-100% - 14px)' : '14px'})` }}>
          <div><b>{Math.round(hover.elevation).toLocaleString()} m</b> · {Math.round(hover.slope)}° slope · {aspectName(hover.aspect)}-facing</div>
          {hover.arrival !== undefined
            ? <div><span className={'dot' + (hover.inBurned ? ' burn' : '')} />{hover.arrival == null ? 'Did not burn' : `${hover.inBurned ? 'Burned' : 'Burns'} ${fmtWhen(hover.arrival)} UTC${hover.severity ? ` · ${SEVERITY[hover.severity]} severity` : ''}`}{hover.cover ? <span className="muted"> · {hover.cover}</span> : null}</div>
            : <div><span className={'dot' + (hover.inBurned ? ' burn' : '')} />{hover.inBurned ? 'Inside observed burned area' : hover.inPerimeter ? 'Inside planned burn cell' : 'Outside burn cell'}</div>}
          <div className="c">{formatLat(hover.lat)} {formatLon(hover.lon)}</div>
        </div>
      )}

      <div className="mapctl" ref={ctl}>
        <div className="scalebar">
          <div className="nums"><span>0</span><span>{fmtM(sc.m / 2)}</span><span>{fmtM(sc.m)}</span></div>
          <div className="bar" style={{ width: sc.px }} />
        </div>
        <div className="ctlgrp">
          <button className={view === '2d' ? 'on' : ''} onClick={() => set({ view: '2d' })}>2D</button>
          <button className={view === '3d' ? 'on' : ''} onClick={() => set({ view: '3d' })}>3D</button>
        </div>
        <div className="ctlgrp zoom">
          <button onClick={() => sceneRef.current?.zoomBy(1.4)} title="Zoom out" aria-label="Zoom out">−</button>
          <button style={{ minWidth: 44, justifyContent: 'center' }} onClick={() => sceneRef.current?.flyHome()} title="Reset view (H)">{cam.zoom >= 1 ? cam.zoom.toFixed(1) : cam.zoom.toFixed(2)}×</button>
          <button onClick={() => sceneRef.current?.zoomBy(1 / 1.4)} title="Zoom in" aria-label="Zoom in">+</button>
        </div>
        <div className="ctlgrp fs">
          <button onClick={toggleFullscreen} title="Full-screen map (Esc to leave)" aria-label="Full-screen map"><Icon name="full" size={13} /></button>
        </div>
      </div>
      {/* on a phone the credits fit one line; a tap shows them in full */}
      <div className={'attribution' + (attrOpen ? ' open' : '')} {...(phone ? { role: 'button', tabIndex: 0, 'aria-expanded': attrOpen, title: 'Show all credits', onClick: () => setAttrOpen(!attrOpen), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setAttrOpen(!attrOpen); } } } : {})}>
        {sceneCredits(incident?.attribution,ortho,archive).join(' · ')} · {layers.terrain ? `DEM ×${exaggeration} vertical` : 'DEM flat (3D off)'}</div>
    </>
  );
}
