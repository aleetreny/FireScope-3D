import { assetUrl } from '../dataLoader'
export { assetUrl }
// Dedicated model workers live in assets/, one directory below the site root.
export const modelRoot = () => new URL(import.meta.env.VITE_DATA_BASE ? assetUrl('models/') : '../models/', self.location.href)
