import * as duckdb from '@duckdb/duckdb-wasm'
import { PMTiles } from 'pmtiles'
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { fromUrl } from 'geotiff'

window.probe = async (base) => {
  const url = base + 'atlas/open/'
  const coverage = await (await fetch(url + 'coverage.json')).json()
  const pm = new PMTiles(url + 'cases.pmtiles')
  const tile = await pm.getZxy(0, 0, 0)
  const layer = new VectorTile(new PbfReader(new Uint8Array(tile.data))).layers.cases
  const first = layer.feature(0).properties
  if (!first.id || layer.length !== coverage.casePoints) throw Error('Tile/count mismatch')
  const cog = await fromUrl(url + 'larouco.tif', { allowFullFile: false })
  const raster = await cog.getImage()
  const a = coverage.arrival
  const [pixel] = await raster.readRasters({ window: [a.x, a.y, a.x + 1, a.y + 1] })
  if (pixel[0] !== a.minutes || raster.getWidth() !== a.width || raster.getHeight() !== a.height) {
    throw Error('Unexpected COG window')
  }
  const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(), new Worker('/duckdb-browser-eh.worker.js'))
  await db.instantiate(location.origin + '/duckdb-eh.wasm')
  await db.open({ filesystem: { reliableHeadRequests: true, allowFullHTTPReads: false, forceFullHTTPReads: false } })
  await db.registerFileURL('cases.parquet', url + 'cases.parquet', duckdb.DuckDBDataProtocol.HTTP, true)
  const con = await db.connect()
  const result = await con.query("SELECT collection, count(*)::INTEGER AS n FROM read_parquet('cases.parquet') GROUP BY collection ORDER BY collection")
  const rows = result.toArray().map(r => r.toJSON())
  await con.close()
  await db.terminate()
  if (rows.reduce((n,r) => n + r.n, 0) !== layer.length ||
      rows.some(r => !coverage.collections.some(c => c.index === 'atlas/' + r.collection + '/index.json' && c.records === r.n))) {
    throw Error('Parquet counts differ from source registers')
  }
  return { groups: rows, features: layer.length, first, arrival: pixel[0] }
}
