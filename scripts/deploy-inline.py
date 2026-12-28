#!/usr/bin/env python3
"""Deploy openvine-mcp to Vercel production WITHOUT pushing to GitHub.

Uploads source files via the Vercel connector upload_file tool, then
create_deployment referencing them by SHA1. data/catalog.json ships as
split gzip parts (raw JSON is too large for one file argument);
scripts/build-catalog.mjs reassembles it during the Vercel build.
"""
import base64
import gzip
import hashlib
import json
import os
import subprocess
import sys
import time

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
TEAM = 'team_LDLo1SoOxokEPMXscNnmfPya'
VERCEL = '/opt/hatch/bin/vercel'


def call(name, args):
    out = subprocess.run(
        [VERCEL, 'call-tool', '--name', name, '--arguments-json', json.dumps(args)],
        capture_output=True, text=True, timeout=180,
    )
    if out.returncode != 0:
        print(out.stdout[:1000], out.stderr[:500])
        sys.exit(1)
    return json.loads(json.loads(out.stdout)['content'][0]['text'])['result']


def main():
    files = {}
    for p in ['package.json', 'package-lock.json', 'tsconfig.json', 'vercel.json']:
        files[p] = open(os.path.join(ROOT, p), 'rb').read()
    for d in ['src', 'scripts', 'public']:
        for dp, _, fns in os.walk(os.path.join(ROOT, d)):
            for fn in fns:
                rel = os.path.relpath(os.path.join(dp, fn), ROOT)
                files[rel] = open(os.path.join(dp, fn), 'rb').read()
    catalog = json.load(open(os.path.join(ROOT, 'data', 'catalog.json')))
    gz = gzip.compress(json.dumps(catalog, separators=(',', ':')).encode(), 9)
    n = (len(gz) + 2) // 3
    for i in range(3):
        files[f'data/catalog.json.gz.part{i}'] = gz[i * n:(i + 1) * n]

    refs = []
    for name, data in sorted(files.items()):
        sha = hashlib.sha1(data).hexdigest()
        call('upload_file', {
            'teamId': TEAM, 'xVercelDigest': sha, 'contentLength': len(data),
            'requestBody': base64.b64encode(data).decode(),
        })
        refs.append({'file': name, 'sha': sha, 'size': len(data)})
        print('uploaded', name, len(data))

    dep = call('create_deployment', {
        'teamId': TEAM, 'forceNew': '1',
        'requestBody': {'name': 'openvine-mcp', 'target': 'production', 'files': refs},
    })['deployment']
    print('deployment', dep['id'], dep['state'])
    deadline = time.time() + 600
    while time.time() < deadline:
        cur = call('get_deployment', {'idOrUrl': dep['id'], 'teamId': TEAM})['deployment']
        print('state', cur['state'], 'alias', cur.get('alias'))
        if cur['state'] == 'READY':
            return
        if cur['state'] in ('ERROR', 'CANCELED', 'FAILED'):
            sys.exit(f"deployment ended {cur['state']}")
        time.sleep(15)
    sys.exit('deployment not READY in 10 min')


if __name__ == '__main__':
    main()
