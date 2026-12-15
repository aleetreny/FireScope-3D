"""Generate CFF and package a reviewed, tagged source tree without local datasets."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_STORED

ROOT = Path(__file__).resolve().parents[1]
S = json.loads((ROOT / 'reproducibility/software.json').read_text())
TAG = 'v' + S['version']
RELEASE = S['repository'] + '/releases/tag/' + TAG
FAMILY, GIVEN = S['author'].split(', ')
if not re.fullmatch(r'v\d+\.\d+\.\d+', TAG):
    raise ValueError(TAG)
for key in ['doi', 'concept']:
    if S[key] and not re.fullmatch(r'10\.5281/zenodo\.\d+', S[key]):
        raise ValueError(key)


def cff():
    text = f"""cff-version: 1.2.0
message: "Please cite this software version and the original data sources shown in the atlas."
type: software
title: "{S['title']}"
authors:
  - family-names: "{FAMILY}"
    given-names: "{GIVEN}"
    orcid: "https://orcid.org/{S['orcid']}"
"""
    if S['affiliation']:
        text += f"""    affiliation: "{S['affiliation']}"\n"""
    text += f"""version: "{S['version']}"
date-released: "{S['date']}"
license: MIT
repository-code: "{S['repository']}"
url: "{S['site']}"
keywords:
  - wildfires
  - remote sensing
  - geospatial analysis
  - reproducibility
"""
    if S['doi']:
        text += f"doi: {S['doi']}\n"
    # Some CFF readers prefer identifiers over doi. Keep the series DOI
    # in the README so that every citation resolves to the pinned release.
    return text


def metadata():
    creator = {'name': S['author'], 'orcid': S['orcid']}
    if S['affiliation']:
        creator['affiliation'] = S['affiliation']
    return {
        'upload_type': 'software', 'title': S['title'], 'creators': [creator],
        'version': S['version'], 'license': 'mit', 'access_right': 'open',
        'description': (
            '<p>Fireline Atlas is an interactive atlas of wildfire observations and reconstructions. '
            'It combines dated perimeters, satellite imagery, terrain analysis and source attribution. '
            'A separate delivery clock distinguishes image acquisition from map delivery.</p>'
            '<p>This release contains source code, scientific methods, validation protocols and '
            'a verifier that recounts comparable cells in Portugal and checks two spatial estimates '
            'for the same Copernicus product in Spain. It retrieves inputs by digest from the public edition. '
            'See REPRODUCIBILITY.md for installation, expected outputs, data rights and limitations. '
            'The MIT licence covers the code. Original data, imagery and model weights retain their own terms.</p>'),
        'keywords': ['wildfire', 'geospatial analysis', 'Earth observation', 'remote sensing', 'reproducibility'],
        'related_identifiers': [{'identifier': RELEASE, 'relation': 'isIdenticalTo', 'scheme': 'url'},
                                {'identifier': S['site'], 'relation': 'isDocumentedBy', 'scheme': 'url'}],
    }


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def package(out):
    out.mkdir(exist_ok=True, parents=True)
    sha = git('rev-parse', 'HEAD').decode().strip()
    if git('status', '--porcelain', '--untracked-files=no'):
        raise ValueError('Commit tracked changes before packaging')
    name = 'Fireline-Atlas-' + TAG
    files = git('ls-tree', '-r', '--name-only', sha, '--', 'frontend', 'docs', 'distribution', 'sdk',
                'pipeline', 'infra', 'reproducibility', '.github/workflows/scientific-release.yml', 'LICENSE', 'README.md', 'CITATION.cff',
                'REPRODUCIBILITY.md', 'CHANGELOG.md').decode().splitlines()
    archive = out / (name + '.zip')
    hashes = []
    with ZipFile(archive, 'w') as z:
        def write(path, blob):
            item = ZipInfo(name + '/' + path)
            item.external_attr = 0o100644 << 16
            z.writestr(item, blob, compress_type=ZIP_STORED)
            hashes.append(hashlib.sha256(blob).hexdigest() + '  ' + path)
        for path in files:
            if path.startswith('frontend/public/') and path != 'frontend/public/sw.js':
                continue
            if path.startswith('docs/') and not path.endswith('.md'):
                continue
            if Path(path).suffix not in {'.md','.ts','.tsx','.js','.mjs','.cjs','.py','.toml','.json',
                                         '.jsonc','.html','.cpp','.css','.cff','.txt','.yml','.tsv',
                                         '.csv','.png','.example','.host'} and path not in {
                                             'LICENSE','pipeline/global_atlas/SHA256SUMS','frontend/.gitignore'}:
                raise ValueError('Review unexpected input '+path)
            write(path, git('show', sha + ':' + path))
        write('REVISION', (sha + '\n').encode())
        write('SHA256SUMS', ('\n'.join(hashes)+'\n').encode())
    checksum = hashlib.sha256(archive.read_bytes()).hexdigest()
    (out / (name + '.sha256')).write_text(checksum + '  ' + archive.name + '\n')
    (out / 'zenodo-metadata.json').write_text(json.dumps(metadata(), indent=2)+'\n')
    print(sha, archive, checksum)


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--write', action='store_true')
    p.add_argument('--package', type=Path)
    args = p.parse_args()
    citation = ROOT / 'CITATION.cff'
    if args.write:
        citation.write_text(cff())
    if citation.read_text() != cff() or json.loads((ROOT/'frontend/package.json').read_text())['version'] != S['version']:
        raise ValueError('Release metadata out of sync')
    if args.package:
        package(args.package)
