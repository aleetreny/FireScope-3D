import { unzip } from '../../atlas/data'
import { rank, stability, type Criteria, type Pool, type RecordRow } from './engine'

let rows: Promise<RecordRow[]> | undefined
let last = 0
self.onmessage = async ({
  data,
}: {
  data: { id: number; check?: boolean; url: string; target: RecordRow; criteria: Criteria; pool: Pool }
}) => {
  last = data.id
  try {
    rows ??= fetch(data.url).then(async (r) => {
      if (!r.ok) throw Error(String(r.status))
      const records = JSON.parse(new TextDecoder().decode(await unzip(await r.arrayBuffer())))
      if (!Array.isArray(records) || !records.length) throw Error('Invalid register')
      return records
    })
    const pool = await rows
    if (last !== data.id) return
    const results = rank(pool, data.target, data.criteria, data.pool)
    if (data.check) self.postMessage({ id: last, sensitivity: stability(pool, data.target, data.criteria, data.pool, results) })
    else self.postMessage({ id: last, results })
  } catch {
    if (last === data.id) self.postMessage({ id: last, error: true })
  }
}
