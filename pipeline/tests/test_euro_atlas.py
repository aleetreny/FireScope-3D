"""Offline checks of every shipped reconstruction. No raw inputs or network needed."""
from collections import Counter
from datetime import datetime
import json
from pathlib import Path
import re

from pyproj import Transformer
import shapely as sh

ROOT = Path(__file__).resolve().parents[2] / 'data/processed/euro-atlas'
INDEX = json.loads((ROOT / 'index.json').read_text(encoding='utf-8'))
RECORDS = {record['id']: record for record in INDEX}
ME, PT = 'FireSpread_MedEU v2', 'PT-FireSprd v2'
PROJECT = {source: Transformer.from_crs(4326, epsg, always_xy=True)
           for source, epsg in ((ME, 3035), (PT, 32629))}


def study(row):
    return json.loads((ROOT / row['file']).read_text(encoding='utf-8'))


def utc(value):
    assert value.endswith('Z')
    return datetime.fromisoformat(value.replace('Z', '+00:00'))


def test_index_coverage_and_files():
    assert len(INDEX) == len(RECORDS) == 258
    assert Counter(r['source'] for r in INDEX) == {ME: 103, PT: 155}
    assert len({r['country'] for r in INDEX}) == 14
    assert sum(r['steps'] == 1 for r in INDEX) == 20
    assert {r['file'] for r in INDEX} == {str(p.relative_to(ROOT)) for p in ROOT.glob('cases/*.json')}
    assert sum(p.stat().st_size for p in ROOT.rglob('*') if p.is_file()) < 45_000_000
    for row in INDEX:
        assert re.fullmatch('[a-z0-9-]+', row['id'])
        assert row['file'] == f"cases/{row['id']}.json"
        assert re.fullmatch('[A-Z]{2}', row['country'])
        assert row['name'] and row['quality'] and row['ha'] > 0
        assert -10 < row['lon'] < 25 and 33 < row['lat'] < 53
        assert row['url'].endswith('18200075' if row['source'] == ME else '16279793')


def test_timelines_and_provenance():
    counts = Counter()
    pt_ids = []
    for row in INDEX:
        data = study(row)
        steps = data['steps']
        counts[row['source']] += len(steps)
        assert len(steps) == row['steps']
        assert (row['start'], row['end'], row['ha']) == (steps[0]['time'], steps[-1]['time'], steps[-1]['ha'])
        times = [utc(step['time']) for step in steps]
        assert times == sorted(set(times))
        assert all(s['ha'] > 0 and s['source'] for s in steps)
        if row['source'] == ME:
            assert utc(data['preFire']['time']) < times[0]
            assert [s['step'] for s in steps] == list(range(1, len(steps) + 1))
            assert all(s['quality'] and s['reportedHa'] > 0 for s in steps)
            counts['gaps'] += len(data['gaps'])
            if any(b['ha'] < a['ha'] for a, b in zip(steps, steps[1:])):
                assert 'decreases' in row['notes']
                counts['revisions'] += 1
        else:
            assert row['country'] == 'PT'
            assert utc(row['zoneStart']) < times[0]
            assert [s['ha'] for s in steps] == sorted(s['ha'] for s in steps)
            assert 1 <= row['confidence'] <= 5
            pt_ids.extend(zone['id'] for zone in data['zones'])
            counts['zones'] += len(data['zones'])
            for step in steps:
                for part in step['parts']:
                    pt_ids.append(part['id'])
                    assert part['start'] is None or utc(part['start']) < utc(step['time'])
            if 'undated' in data:
                counts['partial'] += 1
                counts['undated'] += len(data['undated']['parts'])
                pt_ids.extend(p['id'] for p in data['undated']['parts'])
                assert 'time' not in data['undated']
                assert row['footprintHa'] >= row['ha']
    assert counts == {ME: 320, PT: 1028, 'revisions': 2, 'gaps': 226,
                      'partial': 117, 'undated': 439, 'zones': 443}
    assert sorted(pt_ids) == [i for i in range(1, 3119) if i != 1842]


def test_maps_close_and_reproduce_areas():
    for row in INDEX:
        data = study(row)
        for layer in data['steps'] + data.get('zones', []) + ([data['undated']] if 'undated' in data else []):
            rings = layer['rings']
            assert rings and all(len(r) >= 4 and r[0] == r[-1] for r in rings)
            geom = sh.build_area(sh.MultiLineString(rings))
            assert geom.is_valid and not geom.is_empty
            w, s, e, n = geom.bounds
            assert -10 < w < e < 25 and 33 < s < n < 53
            if 'ha' in layer:
                projected = sh.transform(geom, PROJECT[row['source']].transform, interleaved=False)
                assert abs(projected.area / 10000 / layer['ha'] - 1) < 0.012, row['id']


def test_conflicts_and_matches():
    pairs = {('medeu-26363', 'pt-069'), ('medeu-205023', 'pt-089'), ('medeu-209459', 'pt-086')}
    links = {(r['id'], other) for r in INDEX for other in r.get('related', [])}
    assert links == pairs | {(b, a) for a, b in pairs}
    assert {r['id'] for r in INDEX if 'conflict' in r.get('notes', '')} == {
        'pt-082', 'pt-127', 'pt-145', 'pt-152'}
    assert 'Overlap' in RECORDS['pt-031']['notes']
    item = study(RECORDS['medeu-41562'])['steps'][-1]
    assert item['originalTime'] == '2019-08-03T07:47:59Z'
    assert item['time'] == '2020-08-03T07:47:59Z'
    assert RECORDS['pt-077']['zoneStart'] == '2021-08-16T00:00Z'
