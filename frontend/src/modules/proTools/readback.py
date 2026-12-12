"""Run from frontend after browser.test.mjs (GDAL via Pyogrio/Rasterio, Arrow, PyAV and Poppler)."""
import csv
import gzip
import json
import sqlite3
import subprocess
from datetime import datetime
from pathlib import Path

import av
import numpy as np
import pyarrow.parquet as pq
import pyogrio
import rasterio
import shapely

out = Path('node_modules/.field-check')
name = out / 'pt-081-40'


def read(path):
    raw = path.read_bytes()
    return json.loads(gzip.decompress(raw) if raw.startswith(b'\x1f\x8b') else raw)


steps = read(Path('public/atlas/euro-atlas/cases/pt-081.json'))['steps']
assert len(steps) == 40
for ext in ['.geojson', '.gpkg']:
    path = name.with_suffix(ext)
    info, table = pyogrio.read_arrow(path)
    assert info['crs'] == 'EPSG:4326'
    assert table['kind'].to_pylist() == ['reference', 'outline', 'note', 'import']
    assert table['area_ha'][1].as_py() == steps[-1]['ha']
    cutoff = datetime.fromisoformat('2022-08-23T23:00:00.000Z')
    assert all(datetime.fromisoformat(str(v)) == cutoff for v in table['as_of_utc'].to_pylist())
    geometries = shapely.from_wkb(table[info['geometry_name'] or 'wkb_geometry'].to_pylist())
    assert geometries[1].equals_exact(geometries[3], 1e-8)
    assert geometries[0].x == -7.448353 and geometries[0].y == 40.422037
    print(ext, info['crs'], geometries[1].bounds, shapely.is_valid_reason(geometries))
with sqlite3.connect(name.with_suffix('.gpkg')) as db:
    assert db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
    assert not db.execute('PRAGMA foreign_key_check').fetchall()
parquet = pq.read_table(name.with_suffix('.parquet'))
geo = json.loads(parquet.schema.metadata[b'geo'])
assert geo['columns']['geometry']['encoding'] == 'WKB' and 'crs' not in geo['columns']['geometry']
assert parquet['kind'].to_pylist() == table['kind'].to_pylist()
assert parquet['area_ha'].to_pylist() == table['area_ha'].to_pylist()
assert parquet['as_of_utc'].to_pylist() == table['as_of_utc'].to_pylist()
assert shapely.equals_exact(shapely.from_wkb(parquet['geometry'].to_pylist()), geometries, 0).all()
print('GeoParquet OGC:CRS84', len(parquet))
context = Path('public/atlas/context/pt-081')
w,s,e,n = read(context.with_suffix('.json'))['bbox']
with rasterio.open(name.with_suffix('.tif')) as dem, rasterio.open(context.with_suffix('.png')) as png:
    assert dem.crs.to_epsg() == 4326 and dem.tags()['AREA_OR_POINT'] == 'Point'
    assert np.allclose(dem.xy(0, 0), (w, n), atol=1e-10, rtol=0)
    assert np.allclose(dem.xy(dem.height-1, dem.width-1), (e, s), atol=1e-10, rtol=0)
    assert np.array_equal(dem.read(1), png.read(1).astype(int)*256+png.read(2)-32768)
    print('GeoTIFF',dem.shape,dem.crs,dem.read(1).min(),dem.read(1).max())
with name.with_suffix('.csv').open() as file:
    rows = list(csv.DictReader(file))
    assert len(rows) == len(steps)
    assert all(r['time_utc']==step['time'] and float(r['area_ha'])==step['ha'] for r,step in zip(rows,steps))
pdf = subprocess.check_output(['pdftotext',name.with_suffix('.pdf'),'-']).decode()
assert 'Observación · Covilhã' in pdf and 'PT-FireSprd' in pdf and '2022-08-06 09:00Z' in pdf
print('CSV / PDF',len(rows),len(pdf))
with av.open(str(out / 'pt-081.webm')) as video:
    frames = [frame.to_ndarray(format='gray') for frame in video.decode(video=0)]
    assert len(frames)>1 and np.std(frames[-1])>10 and np.mean(np.abs(frames[0].astype(float)-frames[-1]))>1
    print('Video',len(frames),frames[-1].shape)

# Recompute all first inclusions independently of the application's point index.
for transect in ('profile.csv','partial.csv','mobile.csv'):
    path = out / transect
    if not path.exists():
        continue
    with path.open() as file:
        samples = list(csv.DictReader(file))
    x = np.asarray([float(row['longitude']) for row in samples])
    y = np.asarray([float(row['latitude']) for row in samples])
    cutoff = datetime.fromisoformat(samples[0]['as_of_utc'])
    expected = np.full(len(samples),'',dtype=object)
    for step in steps:
        if datetime.fromisoformat(step['time']) > cutoff:
            continue
        inside = np.zeros(len(samples),dtype=bool)
        for ring in step['rings']:
            if len(ring)>=3:
                inside ^= shapely.contains_xy(shapely.Polygon(ring),x,y)
        expected[inside & (expected=='')] = step['time']
    assert expected.tolist()==[row['first_mapped_utc'] for row in samples]
    print(transect,'first inclusions',sum(expected!=''),'/',len(samples))

if (out / 'map-b.csv').exists():
    def rendered_heights(name):
        with (out / name).open() as file:
            return np.asarray([float(row['elevation_m'] or 'nan') for row in csv.DictReader(file)])
    first,second = rendered_heights('map-a.csv'),rendered_heights('map-b.csv')
    delta = abs(first-second)
    print('DEM common samples / max elevation delta',np.isfinite(delta).sum(),np.nanmax(delta))
    assert np.isfinite(delta).sum()>1 and np.nanmax(delta)<1
