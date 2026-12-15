import { useLayoutEffect } from 'react'

export interface Evidence {
  lines: string[]
  coordinates?: string
  params?: Record<string,string>
}

// Read only mounted tools, synchronously at the click. A drawing, a note or
// a local file is never added to the URL or persisted here.
const providers = new Set<() => Evidence | undefined>()
export function useEvidence(read: () => Evidence | undefined) {
  useLayoutEffect(() => {
    providers.add(read)
    return () => { providers.delete(read) }
  }, [read])
}
export function snapshot() {
  return [...providers].map(read => read()).filter((value): value is Evidence => !!value)
}
