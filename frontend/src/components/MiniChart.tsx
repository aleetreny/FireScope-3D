import { useLayoutEffect, useMemo, useRef, useState } from 'react';

export interface Pt { x: number; y: number | null }

/** Small area/line chart in the reference's style: solid to the cursor, faded after it. */
export function MiniChart({ pts, cursor, color, kind = 'area', xTicks, yTicks, cursorY, fill, zero = true, bands = [], marks = [], label, pts2, color2 = '#926129', domain, locale = 'en' }: {
  locale?: string; zero?: boolean; pts: Pt[]; cursor?: number | null; color: string; kind?: 'area' | 'line'; xTicks: { x: number; label: string }[]; yTicks?: number[]; cursorY?: number | null; fill?: string;
  /** shaded x ranges drawn behind the series */ bands?: { x0: number; x1: number; color: string }[];
  /** labelled point markers on the x axis (e.g. the drone position) */ marks?: { x: number; label: string; color: string }[];
  /** accessible description of the chart */ label?: string;
  /** a second series drawn as a dashed line on the same axes (e.g. a scenario) */ pts2?: Pt[] | null; color2?: string;
  /** x range to show (e.g. the timeline's zoom window); default: the data's own range */ domain?: [number, number];
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 260, h: 70 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const L = 34, R = 6, T = 6, B = 14;
  const w = Math.max(10, size.w - L - R), h = Math.max(10, size.h - T - B);
  // Everything except the cursor depends only on the data and the size: build it once, then the cursor just moves a
  // clip rectangle (solid before it, faded after it) instead of re-building every path on each timeline tick.
  const keyB = JSON.stringify(bands), keyX = JSON.stringify(xTicks), keyY = JSON.stringify(yTicks);
  const g = useMemo(() => {
    const valid = pts.filter((p) => p.y != null) as { x: number; y: number }[];
    if (!valid.length) return null;
    const xs = pts.map((p) => p.x), x0 = domain ? domain[0] : Math.min(...xs), x1 = domain ? domain[1] : Math.max(...xs);
    // the y scale follows what is inside the window (plus the neighbours, so lines enter and leave the plot)
    const inWin = (p: { x: number }) => !domain || (p.x >= x0 - (x1 - x0) * 0.02 && p.x <= x1 + (x1 - x0) * 0.02);
    const ys = [...valid.filter(inWin).map((p) => p.y), ...((pts2 ?? []).filter((p) => p.y != null && inWin(p)).map((p) => p.y as number))];
    if (!ys.length) ys.push(0, 1);
    const yt = yTicks ?? (zero ? niceTicks(Math.min(0, ...ys), Math.max(1e-9, ...ys)) : niceTicks(Math.min(...ys) - 1, Math.max(...ys) + 1));
    const y0 = Math.min(yt[0], ...ys), y1 = Math.max(yt[yt.length - 1], ...ys);
    const X = (x: number) => L + ((x - x0) / (x1 - x0 || 1)) * w;
    const Y = (y: number) => T + h - ((y - y0) / (y1 - y0 || 1)) * h;
    // Keep holes in both the line and its area. Filtering all nulls first
    // would draw a continuous measurement across intervals without data.
    const baseY = Y(zero ? Math.max(0, y0) : y0).toFixed(1);
    function paths(points: Pt[]) {
      let line = '', area = '', current = '', first = '', last = '';
      const close = () => {
        if (!current) return;
        line += current;
        if (first !== last) area += current + `L${last},${baseY}L${first},${baseY}Z`;
        current = '';
      };
      for (const point of points) {
        if (point.y == null) { close(); continue; }
        last = X(point.x).toFixed(1);
        if (!current) first = last;
        current += (current ? 'L' : 'M') + last + ',' + Y(point.y).toFixed(1);
      }
      close();
      return { line, area };
    }
    return { x0, x1, yt, X, Y, ...paths(pts), line2: pts2 ? paths(pts2).line : '' };
  }, [pts, pts2, w, h, zero, keyY, domain?.[0], domain?.[1]]);   // eslint-disable-line react-hooks/exhaustive-deps
  // thin the x labels by their real width ("12:33" or "Aug 14"): 9.5 px text ≈ 6 px a character, plus a gap
  const labW = Math.max(30, ...xTicks.map((t) => t.label.length * 6 + 14));
  const xStep = Math.max(1, Math.ceil((xTicks.length - 1) / Math.max(1, Math.floor(w / labW))));
  const statics = useMemo(() => g && (
    <>
      {g.yt.map((v, i) => <g key={i}><line x1={L} x2={L + w} y1={g.Y(v)} y2={g.Y(v)} stroke="#e2dbd0" strokeWidth={1} /><text x={L - 5} y={g.Y(v) + 3} textAnchor="end">{locale === 'en' ? fmtTick(v) : fmtTick(v).replace('.', ',')}</text></g>)}
      {bands.map((b, i) => <rect key={'b' + i} x={g.X(Math.max(g.x0, b.x0))} y={T} width={Math.max(0, g.X(Math.min(g.x1, b.x1)) - g.X(Math.max(g.x0, b.x0)))} height={h} fill={b.color} />)}
      {/* first/last tick labels hug the plot edges so they never run into the y-axis labels */}
      {/* a narrow chart keeps every other label (or fewer) so the times never run into each other */}
      {xTicks.map((t, i) => (i % xStep ? null : <text key={i} x={g.X(t.x)} y={T + h + 12} textAnchor={i === 0 && g.X(t.x) - L < 16 ? 'start' : i === xTicks.length - 1 && L + w - g.X(t.x) < 16 ? 'end' : 'middle'}>{t.label}</text>))}
    </>
  ), [g, keyB, keyX, xStep, locale]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!g) return <div className="cbody"><svg ref={ref} /></div>;
  const cx = cursor != null ? Math.min(L + w, Math.max(L, g.X(cursor))) : null;
  const cy = cursorY ?? (cursor != null ? interp(pts, cursor) : null);
  const gid = 'g' + color.replace(/[^a-z0-9]/gi, ''), cid = gid + Math.round(w) + kind;
  const split = cx ?? L + w;
  return (
    <div className="cbody"><svg ref={ref} role="img" aria-label={label}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={fill ?? color} stopOpacity=".55" /><stop offset="1" stopColor={fill ?? color} stopOpacity=".12" /></linearGradient>
        <clipPath id={cid + 'p'}><rect x={L} y={0} width={Math.max(0, split - L)} height={T + h + 2} /></clipPath>
        <clipPath id={cid + 'f'}><rect x={split} y={0} width={Math.max(0, L + w - split)} height={T + h + 2} /></clipPath>
        <clipPath id={cid + 'a'}><rect x={L} y={0} width={w} height={T + h + 2} /></clipPath>
      </defs>
      {statics}
      {kind === 'area' && <path d={g.area} fill={`url(#${gid})`} clipPath={`url(#${cid}p)`} />}
      {kind === 'area' && cx != null && <path d={g.area} fill={fill ?? color} opacity={0.12} clipPath={`url(#${cid}f)`} />}
      {g.line2 && <path d={g.line2} fill="none" stroke={color2} strokeWidth={1.4} strokeDasharray="4 3" clipPath={`url(#${cid}a)`} />}
      <path d={g.line} fill="none" stroke={color} strokeWidth={1.5} clipPath={`url(#${cid}p)`} />
      {cx != null && <path d={g.line} fill="none" stroke={color} strokeWidth={1.2} opacity={0.35} strokeDasharray={kind === 'line' ? '3 2' : undefined} clipPath={`url(#${cid}f)`} />}
      {marks.map((m, i) => <g key={'m' + i}><circle cx={g.X(m.x)} cy={T + h} r={3} fill={m.color} stroke="#fff" strokeWidth={1} /><text x={g.X(m.x)} y={T + 8} textAnchor={g.X(m.x) - L < 30 ? 'start' : L + w - g.X(m.x) < 30 ? 'end' : 'middle'} fill={m.color} style={{ fontWeight: 650 }}>{m.label}</text></g>)}
      {cx != null && (
        <g>
          <line x1={cx} x2={cx} y1={T - 4} y2={T + h} stroke="#3d3832" strokeWidth={1} />
          <circle cx={cx} cy={T - 4} r={2.5} fill="#fff" stroke="#3d3832" />
          {cy != null && <circle cx={cx} cy={g.Y(cy)} r={3.2} fill={color} stroke="#fff" strokeWidth={1.2} />}
          <circle cx={cx} cy={T + h} r={2.5} fill="#fff" stroke="#3d3832" />
        </g>
      )}
    </svg></div>
  );
}

function interp(p: Pt[], x: number) {
  if (!p.length) return null;
  if (x <= p[0].x) return p[0].y;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1], b = p[i];
    if (x === b.x) return b.y;
    if (x < b.x) {
      if (a.y == null || b.y == null) return null;
      return a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x || 1);
    }
  }
  return p[p.length - 1].y;
}
export function niceTicks(lo: number, hi: number, n = 3) {
  const span = hi - lo || 1, step0 = span / n, pow = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * pow).find((s) => s >= step0) ?? pow * 10;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.001; v += step) out.push(+v.toFixed(6));
  if (out[out.length - 1] < hi) out.push(out[out.length - 1] + step);
  return out;
}
const fmtTick = (v: number) => (Math.abs(v) >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1000 ? `${+(v / 1000).toFixed(1)}k` : `${+v.toFixed(1)}`);
