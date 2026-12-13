import { sceneCredits } from '../lib/portugal';
import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { qt, useStore } from '../state/store';
import { sceneRef } from '../scene/SceneView';
import { aspectName, formatLat, formatLon } from '../scene/geo';
import { fmtClock, fmtArea, fmtWhen } from '../lib/format';

const SEVERITY = [
  '', L('Unburned','Sin quemar','Não ardida'), L('Low','Baja','Baixa'), L('Moderate-low','Moderada-baja','Moderada-baixa'),
  L('Moderate-high','Moderada-alta','Moderada-alta'), L('High','Alta','Alta'),
];
import { Icon } from './Icon';
import { getLayout, useLayout } from '../lib/layout';
import { L, T, atlasHref, tr } from './replayText';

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
  const credit = sceneCredits(incident?.attribution,ortho,archive).join(' · ') + ' · ' +
    (layers.terrain ? `DEM ×${exaggeration} vertical` : L('DEM flat (3D off)', 'Relieve desactivado', 'Relevo desativado'));

  return (
    <>
      <div className={'loading' + (loaded && !loadMsg ? ' done' : '')}>
        <div style={{ textAlign: 'center' }}>
          {loadError ? <div className="err" role="alert" {...tr}>{L('This replay failed to load', 'No se pudo cargar este reproductor', 'Não foi possível carregar este reprodutor')} <small lang="en">({loadError})</small><br /><button onClick={()=>location.reload()}>{L('Try again', 'Reintentar', 'Tentar de novo')}</button> · <a href={atlasHref}>{L('Back to the atlas', 'Volver al atlas', 'Voltar ao atlas')}</a></div> : <><div className="sp" /><div role="status">{loadMsg || L('Loading the replay', 'Cargando el reproductor', 'A carregar o reprodutor')}…</div>{T.enOnly && <p {...tr}>{T.enOnly}</p>}</>}
        </div>
      </div>

      {missing.length>0 && <div className="map-degraded" role="status" {...tr}>
        <span>{L('Could not load','No se pudo cargar','Falha ao carregar')} · {missing.join(' · ')}. {L('The rest of the replay works.', 'El resto de la reproducción sigue disponible.', 'O resto da reprodução continua disponível.')}</span>
        <button disabled={retrying} onClick={async()=>{setRetrying(true);try{await sceneRef.current?.retryLayers()}finally{setRetrying(false)}}}>{retrying ? L('Trying again…','Reintentando…','A tentar…') : L('Try again','Reintentar','Tentar de novo')}</button>
      </div>}
      <div className="compass" role="button" tabIndex={0} aria-label={L('Turn the map to face north','Orientar el mapa hacia el norte','Orientar o mapa para norte')} onClick={() => sceneRef.current?.resetNorth()} onKeyDown={(e) => { if (e.key === 'Enter') sceneRef.current?.resetNorth(); }} title="Turn the map to face north">
        <svg width="36" height="36" viewBox="0 0 36 36" style={{ transform: `rotate(${cam.azimuth}deg)` }}>
          <path d="M18 9l4.5 14L18 20l-4.5 3z" fill="#fff" />
          <path d="M18 9v11l-4.5 3z" fill="#d8d2c8" />
          <text x="18" y="7.5" textAnchor="middle" fontSize="7" fontWeight="700" fill="#fff">N</text>
        </svg>
      </div>

      <div {...tr} className={'banner' + (feedOpen ? ' left' : '')}>
        {compare.on && compare.before != null && (
          <span className="pill"><Icon name="compare" size={12} /> {L("BEFORE","ANTES","ANTES")} {regional ? fmtWhen(compare.before) : fmtClock(compare.before)} → {L("NOW","AHORA","AGORA")} {regional ? fmtWhen(time) : fmtClock(time)} · {L('burned in between','área quemada en ese intervalo','área ardida no intervalo')} <b>{delta != null && delta >= 0 ? '+' : ''}{da.v} {da.u}</b></span>
        )}
        {layers.projection && regional && incident?.scenario && (
          <span className="pill exp" title={`${incident.scenario.method}. Calibrated only on the ${incident.scenario.calibrated_on.image_time.slice(0, 10)} EMS perimeter, then run freely. IoU against the later perimeters: ${incident.scenario.perimeters.map((r) => r.iou.toFixed(2)).join(', ')}.`}>
            {L('SIMULATION, NOT WHAT HAPPENED · overlap with what burned', 'SIMULACIÓN · coincidencia con el área quemada','SIMULAÇÃO · coincidência com a área ardida')} · IoU {incident.scenario.perimeters.find((r) => r.perimeter === 'DEL_MONIT02')?.iou.toFixed(2) ?? incident.scenario.final_iou.toFixed(2)}
          </span>
        )}
        {layers.satellite && regional && satPass && (
          <span className="pill sat" title={`Copernicus Sentinel-2 L2A true colour, ${satPass.products.join(' + ')} (${satPass.cloud_cover_pct}% cloud). The latest pass before the timeline cursor.`}>
            <Icon name="layers" size={12} /> SATELLITE PHOTO (SENTINEL-2) · {visiblePass!==satIdx?(missing.some(m=>m.startsWith('Sentinel-2'))?'Unavailable · ':'Loading · '):''}{fmtWhen(Date.parse(satPass.time))} UTC{nowM - Date.parse(satPass.time) > 3 * 3600e3 ? ` · ${fmtAgo(nowM - Date.parse(satPass.time))} before the cursor` : ''}
          </span>
        )}
        {layers.satellite && regional && firstSatPass && (
          <span className="pill sat" title={`No Sentinel-2 pass before the timeline cursor; the first available pass is ${fmtWhen(Date.parse(firstSatPass.time))} UTC (${firstSatPass.cloud_cover_pct}% cloud).`}>
            <Icon name="layers" size={12} /> SATELLITE PHOTO (SENTINEL-2) · no pass yet · first pass {fmtWhen(Date.parse(firstSatPass.time))} UTC
          </span>
        )}
        {layers.projection && !regional && <span className="pill exp" title={`Illustrative wind- and slope-driven spread on the real terrain. The 15-minute timeline replays the scenario as a ×${Math.round(scenario.lapse)} time-lapse.`}>{L('SIMULATION, NOT A FORECAST','SIMULACIÓN SIN VALOR PREDICTIVO','SIMULAÇÃO SEM VALOR PREDITIVO')} · T+{Math.floor(scenario.hours)}h{String(Math.floor((scenario.hours % 1) * 60)).padStart(2, '0')} · {Math.round(scenario.ha).toLocaleString('en-US')} ha · ×{Math.round(scenario.lapse).toLocaleString('en-US')} time-lapse</span>}
      </div>

      {hover && !presenting && (
        <div className="hovertip" style={{ left: hover.x, top: hover.y, transform: `translate(${hover.x > (document.querySelector('.map')?.clientWidth ?? 9999) - 290 ? 'calc(-100% - 14px)' : '14px'}, ${hover.y > (document.querySelector('.map')?.clientHeight ?? 9999) - 110 ? 'calc(-100% - 14px)' : '14px'})` }}>
          <div><b>{Math.round(hover.elevation).toLocaleString()} m</b> · {Math.round(hover.slope)}° {L('slope', 'de pendiente', 'de declive')} · {L('Aspect','Orientación','Orientação')} {aspectName(hover.aspect)}</div>
          {hover.arrival !== undefined
            ? <div><span className={'dot' + (hover.inBurned ? ' burn' : '')} />{hover.arrival == null ? L('Did not burn','Sin quemar','Não ardeu') : `${hover.inBurned ? L('Burned','Ardió','Ardeu') : L('Burns','Arde','Arde')} ${fmtWhen(hover.arrival)} UTC${hover.severity ? ` · ${L('Severity','Severidad','Severidade')} · ${SEVERITY[hover.severity]}` : ''}`}{hover.cover ? <span className="muted"> · {hover.cover}</span> : null}</div>
            : <div><span className={'dot' + (hover.inBurned ? ' burn' : '')} />{hover.inBurned ? L('Inside observed burned area','En la zona quemada observada','Na área ardida observada') : hover.inPerimeter ? L('Inside planned burn cell','Dentro de la quema prevista','Dentro da queima prevista') : L('Outside burn cell','Fuera de la quema prevista','Fora da queima prevista')}</div>}
          <div className="c">{formatLat(hover.lat)} {formatLon(hover.lon)}</div>
        </div>
      )}

      <div className="mapctl" ref={ctl}>
        <div className="scalebar">
          <div className="nums"><span>0</span><span>{fmtM(sc.m / 2)}</span><span>{fmtM(sc.m)}</span></div>
          <div className="bar" style={{ width: sc.px }} />
        </div>
        <div className="ctlgrp">
          <button aria-pressed={view === '2d'} className={view === '2d' ? 'on' : ''} onClick={() => set({ view: '2d' })}>2D</button>
          <button aria-pressed={view === '3d'} className={view === '3d' ? 'on' : ''} onClick={() => set({ view: '3d' })}>3D</button>
        </div>
        <div className="ctlgrp zoom">
          <button onClick={() => sceneRef.current?.zoomBy(1.4)} title={L('Zoom out','Alejar','Afastar')} aria-label={L('Zoom out','Alejar','Afastar')}>−</button>
          <button style={{ minWidth: 44, justifyContent: 'center' }} onClick={() => sceneRef.current?.flyHome()} title={L('Zoom level. Click to reset the view (H)','Volver al encuadre inicial (H)','Voltar à vista inicial (H)')}>{cam.zoom >= 1 ? cam.zoom.toFixed(1) : cam.zoom.toFixed(2)}×</button>
          <button onClick={() => sceneRef.current?.zoomBy(1 / 1.4)} title={L('Zoom in','Acercar','Aproximar')} aria-label={L('Zoom in','Acercar','Aproximar')}>+</button>
        </div>
        <div className="ctlgrp fs">
          <button onClick={toggleFullscreen} title={L('Full-screen map (Esc to leave)','Mapa a pantalla completa (Esc para salir)','Mapa em ecrã inteiro (Esc para sair)')} aria-label={L('Full-screen map','Mapa a pantalla completa','Mapa em ecrã inteiro')}><Icon name="full" size={13} /></button>
        </div>
      </div>
      {phone ? (
        <div className={'attribution' + (attrOpen ? ' open' : '')} {...tr}
          onKeyDown={e => { if (e.key === 'Escape' && attrOpen) { e.stopPropagation(); setAttrOpen(false); } }}>
          <button aria-expanded={attrOpen} aria-controls="replay-credits" onClick={() => setAttrOpen(!attrOpen)}>
            {attrOpen ? L('Close credits', 'Cerrar créditos', 'Fechar créditos') : L('Credits', 'Créditos', 'Créditos')}
          </button>
          <div id="replay-credits" hidden={!attrOpen} tabIndex={0}>{credit}</div>
        </div>
      ) : <div className="attribution">{credit}</div>}
    </>
  );
}
