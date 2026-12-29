#!/usr/bin/env python3
"""Build a Windows x64 reader from pinned inputs without network or execution."""
import argparse
import io
import json
from pathlib import Path
import runpy
import stat
import struct
import zipfile
import zlib

ROOT = Path(__file__).resolve().parents[1]
SOURCE = runpy.run_path(str(ROOT / 'scripts/package-source.py'))
VERIFY = runpy.run_path(str(ROOT / 'scripts/verify-release.py'))
WINDOWS = runpy.run_path(str(ROOT / 'scripts/package-windows.py'))
CRLF = WINDOWS['crlf']
require, sha = SOURCE['require'], VERIFY['sha']
MAX_PORTABLE = VERIFY['MAX_PORTABLE']
LOCK = 'scripts/windows/node-runtime.json'


def checked(data, expected):
    require(len(data) == expected['bytes'] and sha(data) == expected['sha256'],
            'Unexpected Windows Node.js size or SHA-256')


def runtime_files(archive, lock, prefix):
    # For a release recheck the original Node ZIP is not required. Verify both
    # compressed streams before decoding, then verify their exact contents.
    files, streams = {}, {}
    require(set(lock['files']) == {'node.exe', 'LICENSE'}, 'Unexpected Node.js inventory')
    with zipfile.ZipFile(io.BytesIO(archive)) as upstream:
        for name, expected in lock['files'].items():
            key, rel = prefix + name, 'runtime/' + name
            require(upstream.namelist().count(key) == 1, 'Missing or duplicate runtime entry')
            info = upstream.getinfo(key)
            require(info.file_size == expected['bytes'] and info.compress_type == zipfile.ZIP_DEFLATED
                    and info.compress_size == expected['compressedBytes'] and info.header_offset >= 0,
                    'Unexpected runtime ZIP layout')
            names, extra = struct.unpack_from('<HH', archive, info.header_offset + 26)
            start = info.header_offset + 30 + names + extra
            streams[rel] = archive[start:start + info.compress_size]
            require(sha(streams[rel]) == expected['deflateSha256'], 'Unexpected Node.js DEFLATE stream')
            files[rel] = upstream.read(info)
            checked(files[rel], expected)
    return files, streams


def reader_files(inputs, runtime, version, node):
    # The standalone server shares the web viewer and its JS dependencies.
    # Do not include the plugin registration, skill, installer, or upgrade map.
    pane = SOURCE['PANE']
    kit = {key: data for key, data in inputs.items()
           if key.startswith(('plugin/assets/', 'plugin/bridge/', pane)) and key != pane + 'sidecar.json'}
    for key in ('LICENSE.md', 'scripts/preview.mjs', 'scripts/windows/paths.mjs',
                'scripts/windows/reader.mjs', 'scripts/windows/portable.mjs'):
        kit[key] = inputs[key]
    kit['README.txt'] = CRLF(inputs['scripts/windows/portable.txt'])
    template = CRLF(inputs['scripts/windows/portable.cmd'])
    require(template.isascii() and template.count(b'TW_ACTION') == 1, 'Invalid portable launcher')
    for action in ('Preview', 'Read'):
        kit[action + '.cmd'] = template.replace(b'TW_ACTION', action.lower().encode('ascii'))
    kit.update(runtime)
    manifest = {'version': version, 'node': node, 'files': {k: sha(kit[k]) for k in sorted(kit)}}
    kit['reader.json'] = (json.dumps(manifest, indent=2) + '\n').encode('ascii')
    return kit


def archive(kit, folder, streams):
    # Reuse the two verified DEFLATE streams. Python zipfile cannot insert raw
    # streams, and local recompression differs across zlib versions. Write only
    # ordinary single-disk ZIP32 headers and verify every member with check_zip.
    out, directory = io.BytesIO(), io.BytesIO()
    for rel, data in sorted(kit.items()):
        path = (folder + '/' + rel).encode('ascii')
        payload = streams.get(rel, data)
        method = zipfile.ZIP_DEFLATED if rel in streams else zipfile.ZIP_STORED
        meta = (20, 0, method, 0, VERIFY['DOS_DATE'], zlib.crc32(data), len(payload), len(data), len(path), 0)
        mode = (stat.S_IFREG | 0o644) << 16
        directory.write(struct.pack('<4s6H3I5H2I', b'PK\x01\x02', 3 << 8 | 20, *meta, 0, 0, 0, mode, out.tell()))
        directory.write(path)
        out.write(struct.pack('<4s5H3I2H', b'PK\x03\x04', *meta))
        out.write(path)
        out.write(payload)
    offset = out.tell()
    out.write(directory.getvalue())
    out.write(struct.pack('<4s4H2IH', b'PK\x05\x06', 0, 0, len(kit), len(kit), directory.tell(), offset, 0))
    return out.getvalue()


def assemble(inputs, version, data, *, embedded):
    lock = json.loads(inputs[LOCK])
    folder = 'ThreadWarp-Reader-x64-' + version
    if embedded:
        prefix = folder + '/runtime/'
    else:
        checked(data, lock['archive'])
        prefix = 'node-v' + lock['version'] + '-win-x64/'
    runtime, streams = runtime_files(data, lock, prefix)
    kit = reader_files(inputs, runtime, version, lock['version'])
    payload = archive(kit, folder, streams)
    require(len(payload) <= MAX_PORTABLE, 'Portable reader exceeds the size limit')
    return folder, kit, payload


def prepare(inputs, version, runtime):
    folder, files, payload = assemble(inputs, version, runtime, embedded=False)
    return folder, files, payload, json.loads(inputs[LOCK])['version']


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('node_zip', type=Path, help='Pinned official Windows x64 Node.js ZIP')
    args = parser.parse_args()

    WINDOWS['build'](SOURCE, VERIFY, node_zip=args.node_zip.absolute(), reader=prepare)


if __name__ == '__main__':
    main()
