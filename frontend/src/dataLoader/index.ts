// No window, document or async bootstrap: the same build-time pin works in workers.
const remote = import.meta.env.VITE_DATA_BASE?.trim()
if (remote) {
  const url = new URL(remote)
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('VITE_DATA_BASE must be a public HTTPS directory')
  }
}
const prefix = (remote || import.meta.env.BASE_URL).replace(/\/*$/, '/')

export function assetUrl(path: string): string {
  if (!path || /^[a-z][\w+.-]*:/i.test(path) || /[\\?#]/.test(path) ||
      path.replace(/\/$/, '').split('/').some(part => !part || part === '.' || part === '..' || /%(2e|2f|5c)/i.test(part))) {
    throw new Error('Expected a relative atlas asset path')
  }
  return prefix + path
}
