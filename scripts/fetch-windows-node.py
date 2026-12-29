#!/usr/bin/env python3
"""Obtain the pinned upstream archive in a build cache. Never extract it."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('directory', type=Path, help='Existing cache directory')
    directory = parser.parse_args().directory.absolute()
    if not directory.is_dir() or directory.resolve() != directory:
        parser.error('Use a regular local cache directory')
    lock = json.loads((ROOT / 'scripts/windows/node-runtime.json').read_bytes())
    version, expected = lock['version'], lock['archive']
    if not re.fullmatch(r'24\.\d+\.\d+', version) or not 0 < expected['bytes'] <= 48 * 1024 * 1024:
        raise ValueError('Unexpected Windows Node.js lock')
    target = directory / f'node-v{version}-win-x64.zip'

    def check(path):
        if (path.resolve() != path or not path.is_file() or path.stat().st_nlink != 1 or
                path.stat().st_size != expected['bytes'] or
                hashlib.sha256(path.read_bytes()).hexdigest() != expected['sha256']):
            raise ValueError('Windows Node.js archive does not match the pinned release')

    if target.exists() or target.is_symlink():
        check(target)
    else:
        with tempfile.TemporaryDirectory(dir=directory, prefix='.node-') as tmp:
            stage = Path(tmp) / target.name
            request = http.client.HTTPSConnection('nodejs.org', timeout=60)
            try:
                request.request('GET', f'/dist/v{version}/{target.name}')
                response = request.getresponse()
                if response.status != 200 or response.getheader('Content-Length') != str(expected['bytes']):
                    raise ValueError('Unexpected reply from nodejs.org')
                stage.write_bytes(response.read(expected['bytes'] + 1))
            finally:
                request.close()
            check(stage)
            # Only create a new entry. A concurrent fetch never overwrites a prior cache.
            os.link(stage, target)
    print(target)


if __name__ == '__main__':
    main()
