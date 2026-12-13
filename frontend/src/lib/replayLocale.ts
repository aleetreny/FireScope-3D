// A replay is loaded as a separate document. Read the navigation language once,
// before syncing the camera and clock back to the shared URL.
const q = new URLSearchParams(globalThis.location?.search).get('lang')
export const LANG = q === 'es' || q === 'pt' ? q : 'en'
export const L = (en: string, es: string, pt: string) => (LANG === 'es' ? es : LANG === 'pt' ? pt : en)
