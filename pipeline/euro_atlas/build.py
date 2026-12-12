"""Build the two pinned Zenodo datasets. Run with python -m pipeline.euro_atlas.build."""
from __future__ import annotations

import csv
import hashlib
import io
import json
import re
import subprocess
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from itertools import combinations, groupby
from pathlib import Path
from zipfile import ZipFile
from zoneinfo import ZoneInfo

import pandas as pd
import pyogrio
import shapefile
import shapely as sh
from pyproj import Transformer

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / 'data/raw/euro-atlas'
OUTPUT = ROOT / 'data/processed/euro-atlas'
ME = 'FireSpread_MedEU v2'
PT = 'PT-FireSprd v2'
RECORDS = {
    ME: (18200075, 'FireSpread_MedEU.zip', 'dc4de320f20b1f05cbd3bee4b688168b'),
    PT: (16279793, 'ZENODO_PT-FireSprd_v2.0.zip', '55b13e6e947114c1f14d5a7e23dcb4c7'),
}
TO_WGS = {src: Transformer.from_crs(src, 4326, always_xy=True) for src in (3035, 32629)}
TO_EU = Transformer.from_crs(32629, 3035, always_xy=True)
PT_LOCAL = ZoneInfo('Europe/Lisbon')
QC = ['very low', 'low', 'moderate', 'high', 'very high']
COVER = {
    'Crop': 'Cropland', 'Crop/Veg': 'Cropland mosaic', 'Tree-Broad': 'Broadleaf trees',
    'Tree-Needl': 'Needleleaf trees', 'Tree-Mixed': 'Mixed trees',
    'Veg-Mixed': 'Mixed vegetation', 'Shrub': 'Shrubland', 'Sparse Veg': 'Sparse vegetation',
    'Urban': 'Urban', 'Bare': 'Bare ground', 'Grassland': 'Grassland',
}
EVIDENCE = {
    'sat': 'Satellite', 'rep': 'Reports', 'airb': 'Airborne', 'fserv': 'Forest service',
    'fops': 'Fire personnel', 'ek': 'Expert judgement', 'na': 'Unspecified',
}
MUNICIPALITIES = {
    'Freixo de Espada a Cinta': 'Freixo de Espada à Cinta', 'Mortagua': 'Mortágua',
    'Serta': 'Sertã', 'Alcobaca': 'Alcobaça', 'Alvaiazere': 'Alvaiázere',
    'Agueda': 'Águeda', 'OliveiraFrades': 'Oliveira de Frades', 'Alijo': 'Alijó',
    'Proenca-a-Nova': 'Proença-a-Nova', 'Carrazeda Ansiães': 'Carrazeda de Ansiães',
    'Almodovar': 'Almodôvar', 'Ourem': 'Ourém', 'Celorico Beira': 'Celorico da Beira',
    'Baiao': 'Baião',
}


def archive(source):
    record, name, expected = RECORDS[source]
    path = RAW / name
    RAW.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.zip.part')
    if not path.exists():
        url = f'https://zenodo.org/api/records/{record}/files/{name}/content'
        subprocess.run(['curl', '--fail', '--location', '--retry', '3', '-o', temp, url], check=True)
    with (path if path.exists() else temp).open('rb') as file:
        if hashlib.file_digest(file, 'md5').hexdigest() != expected:
            raise ValueError(f'Zenodo checksum mismatch for {name}')
    if not path.exists():
        temp.replace(path)
    return path


def project(geom, transformer):
    return sh.transform(geom, transformer.transform, interleaved=False)


def polygons(geom):
    if geom.geom_type == 'Polygon':
        if not geom.is_empty:
            yield geom
    elif geom.geom_type in ('MultiPolygon', 'GeometryCollection'):
        for child in geom.geoms:
            yield from polygons(child)


def clean(geom):
    if geom.is_valid:
        return geom
    return sh.union_all(list(polygons(sh.make_valid(geom))))


def web_rings(geom, epsg):
    # Work in metres. Preserve small maps by tightening the tolerance as needed.
    tolerance = min(38 if epsg == 32629 else 12, geom.area ** 0.5 / 85)
    while True:
        simple = geom.simplify(tolerance, preserve_topology=False)
        if abs(simple.area - geom.area) <= geom.area * 0.012:
            break
        tolerance *= 0.5
        if tolerance < 0.05:
            simple = geom
            break
    wgs = project(simple, TO_WGS[epsg])
    # Round before repairing possible ring crossings at the display precision.
    wgs = clean(sh.set_precision(wgs, 0.000001, mode='pointwise'))
    result = []
    for p in polygons(sh.orient_polygons(wgs)):
        result.append(list(p.exterior.coords))
        result.extend(list(hole.coords) for hole in p.interiors)
    if not result:
        raise ValueError('Lost complete map to quantization')
    return result


def ha(geom):
    return round(geom.area / 10000, 4)


def entry(key, name, country, source, quality, steps, geom, epsg, **extra):
    center = project(geom.centroid, TO_WGS[epsg])
    return dict(id=key, name=name, country=country, lon=round(center.x, 6), lat=round(center.y, 6),
                start=steps[0]['time'], end=steps[-1]['time'], ha=steps[-1]['ha'],
                source=source, url=f'https://zenodo.org/records/{RECORDS[source][0]}',
                steps=len(steps), file=f'cases/{key}.json', quality=quality,
                credit='Müller et al. (2026)' if source == ME else 'Benali et al. (2025)',
                license='CC BY 4.0', **extra)


def medeu(path):
    with Path(__file__).with_name('places.csv').open(encoding='utf-8') as file:
        places = {int(row['effis']): row for row in csv.DictReader(file)}
    frame = pyogrio.read_dataframe(path)
    assert frame.crs.to_epsg() == 3035 and set(frame.EFFIS_id) == places.keys()
    for effis, group in frame.groupby('EFFIS_id'):
        place = places[effis]
        steps, gaps, notes = [], [], []
        for row in group.to_dict('records'):
            date = str(row['Acqu_date'])[:10]
            if pd.isna(row['Prop_step']):
                gaps.append(dict(date=date, reason=row['Info'] if pd.notna(row['Info']) else None))
                continue
            item = dict(time=f"{date}T{row['Acqu_time']}Z", quality=row['Quality'],
                        clouds=int(row['Clouds']), smoke=int(row['Smoke']))
            if not row['Prop_step']:
                pre = item
                continue
            if effis == 41562 and row['Prop_step'] == 3:
                assert date == '2019-08-03'
                item['originalTime'] = item['time']
                item['time'] = item['time'].replace('2019-', '2020-')
                notes.append('Step 3 has an inferred year of 2020. The source says 2019, before the pre-fire image.')
            geom = clean(row['geometry'])
            if not row['geometry'].is_valid:
                notes.append('Invalid polygon topology was repaired.')
            item.update(ha=ha(geom), reportedHa=row['BA (ha)'], rings=web_rings(geom, 3035),
                        source='Planet', step=int(row['Prop_step']),
                        landCoverPct={k: int(row[k]) for k in COVER})
            if pd.notna(row['Info']):
                item['info'] = row['Info'].strip()
            if abs(item['reportedHa'] - item['ha']) > 0.2:
                notes.append(f"Step {item['step']} measures {item['ha']:g} ha on the map. The source table gives {item['reportedHa']:g} ha.")
            if steps and item['ha'] < steps[-1]['ha']:
                notes.append('Mapped area decreases between observations. The original outlines are retained.')
            if abs(sum(item['landCoverPct'].values()) - 100) > 2:
                notes.append('Published land-cover percentages do not sum to 100%.')
            steps.append(item)
        assert [s['step'] for s in steps] == list(range(1, len(steps) + 1))
        worst = min((s['quality'] for s in steps), key=['low', 'medium', 'high', 'very high'].index)
        record = entry(f'medeu-{effis}', f"Near {place['name']}", place['country'], ME,
                       worst, steps, geom, 3035, effisId=int(effis), geonameId=int(place['geonameId']),
                       placeDistanceKm=float(place['distanceKm']), reportedHa=steps[-1]['reportedHa'])
        yield record, dict(steps=steps, preFire=pre, gaps=gaps), geom, notes


def pt_time(local):
    if local in ('na', 'uncertain'):
        return None
    stamp = datetime.strptime(local, '%Y-%m-%d %H:%M').replace(tzinfo=PT_LOCAL)
    return stamp.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%MZ')


def read_polygon(shape):
    # Some records contain two-point rings. GDAL rejects whole features for these.
    cuts = list(shape.parts) + [len(shape.points)]
    rings = [shape.points[i:j] for i, j in zip(cuts, cuts[1:]) if j - i >= 4]
    if not rings:
        return sh.Polygon()
    # Reconstruct nested shells and holes from noded linework, independent of winding.
    return sh.build_area(sh.node(sh.MultiLineString(rings)))


def portugal(path):
    with ZipFile(path) as z:
        meta = pd.read_excel(io.BytesIO(z.read('PT-FireSprd_Metadata_ZENODO.xls'))).set_index('Fire Name')
        base = 'L2_FireBehavior/PT-FireProg_v2.0_L2.'
        assert b'UTM zone 29N' in z.read(base + 'prj')
        reader = shapefile.Reader(**{ext: io.BytesIO(z.read(base + ext)) for ext in ('shp', 'dbf', 'shx')})
    for key, rows in groupby(reader.iterShapeRecords(), key=lambda x: x.record.fname):
        m = meta.loc[key]
        qc = int(m['Confidence flag'])
        title = m.Municipality.strip()
        title = MUNICIPALITIES.get(title, title)
        parish = m['Civil Parish'].strip().replace('\\', ' / ')
        parish = {'Alvaro': 'Álvaro', 'Pedrogao Grande': 'Pedrógão Grande',
                  'Sao Martinho de Mouros': 'São Martinho de Mouros', 'Alvares': 'Álvares',
                  'Freixo Espada á Cinta e Mazouco': 'Freixo de Espada à Cinta e Mazouco',
                  'Freixo de Espada À Cinta': 'Freixo de Espada à Cinta',
                  'Santo Andre das Tojeiras': 'Santo André das Tojeiras', 'Fajao': 'Fajão',
                  'Varzea dos Cavaleiros': 'Várzea dos Cavaleiros',
                  'Pedrogao Pequeno': 'Pedrógão Pequeno'}.get(parish, parish)
        if title != parish:
            title += ' · ' + parish
        parts = defaultdict(list)
        zones, notes = [], []
        for row in rows:
            r = row.record
            assert r.fid == m.ID and r.qc == qc
            geom = read_polygon(row.shape)
            if geom.is_empty:
                assert r.id == 1842
                notes.append('A degenerate polygon (ID 1842) with no area was omitted.')
                continue
            if r.type == 'z':
                zones.append(dict(id=r.id, time=pt_time(r.sdate), source=r.source,
                                  rings=web_rings(geom, 32629)))
                continue
            assert r.type.lower() == 'p'
            parts[pt_time(r.edate)].append((r, geom))
        undated = parts.pop(None, [])
        steps = []
        cumulative = sh.Polygon()
        for time, batch in sorted(parts.items()):
            cumulative = cumulative.union(sh.union_all([geom for _, geom in batch]))
            sources = sorted({code.strip() for r, _ in batch for code in r.source.split(',')})
            steps.append(dict(time=time, ha=ha(cumulative), rings=web_rings(cumulative, 32629),
                              source=', '.join(EVIDENCE.get(k, k) for k in sources), parts=[
                                  dict(id=r.id, start=pt_time(r.sdate), source=r.source,
                                       reportedHa=r.area if r.area >= 0 else None)
                                  for r, _ in batch]))
        data = dict(steps=steps, zones=zones)
        footprint = cumulative
        if undated:
            unknown = sh.union_all([geom for _, geom in undated])
            footprint = cumulative.union(unknown)
            data['undated'] = dict(ha=ha(unknown), rings=web_rings(unknown, 32629),
                                   parts=[dict(id=r.id, source=r.source) for r, _ in undated])
            notes.append(f'The timeline excludes {ha(unknown):,.2f} ha with unknown timing.')
        if len(steps) == 1:
            notes.append('Only one burned-area map has a known time.')
        start, end = str(m['Start Date'])[:10], str(m['End Date'])[:10]
        if any(not start <= t[:10] <= end for t in parts):
            notes.append(f'Progression times conflict with catalogue dates ({start} to {end}). The map uses the polygon times.')
        if key == 'Paredes_17092024':
            notes.append('The last polygon has no valid tabulated area. Including it gives 4,072 ha overall against 2,961 ha in the catalogue.')
        incident = m['Incident ID']
        record = entry(f'pt-{m.ID:03d}', title, 'PT', PT, QC[qc - 1], steps, footprint, 32629,
                       sourceName=key, confidence=qc, reportedHa=int(m['Extent (ha)']),
                       catalogueStart=start, catalogueEnd=end,
                       knownPct=round(m['% known fire prog.'], 2), footprintHa=ha(footprint),
                       zoneStart=min(z['time'] for z in zones if z['time']),
                       incidentIds=re.split(r'[/\\]', str(incident)) if pd.notna(incident) else [])
        yield record, data, project(footprint, TO_EU), notes


def link_overlaps(cases):
    """Symmetric candidates. For PT, compare the full extent including unplaced growth."""
    for (left, _, a, left_notes), (right, _, b, right_notes) in combinations(cases, 2):
        start = max(datetime.fromisoformat(r.get('zoneStart', r['start'])) for r in (left, right))
        end = min(datetime.fromisoformat(r['end']) for r in (left, right))
        if start - end > timedelta(days=3) or not a.intersects(b):
            continue
        overlap = a.intersection(b).area / min(a.area, b.area)
        if overlap > 0:
            print(f"{left['id']} / {right['id']} overlap {overlap:.3%}")
        if overlap < 0.05:
            continue
        for row, other, notes in ((left, right, left_notes),
                                  (right, left, right_notes)):
            if overlap >= 0.5:
                row.setdefault('related', []).append(other['id'])
            else:
                notes.append(f"Overlap with {other['name']} covers {overlap:.1%} of the smaller footprint. The records have different incident IDs.")


def encode(value):
    return json.dumps(value, allow_nan=False, ensure_ascii=False, separators=(',', ':')).encode()


def main():
    cases = list(medeu(archive(ME)))
    cases.extend(portugal(archive(PT)))
    assert len(cases) == len({r['id'] for r, *_ in cases}) == 258
    link_overlaps(cases)
    index, files = [], {}
    for row, data, _, notes in cases:
        times = [datetime.fromisoformat(step['time']) for step in data['steps']]
        assert times == sorted(set(times))
        if row['source'] == ME:
            final = data['steps'][-1]['landCoverPct']
            row['tags'] = [COVER[k] for k, v in final.items() if v >= 40]
        if notes:
            data['notes'] = row['notes'] = ' '.join(dict.fromkeys(notes))
        index.append(row)
        files[row['file']] = encode(data)
    files['index.json'] = encode(sorted(index, key=lambda r: (r['start'], r['id'])))
    size = sum(map(len, files.values()))
    print(f"{len(index)} records, {sum(r['steps'] for r in index)} maps, {size:,} bytes")
    if size >= 45_000_000:
        raise ValueError('Web budget exceeded')
    (OUTPUT / 'cases').mkdir(parents=True, exist_ok=True)
    for name, content in files.items():
        (OUTPUT / name).write_bytes(content)


if __name__ == '__main__':
    main()
