import { useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { clearLocalVideo, useStore, type ModeTab } from '../state/store';
import { buildUrl } from '../state/url';
import { sceneRef } from '../scene/SceneView';
import { SIM_UNITS } from '../sim/ops';
import { fmtDate, fmtSpan } from '../lib/format';
import { useDismiss } from '../lib/ui';
import { pickVideoFile } from '../ai/localVideo';
import { Icon, Logo } from './Icon';
import { useLayout } from '../lib/layout';
import { L, T, atlasHref, recordHref, replayKind, tr } from './replayText';

const SIM_DRONES = SIM_UNITS.filter((u) => u.group === 'drones').length;
const SIM_RESOURCES = SIM_UNITS.length - SIM_DRONES;
const BACK = L('Back to the atlas', 'Volver al atlas', 'Voltar ao atlas');

export function TopBar() {
  const { incident, mode, set, sources, t0, t1, view, compare, layers, exaggeration, notify } = useStore(useShallow((s) => ({ incident: s.incident, mode: s.mode, set: s.set, sources: s.sources, t0: s.t0, t1: s.t1, view: s.view, compare: s.compare, layers: s.layers, exaggeration: s.exaggeration, notify: s.notify })));
  const hasGT = useStore((s) => s.features.some((f) => f.properties.classification === 'ground_truth_burned'));
  const [menu, setMenu] = useState<string | null>(null);
  const layout = useLayout();
  const drawer = useStore((s) => s.drawer);
  const [at, setAt] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const bar = useRef<HTMLElement>(null);
  const close = () => setMenu(null);
  useDismiss(menu != null, close, bar);
  // menus are fixed-positioned under their button: the top bar clips its overflow
  const toggle = (m: string, e: { currentTarget: Element }) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ left: Math.min(r.left, innerWidth - 330), top: r.bottom + 4 }); setMenu(menu === m ? null : m); };
  const tab = (id: ModeTab, label: string, icon: string, tag?: string, hint?: string) => (
    <button className={mode === id ? 'on' : ''} title={hint} aria-pressed={mode === id} {...tr} onClick={() => { clearLocalVideo(); set({ mode: id, feedOpen: id === 'drones', follow: null, selectedUnitId: null }); }}>
      <Icon name={icon} size={13} /><span className="lbl">{label}</span>{tag ? <span className="sim-tag">{tag}</span> : null}
    </button>
  );
  const share = async () => {
    const url = new URL(buildUrl(), location.href).href;
    history.replaceState(null, '', url);
    try { await navigator.clipboard.writeText(url); notify(T.copied); }
    catch { notify(T.copyFail); }
  };
  const regional = incident?.scale === 'regional';
  return (
    <header className="topbar" ref={bar}>
      <a href={atlasHref} className="brand" title={L('Fireline Atlas: all fires on the globe', 'Fireline Atlas: todos los incendios en el globo', 'Fireline Atlas: todos os incêndios no globo')} {...tr}><Logo /> Fireline Atlas</a>
      <div className="tb-sep" />
      <a className="tb-menu tb-back" href={atlasHref} aria-label={BACK} title={BACK} {...tr}>←<span className="lbl">{BACK}</span></a>
      {incident && <a className="tb-incident" href={recordHref(incident.id)} title={L("This fire's record in the atlas: figures, sources and downloads", 'Ficha de este incendio en el atlas: cifras, fuentes y descargas', 'Ficha deste incêndio no atlas: números, fontes e descargas')}>
        <b>{incident.name}</b><small {...tr}>{replayKind(incident)}</small>
      </a>}
      <div className="tb-meta loc">{incident?.location}</div>
      <div className="tb-meta date"><Icon name="calendar" size={13} />{t0 ? `${fmtDate(t0)} · ${fmtSpan(t1 - t0)}` : ''}</div>
      <div className="seg">
        {tab('incident', L('Incident', 'Incendio', 'Incêndio'), 'map', undefined, L('The fire on the map, with its layers, charts and events', 'El fuego en el mapa, con capas, gráficos y eventos', 'O fogo no mapa, com camadas, gráficos e eventos'))}
        {tab('drones', L('Drones', 'Drones', 'Drones'), 'drone', sources.length ? 'REAL + SIM' : 'SIM', sources.length ? L(`${sources.length} recorded flight and ${SIM_DRONES} simulated drones`, `${sources.length} vuelo grabado y ${SIM_DRONES} drones simulados`, `${sources.length} voo gravado e ${SIM_DRONES} drones simulados`) : L(`${SIM_DRONES} simulated drones: an exercise, not footage of this fire`, `${SIM_DRONES} drones simulados: un ejercicio, no imágenes de este incendio`, `${SIM_DRONES} drones simulados: um exercício, não imagens deste incêndio`))}
        {tab('resources', L('Resources', 'Medios', 'Meios'), 'layers', 'SIM', L(`${SIM_RESOURCES} simulated aircraft, engines and crews: an exercise, not the real response`, `${SIM_RESOURCES} aeronaves, autobombas y brigadas simuladas: un ejercicio, no la respuesta real`, `${SIM_RESOURCES} aeronaves, viaturas e equipas simuladas: um exercício, não a resposta real`))}
      </div>
      <div className="tb-sep" />

      <div style={{ position: 'relative', display: 'flex' }} {...tr}>
        <button className="tb-menu" onClick={(e) => toggle('view', e)} aria-haspopup="menu" aria-expanded={menu === 'view'}><Icon name="eye" size={13} /><span className="lbl">{T.view}</span><Icon name="chev" size={11} /></button>
        {menu === 'view' && (
          <div className="menu-pop fixed" role="menu" style={at}>
            <button role="menuitem" onClick={() => { set({ view: view === '3d' ? '2d' : '3d' }); close(); }}>{view === '3d' ? T.twoD : T.threeD}<span className="muted">{view === '3d' ? '2' : '3'}</span></button>
            <button role="menuitem" onClick={() => { sceneRef.current?.flyHome(); close(); }}>{T.reset}<span className="muted">H</span></button>
            {!regional && <button role="menuitem" onClick={() => { sceneRef.current?.flyToDrone(); close(); }}>{T.drone}</button>}
            <button role="menuitemcheckbox" aria-checked={layers.realSun} onClick={() => { useStore.getState().setLayer('realSun', !layers.realSun); close(); }} title={T.sunHint}>{T.sun}<span className="muted">{layers.realSun ? T.on : T.off}</span></button>
            <button role="menuitemcheckbox" aria-checked={exaggeration !== 1} onClick={() => { set({ exaggeration: exaggeration === 1 ? 1.8 : 1 }); close(); }} title={T.exagHint}>{T.exag}<span className="muted">{exaggeration}×</span></button>
          </div>
        )}
        <button className="tb-menu" onClick={(e) => toggle('an', e)} aria-haspopup="menu" aria-expanded={menu === 'an'}><Icon name="chart" size={13} /><span className="lbl">{T.analysis}</span><Icon name="chev" size={11} /></button>
        {menu === 'an' && (
          <div className="menu-pop fixed" role="menu" style={at}>
            <button role="menuitemcheckbox" aria-checked={compare.on} onClick={() => {
              const s = useStore.getState();
              if (compare.on) set({ compare: { on: false, before: null } });
              else set({ compare: { on: true, before: Math.max(t0, s.time - (regional ? 86400000 : 180000)) }, ...(s.layers.change < 0.001 ? { layers: { ...s.layers, change: 0.6 } } : {}) });
              close();
            }}>{T.compare}<span className="muted">{compare.on ? T.on : T.off}</span></button>
            {regional ? (
              <>
                <button role="menuitemcheckbox" aria-checked={layers.severity > 0} title={T.severityHint} onClick={() => { useStore.getState().setLayer('severity', layers.severity > 0 ? 0 : 0.85); close(); }}>{T.severity}<span className="muted">{layers.severity > 0 ? T.on : T.off}</span></button>
                <button role="menuitemcheckbox" aria-checked={layers.isochrones} onClick={() => { useStore.getState().setLayer('isochrones', !layers.isochrones); close(); }}>{T.iso}<span className="muted">{layers.isochrones ? T.on : T.off}</span></button>
                <button role="menuitemcheckbox" aria-checked={layers.projection} onClick={() => { useStore.getState().setLayer('projection', !layers.projection); close(); }}>{T.hindcast}<span className="muted">{layers.projection ? T.on : T.off}</span></button>
              </>
            ) : (
              <>
                <button role="menuitemcheckbox" aria-checked={hasGT && layers.groundTruth} disabled={!hasGT} title={hasGT ? T.gtHint : T.gtNone} onClick={() => { if (!hasGT) return; useStore.getState().setLayer('groundTruth', !layers.groundTruth); close(); }}>{T.gt}<span className="muted">{!hasGT ? 'n/a' : layers.groundTruth ? T.on : T.off}</span></button>
                <button role="menuitemcheckbox" aria-checked={layers.projection} onClick={() => { useStore.getState().setLayer('projection', !layers.projection); close(); }}>{T.scenario}<span className="muted">{layers.projection ? T.on : T.off}</span></button>
              </>
            )}
            <button role="menuitem" onClick={() => { set({ panel: 'analysis', mode: 'incident', drawer: true }); close(); }}>{T.ask}</button>
            <button role="menuitem" onClick={() => { pickVideoFile(); close(); }} title={T.videoHint}>{T.video}</button>
          </div>
        )}
        <button className="tb-menu" onClick={share} title={T.shareView}><Icon name="share" size={13} /><span className="lbl">{T.share}</span></button>
      </div>
      <div className="tb-right" {...tr}>
        <button className="tb-tour" onClick={() => set({ presenting: true })} title={T.tourHint}>{T.tour}</button>
        <button className="tb-menu" onClick={() => set({ panel: 'notes', mode: 'incident', drawer: true })} title={T.about} aria-label={T.about}><Icon name="info" size={15} /></button>
        {layout === 'tablet' && <button className={'tb-menu tb-drawer' + (drawer ? ' on' : '')} onClick={() => set({ drawer: !drawer })} aria-pressed={drawer} title={drawer ? 'Hide the side panel' : 'Show the side panel'} aria-label="Side panel"><Icon name="sidebar" size={16} /></button>}
      </div>
    </header>
  );
}
