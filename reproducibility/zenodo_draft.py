"""Stage software for review. Never publish or alter an existing public record."""
import argparse
import hashlib
import os
import re
from pathlib import Path
from urllib.parse import urlparse

import requests

from release import S, TAG, metadata

API = 'https://zenodo.org/api/deposit/depositions'


def call(method, url, **kwargs):
    if not url.startswith('https://zenodo.org/api/'):
        raise ValueError('Unexpected API origin')
    response = requests.request(method, url, timeout=120, allow_redirects=False, headers={
        'Authorization': 'Bearer ' + os.environ['ZENODO_TOKEN'].strip(),
        'User-Agent': 'Fireline-Atlas/1.0',
    }, **kwargs)
    if response.status_code not in (200, 201, 202, 204):
        raise RuntimeError(f'{method} {urlparse(url).path} returned {response.status_code}')
    return response.json() if response.content else {}


def check_record(record):
    if record['metadata']['title'] != S['title'] or record['metadata']['upload_type'] != 'software':
        raise ValueError('Unexpected Zenodo record')
    if S['concept'] and S['concept'] != '10.5281/zenodo.' + str(record['conceptrecid']):
        raise ValueError('Unexpected DOI series')


def stage(archive, previous=None, resume=None):
    blob = archive.read_bytes()
    md5 = hashlib.md5(blob, usedforsecurity=False).hexdigest()
    if resume:
        draft = call('GET', API + '/' + str(resume))
        check_record(draft)
        if draft['metadata'].get('version') != S['version']:
            raise ValueError('Draft version mismatch')
    elif previous:
        url = API + '/' + str(previous)
        prior = call('GET', url)
        check_record(prior)
        if not prior['submitted'] or prior['metadata'].get('version') == S['version']:
            raise ValueError('Expected an earlier published software version')
        result = call('POST', url + '/actions/newversion')
        draft = call('GET', result['links']['latest_draft'])
        check_record(draft)
        if str(prior['conceptrecid']) != str(draft['conceptrecid']):
            raise ValueError('Unexpected new version series')
    else:
        if S['concept'] or S['doi'] or call('GET', API, params={'q':'title:"Fireline Atlas"','size':1}):
            raise ValueError('Check for an existing deposit before creating a series')
        draft = call('POST', API, json={'metadata': metadata()})
    check_record(draft)
    if draft['submitted'] or draft['state'] != 'unsubmitted':
        raise ValueError('Expected an unpublished draft')
    url = API + '/' + str(draft['id'])
    print('Review draft', draft['id'], flush=True)
    if previous:
        draft = call('PUT', url, json={'metadata':metadata()})
    for f in draft.get('files', []):
        if f['filename'] == archive.name:
            if f['checksum'].split(':')[-1] != md5:
                raise ValueError('Draft already has a different file with this name')
            continue
        # Never remove arbitrary files or change the previous published version.
        if not re.fullmatch(r'Fireline-Atlas-v\d+\.\d+\.\d+\.zip', f['filename']):
            raise ValueError('Unexpected draft file, review manually')
        call('DELETE', url + '/files/' + str(f['id']))
    if not any(f['filename'] == archive.name for f in draft.get('files', [])):
        call('PUT', draft['links']['bucket'] + '/' + archive.name, data=blob)
    verified = call('GET', url)
    check_record(verified)
    files = verified['files']
    if len(files) != 1 or files[0]['filename'] != archive.name or files[0]['checksum'].split(':')[-1] != md5:
        raise ValueError('Remote file verification failed')
    print('Verified draft', verified['id'], 'SHA-256', hashlib.sha256(blob).hexdigest())


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('folder', type=Path)
    mode = p.add_mutually_exclusive_group(required=True)
    mode.add_argument('--first', action='store_true')
    mode.add_argument('--previous', type=int)
    mode.add_argument('--resume', type=int)
    args = p.parse_args()
    stage(args.folder / ('Fireline-Atlas-' + TAG + '.zip'), args.previous, args.resume)
