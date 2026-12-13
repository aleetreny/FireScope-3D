import init from 'sql.js'
import wasm from 'fireline-sql?url'
import { unpackRuntime } from '../../lib/packedRuntime'
import { geojsonToWkb, parquetWriteBuffer, type ColumnSource } from 'hyparquet-writer'
import type { RecordFeature } from './records'

function wkb(f: RecordFeature) {
  return geojsonToWkb(f.geometry)
}
function parquet(features: RecordFeature[]) {
  const keys = Object.keys(features[0].properties) as (keyof RecordFeature['properties'])[]
  const columnData: ColumnSource[] = keys.map((name) => ({
    name,
    type: name === 'area_ha' ? 'DOUBLE' : 'STRING',
    data: features.map((f) => f.properties[name]),
  }))
  columnData.push({ name: 'geometry', type: 'BYTE_ARRAY', data: features.map(wkb) })
  // A missing CRS in GeoParquet 1.0 means OGC:CRS84 (WGS84 lon, lat).
  const geo = {
    version: '1.0.0',
    primary_column: 'geometry',
    columns: {
      geometry: {
        encoding: 'WKB',
        geometry_types: [...new Set(features.map((f) => f.geometry.type))],
      },
    },
  }
  return parquetWriteBuffer({ columnData, kvMetadata: [{ key: 'geo', value: JSON.stringify(geo) }] })
}

async function packageData(features: RecordFeature[]) {
  const SQL = await init({ wasmBinary: new Uint8Array(await unpackRuntime(wasm, __SQL_SHA256__)) })
  const db = new SQL.Database()
  try {
    db.run(`PRAGMA application_id=0x47504B47;
      PRAGMA user_version=10300;
      CREATE TABLE gpkg_spatial_ref_sys(srs_name TEXT NOT NULL,srs_id INTEGER PRIMARY KEY,organization TEXT NOT NULL,organization_coordsys_id INTEGER NOT NULL,definition TEXT NOT NULL,description TEXT);
      INSERT INTO gpkg_spatial_ref_sys VALUES
        ('Undefined Cartesian',-1,'NONE',-1,'undefined',NULL), ('Undefined Geographic',0,'NONE',0,'undefined',NULL),
        ('WGS 84',4326,'EPSG',4326,'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4326"]]',NULL);
      CREATE TABLE gpkg_contents(table_name TEXT PRIMARY KEY,data_type TEXT NOT NULL,identifier TEXT UNIQUE,description TEXT DEFAULT '',last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),min_x DOUBLE,min_y DOUBLE,max_x DOUBLE,max_y DOUBLE,srs_id INTEGER REFERENCES gpkg_spatial_ref_sys(srs_id));
      CREATE TABLE gpkg_geometry_columns(table_name TEXT NOT NULL REFERENCES gpkg_contents(table_name), column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL REFERENCES gpkg_spatial_ref_sys(srs_id), z TINYINT NOT NULL, m TINYINT NOT NULL, PRIMARY KEY(table_name,column_name), UNIQUE(table_name));
      CREATE TABLE field(fid INTEGER PRIMARY KEY, geom GEOMETRY NOT NULL,case_id TEXT,kind TEXT,time_utc TEXT,area_ha REAL,source TEXT,detail TEXT,credit TEXT,as_of_utc TEXT);
      INSERT INTO gpkg_contents(table_name,data_type,identifier,srs_id) VALUES('field','features','field',4326);
      INSERT INTO gpkg_geometry_columns VALUES('field','geom','GEOMETRY',4326,0,0);`)
    for (const f of features) {
      const data = wkb(f),
        blob = new Uint8Array(8 + data.length)
      blob.set([71, 80, 0, 1, 230, 16, 0, 0])
      blob.set(data, 8)
      const { case_id, kind, time_utc, area_ha, source, detail, credit } = f.properties
      db.run('INSERT INTO field VALUES(NULL,?,?,?,?,?,?,?,?,?)', [
        blob,
        case_id,
        kind,
        time_utc,
        area_ha,
        source,
        detail,
        credit,
        f.properties.as_of_utc,
      ])
    }
    return db.export().slice().buffer
  } finally {
    db.close()
  }
}

self.onmessage = async ({ data }: { data: { format: string; features: RecordFeature[] } }) => {
  try {
    const bytes = data.format === 'gpkg' ? await packageData(data.features) : parquet(data.features)
    self.postMessage({ bytes })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
