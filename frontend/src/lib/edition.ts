// At build time a release can pin one immutable data origin. Bundled builds still work offline.
export const dataRoot = import.meta.env.VITE_DATA_BASE?.replace(/\/?$/, '/') || import.meta.env.BASE_URL
export const assetUrl = (path: string) => dataRoot + path
// Dedicated model workers live in assets/, one directory below the site root.
export const modelRoot = () => new URL(import.meta.env.VITE_DATA_BASE ? assetUrl('models/') : '../models/', self.location.href)
