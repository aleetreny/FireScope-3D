import { useEffect, useRef, useState } from 'react'
import type { Locale } from '../contracts/atlasV2'
import { translate } from '../i18n/field'
import { useStore } from '../state/store'
import { Icon } from './Icon'
import { LiveOverlay } from './LiveOverlay'

/** Drag the camera window inside the map pane (by its bar), keep it inside on resize, and leave full view with Esc. */
export function useFeedWindow() {
  const [full, setFull] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);   // top-left offset inside the map pane
  const box = useRef<HTMLDivElement>(null);
  const startDrag = (e: React.PointerEvent) => {
    if (full || (e.target as HTMLElement).closest('button')) return;
    const el = box.current!, map = el.parentElement!.getBoundingClientRect(), r = el.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    const move = (ev: PointerEvent) => setPos({ x: Math.min(map.width - r.width - 10, Math.max(10, ev.clientX - map.left - dx)), y: Math.min(map.height - r.height - 10, Math.max(10, ev.clientY - map.top - dy)) });
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  useEffect(() => {   // keep inside the map pane when the window resizes
    const fix = () => setPos((p) => { const el = box.current; if (!p || !el) return p; const m = el.parentElement!.getBoundingClientRect(); return { x: Math.min(p.x, Math.max(10, m.width - el.offsetWidth - 10)), y: Math.min(p.y, Math.max(10, m.height - el.offsetHeight - 10)) }; });
    window.addEventListener('resize', fix); return () => window.removeEventListener('resize', fix);
  }, []);
  useEffect(() => {
    if (!full) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !useStore.getState().presenting) { e.stopPropagation(); setFull(false); } };
    window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true);
  }, [full]);
  const style: React.CSSProperties | undefined = !full && pos ? { left: pos.x, top: pos.y, right: 'auto' } : undefined;
  return { full, setFull, box, startDrag, style, barStyle: { cursor: full ? 'default' : 'move' } as React.CSSProperties };
}

/** A video file from this device, analysed live. It never leaves the browser (an object URL). */
export function LocalFeed({ url, name, close, locale='en' }: { url: string; name: string; close: () => void; locale?: Locale }) {
  const t = translate(locale)
  const v = useRef<HTMLVideoElement>(null);
  const { full, setFull, box, startDrag, style, barStyle } = useFeedWindow();
  const [live, setLive] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [aspect, setAspect] = useState(16 / 9);
  return (
    <div ref={box} className={'feed local' + (full ? ' full' : '')} style={style}>
      {/* the box takes the file's own shape, so the analysis overlay lines up with the picture */}
      <div className="vid" style={full ? undefined : { aspectRatio: String(aspect) }}>
        <video ref={v} src={url} muted playsInline autoPlay loop controls onLoadedMetadata={(e) => { const el = e.currentTarget; if (el.videoWidth && el.videoHeight) setAspect(Math.min(2.4, Math.max(0.5, el.videoWidth / el.videoHeight))); }} onError={() => setErr(t('Este navegador no puede reproducir el archivo', 'This browser cannot play that file', 'Este navegador não reproduz este ficheiro'))} />
        {err && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#bbb', fontSize: 12 }}>{err}</div>}
        <LiveOverlay video={v} on={live} />
        <div className="hud">
          <div className="tl"><div className="rec">{t('VÍDEO LOCAL','LOCAL FILE','VÍDEO LOCAL')}</div><div className="feed-file">{name}</div></div>
          <div className="tr"><div style={{ color: '#9fe6a0' }}>{t('SIN SUBIR','NOT UPLOADED','SEM ENVIO')}</div><div>{t('análisis en este navegador','analysed in this browser','análise neste navegador')}</div></div>
        </div>
      </div>
      <div className="feed-bar" onPointerDown={startDrag} style={barStyle}>
        <b>{t('VÍDEO','FILE','VÍDEO')}</b><span className="feed-name">{name}</span>
        <button className={'feed-ai' + (live ? ' on' : '')} onClick={() => setLive(!live)} aria-pressed={live} title="Live analysis on this file. The model was trained on one prescribed-burn flight: on other footage, a rough guide only"><span className="l-long">{t('En directo','Live AI','Em direto')}</span><span className="l-short">AI</span></button>
        <span className="sp" />
        <button onClick={() => setFull(!full)} title={full ? 'Exit full view (Esc)' : 'Full camera view'} aria-label={t('Ver a pantalla completa','Full camera view','Ver em ecrã inteiro')}><Icon name="full" size={13} /></button>
        <button onClick={close} title="Close the file" aria-label={t('Cerrar vídeo','Close the video file','Fechar vídeo')}><Icon name="x" size={13} /></button>
      </div>
    </div>
  );
}
