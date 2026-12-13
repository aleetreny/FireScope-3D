import type { MouseEvent } from 'react'

// Playback and camera changes update the URL without rerendering the header.
// Keep the destination fixed and snapshot the view again at activation time.
export function methodsLink(anchor = '') {
  const href = () => './methods.html' + location.search + (anchor ? '#' + anchor : '')
  const sync = (event: MouseEvent<HTMLAnchorElement>) => {
    event.currentTarget.href = href()
  }
  return { href: href(), onClick: sync, onAuxClick: sync, onContextMenu: sync }
}
