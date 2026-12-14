import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Locale } from '../contracts/atlasV2'
import { translate } from '../i18n/field'
import { Icon } from './Icon'

type Props = {
  locale: Locale
  value: number
  options: number[]
  label: (rate: number) => string
  seconds: (rate: number) => number
  onChange: (rate: number) => void
}

function duration(seconds: number) {
  if (seconds < 1) return '<1 s'
  return seconds < 90 ? Math.round(seconds) + ' s' : Math.round(seconds / 60) + ' min'
}

// Both timelines live in clipped, independently scrollable panels. Keep the
// menu in viewport coordinates even while a sheet or the playhead moves.
export function SpeedMenu({ locale, value, options, label, seconds, onChange }: Props) {
  const t = translate(locale)
  const name = t('Velocidad de reproducción', 'Playback speed', 'Velocidade de reprodução')
  const rate = (s: number) => s === 0 ? t('Mapa a mapa', 'Map by map', 'Mapa a mapa') : label(s)
  const [open, setOpen] = useState(false)
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const close = () => {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    const button = trigger.current, menu = popup.current
    if (!open || !button || !menu) return
    const position = () => {
      const r = button.getBoundingClientRect()
      const above = Math.min(innerHeight - 16, r.top - 12), below = Math.min(innerHeight - 16, innerHeight - r.bottom - 12)
      const up = above >= menu.scrollHeight + 2 || above >= below
      menu.style.maxHeight = Math.max(0, up ? above : below) + 'px'
      menu.style.left = Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8)) + 'px'
      menu.style.top = up ? 'auto' : Math.max(8, r.bottom + 4) + 'px'
      menu.style.bottom = up ? Math.max(8, innerHeight - r.top + 4) + 'px' : 'auto'
    }
    const outside = (e: Event) => {
      if (!button.contains(e.target as Node) && !menu.contains(e.target as Node)) setOpen(false)
    }
    const scroll = (e: Event) => { if (e.target !== menu) position() }
    position()
    const current = menu.querySelector<HTMLElement>('[aria-checked=true]') ?? menu.querySelector('button')
    current?.focus({ preventScroll: true })
    current?.scrollIntoView({ block: 'nearest' })
    const observer = new ResizeObserver(position)
    observer.observe(button)
    observer.observe(document.documentElement)
    const panel = button.closest('.tl-top, .fa-pbar')
    if (panel) observer.observe(panel)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('focusin', outside, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('focusin', outside, true)
    }
  }, [open])

  return <div className="fa-speed">
    <button className="speed" ref={trigger} title={name} aria-label={name + ', ' + rate(value)}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(!open)} onKeyDown={e => {
        e.stopPropagation()
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true) }
        if (e.key === 'Escape') close()
      }}>
      {rate(value)} <Icon name="chev" size={10} />
    </button>
    {open && createPortal(<div className="menu-pop fixed fa-speed-menu" lang={locale} id={id} ref={popup}
      role="menu" aria-label={name} onKeyDown={e => {
        e.stopPropagation()
        if (e.key === 'Tab') { close(); return }
        if (e.key === 'Escape') { e.preventDefault(); close(); return }
        if (!['ArrowDown','ArrowUp','Home','End'].includes(e.key)) return
        e.preventDefault()
        const items = Array.from(e.currentTarget.querySelectorAll('button'))
        const at = items.indexOf(document.activeElement as HTMLButtonElement)
        const index = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
          : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
        items[index].focus()
      }}>
      <div aria-hidden="true">
        <span>{t('Avance por segundo', 'Per second', 'Avanço por segundo')}</span>
        <span>{t('Duración total', 'Full playback', 'Duração total')}</span>
      </div>
      {options.map(s => <button key={s} role="menuitemradio" tabIndex={-1} aria-checked={s === value}
        onClick={() => { onChange(s); close() }}>
        {rate(s)}
        <small>{s === 0 ? t('1 mapa por segundo', '1 map per second', '1 mapa por segundo')
          : <><span className="sr-only">{t('Duración total', 'Full playback', 'Duração total')} </span>{duration(seconds(s))}</>}</small>
      </button>)}
    </div>, document.body)}
  </div>
}
